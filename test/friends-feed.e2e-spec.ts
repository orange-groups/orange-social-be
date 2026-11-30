import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureHttpApi } from '../src/common/configure-http-api';
import { DrizzleService } from '../src/database/drizzle.service';
import { AuthSessionService } from '../src/modules/auth/auth-session.service';
import { PostsRepository } from '../src/modules/posts/repositories/posts.repository';

const VIEWER = '00000000-0000-4000-8000-000000000001';
const FRIEND = '00000000-0000-4000-8000-000000000002';
const POST = '00000000-0000-4000-8000-000000000003';
const TIME = '2026-11-24T10:00:00.123456Z';
const AFTER = { id: POST, createdAt: TIME };

describe('Friends feed', () => {
  let app: INestApplication<App>;
  const listFriendsFeed = jest.fn<
    ReturnType<PostsRepository['listFriendsFeed']>,
    Parameters<PostsRepository['listFriendsFeed']>
  >();

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DrizzleService)
      .useValue({ db: {} })
      .overrideProvider(AuthSessionService)
      .useValue({
        verifyAccessToken: (token: string) =>
          Promise.resolve({ sub: token === 'friend' ? FRIEND : VIEWER }),
      })
      .overrideProvider(PostsRepository)
      .useValue({ listFriendsFeed })
      .compile();
    app = module.createNestApplication();
    configureHttpApi(app);
    await app.init();
  });

  beforeEach(() =>
    listFriendsFeed.mockReset().mockResolvedValue({ items: [], next: null }),
  );
  afterAll(async () => app.close());

  function feed(token = 'viewer') {
    return request(app.getHttpServer())
      .get('/feed')
      .set('Authorization', `Bearer ${token}`);
  }

  it('requires authentication and rejects client-supplied viewer IDs and malformed cursors', async () => {
    await request(app.getHttpServer()).get('/feed').expect(401);
    await feed().query({ viewerId: FRIEND }).expect(400);
    await feed().query({ cursor: '%invalid' }).expect(400);
    expect(listFriendsFeed).not.toHaveBeenCalled();
  });

  it('uses the JWT viewer, returns posts with media, and preserves cursor precision across pages', async () => {
    listFriendsFeed.mockResolvedValueOnce({
      items: [
        {
          id: POST,
          author: {
            id: FRIEND,
            username: 'friend',
            fullName: 'Friend',
            avatarUrl: null,
          },
          content: null,
          media: [
            {
              id: POST,
              type: 'image',
              url: '/media/assets/00000000-0000-4000-8000-000000000099/content',
            },
          ],
          createdAt: new Date(TIME),
          updatedAt: new Date(TIME),
          deletedAt: null,
          privacy: 'friends',
          commentCount: 1,
          reactionCount: 2,
        },
      ],
      next: AFTER,
    });
    const page = await feed().query({ limit: 1 }).expect(200);
    expect(listFriendsFeed).toHaveBeenNthCalledWith(1, VIEWER, {
      limit: 1,
      after: undefined,
    });
    expect(page.body).toMatchObject({
      success: true,
      data: {
        items: [
          {
            id: POST,
            privacy: 'friends',
            reactionCount: 2,
            commentCount: 1,
            media: [{ type: 'image' }],
          },
        ],
        hasMore: true,
      },
    });
    const body = page.body as { data: { nextCursor: string } };
    const cursor = body.data.nextCursor;
    await feed('friend').query({ cursor }).expect(400);
    const next = await feed().query({ limit: 1, cursor }).expect(200);
    expect(listFriendsFeed).toHaveBeenNthCalledWith(2, VIEWER, {
      limit: 1,
      after: AFTER,
    });
    expect(next.body).toEqual({
      success: true,
      data: { items: [], hasMore: false, nextCursor: null },
    });
  });
});
