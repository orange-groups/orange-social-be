import { INestApplication, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureHttpApi } from '../src/common/configure-http-api';
import { DrizzleService } from '../src/database/drizzle.service';
import { AuthSessionService } from '../src/modules/auth/auth-session.service';
import { CommentsService } from '../src/modules/comments/comments.service';

const USER = '00000000-0000-4000-8000-000000000001';
const POST = '00000000-0000-4000-8000-000000000002';
const COMMENT = '00000000-0000-4000-8000-000000000003';
const ROUTE = `/posts/${POST}/comments`;
const ROW = {
  id: COMMENT,
  author: { id: USER, username: 'viewer', fullName: 'Viewer', avatarUrl: null },
  content: 'Hello',
  createdAt: '2026-11-24T10:00:00.000Z',
};

describe('Post comments HTTP', () => {
  let app: INestApplication<App>;
  const create = jest.fn().mockResolvedValue({ comment: ROW, commentCount: 1 });
  const list = jest
    .fn()
    .mockResolvedValue({ items: [ROW], hasMore: false, nextCursor: null });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DrizzleService)
      .useValue({ db: {} })
      .overrideProvider(AuthSessionService)
      .useValue({ verifyAccessToken: () => Promise.resolve({ sub: USER }) })
      .overrideProvider(CommentsService)
      .useValue({ create, list })
      .compile();
    app = module.createNestApplication();
    configureHttpApi(app);
    await app.init();
  });
  beforeEach(() => jest.clearAllMocks());
  afterAll(async () => app.close());

  it('requires authentication on both routes', async () => {
    await request(app.getHttpServer()).get(ROUTE).expect(401);
    await request(app.getHttpServer())
      .post(ROUTE)
      .send({ requestId: COMMENT, content: 'Hello' })
      .expect(401);
    expect(list).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects blank content, spoofed authors, malformed IDs and invalid pagination', async () => {
    const http = request(app.getHttpServer());
    for (const input of [
      { requestId: COMMENT, content: '    ' },
      { requestId: COMMENT, content: 'x'.repeat(1001) },
      { requestId: COMMENT, content: 'Hello', authorId: USER },
      { requestId: 'bad', content: 'Hello' },
    ]) {
      await http
        .post(ROUTE)
        .set('Authorization', 'Bearer test')
        .send(input)
        .expect(400);
    }
    await http
      .get(`${ROUTE}?cursor=bad`)
      .set('Authorization', 'Bearer test')
      .expect(400);
    await http
      .get(`${ROUTE}?limit=51`)
      .set('Authorization', 'Bearer test')
      .expect(400);
    expect(create).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it('lists and creates comments with the JWT account, and trims the text', async () => {
    const http = request(app.getHttpServer());
    const posted = await http
      .post(ROUTE)
      .set('Authorization', 'Bearer test')
      .send({ requestId: COMMENT, content: '  Hello  ' })
      .expect(201);
    const items = await http
      .get(ROUTE)
      .set('Authorization', 'Bearer test')
      .expect(200);
    expect(create).toHaveBeenCalledWith(USER, POST, {
      requestId: COMMENT,
      content: 'Hello',
    });
    expect(list).toHaveBeenCalledWith(USER, POST, { limit: 10 });
    expect(posted.body).toMatchObject({
      data: { comment: ROW, commentCount: 1 },
    });
    expect(items.body).toMatchObject({ data: { items: [ROW] } });
  });

  it('returns 404 when the post is not visible', async () => {
    list.mockRejectedValueOnce(new NotFoundException());
    await request(app.getHttpServer())
      .get(ROUTE)
      .set('Authorization', 'Bearer test')
      .expect(404);
  });
});
