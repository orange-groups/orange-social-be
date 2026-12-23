import { INestApplication, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureHttpApi } from '../src/common/configure-http-api';
import { DrizzleService } from '../src/database/drizzle.service';
import { AuthSessionService } from '../src/modules/auth/auth-session.service';
import { POST_REACTIONS } from '../src/modules/posts/types/post.types';
import { ReactionsService } from '../src/modules/reactions/reactions.service';

const USER = '00000000-0000-4000-8000-000000000001';
const POST = '00000000-0000-4000-8000-000000000002';
const ROUTE = `/posts/${POST}/reaction`;

describe('Post reactions HTTP', () => {
  let app: INestApplication<App>;
  const setReaction = jest.fn().mockResolvedValue({
    postId: POST,
    reactionCount: 2,
    currentUserReaction: 'love',
  });
  const remove = jest.fn().mockResolvedValue({
    postId: POST,
    reactionCount: 1,
    currentUserReaction: null,
  });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DrizzleService)
      .useValue({ db: {} })
      .overrideProvider(AuthSessionService)
      .useValue({ verifyAccessToken: () => Promise.resolve({ sub: USER }) })
      .overrideProvider(ReactionsService)
      .useValue({ set: setReaction, remove })
      .compile();
    app = module.createNestApplication();
    configureHttpApi(app);
    await app.init();
  });
  beforeEach(() => jest.clearAllMocks());
  afterAll(async () => app.close());

  it('requires Bearer auth and a valid post UUID', async () => {
    await request(app.getHttpServer()).put(ROUTE).expect(401);
    await request(app.getHttpServer()).delete(ROUTE).expect(401);
    await request(app.getHttpServer())
      .put('/posts/invalid/reaction')
      .set('Authorization', 'Bearer test')
      .expect(400);
    expect(setReaction).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('sets and removes the authenticated user’s reaction', async () => {
    const http = request(app.getHttpServer());
    const set = await http
      .put(ROUTE)
      .set('Authorization', 'Bearer test')
      .expect(200);
    const deleted = await http
      .delete(ROUTE)
      .set('Authorization', 'Bearer test')
      .expect(200);
    expect(setReaction).toHaveBeenCalledWith(USER, POST, 'love');
    expect(remove).toHaveBeenCalledWith(USER, POST);
    expect(set.body).toMatchObject({
      data: { currentUserReaction: 'love', reactionCount: 2 },
    });
    expect(deleted.body).toMatchObject({
      data: { currentUserReaction: null, reactionCount: 1 },
    });
  });

  it('accepts all supported reactions and rejects invalid reactions or forged actors', async () => {
    const put = () =>
      request(app.getHttpServer())
        .put(ROUTE)
        .set('Authorization', 'Bearer test');
    for (const body of [
      { type: null },
      { type: 'invalid' },
      { userId: USER },
    ]) {
      await put().send(body).expect(400);
    }
    for (const type of POST_REACTIONS) {
      await put().send({ type }).expect(200);
    }
    expect(setReaction).toHaveBeenCalledTimes(POST_REACTIONS.length);
    for (const type of POST_REACTIONS) {
      expect(setReaction).toHaveBeenCalledWith(USER, POST, type);
    }
  });

  it('returns 404 for a hidden or missing post', async () => {
    setReaction.mockRejectedValueOnce(new NotFoundException());
    await request(app.getHttpServer())
      .put(ROUTE)
      .set('Authorization', 'Bearer test')
      .expect(404);
  });
});
