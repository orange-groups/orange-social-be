import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureHttpApi } from '../src/common/configure-http-api';
import { DrizzleService } from '../src/database/drizzle.service';
import { AuthSessionService } from '../src/modules/auth/auth-session.service';
import { PostsService } from '../src/modules/posts/posts.service';

// Opt in only with a disposable Unix socket and a test copy of the project schema.
const socket = process.env.POST_TEST_PG_SOCKET;
const suite = socket ? describe : describe.skip;

suite('Post interactions on isolated PostgreSQL', () => {
  const owner = randomUUID();
  const friend = randomUUID();
  const outsider = randomUUID();
  let sql: postgres.Sql;
  let app: INestApplication<App>;
  let posts: PostsService;

  beforeAll(async () => {
    if (!socket?.startsWith('/') || socket.includes('..')) {
      throw new Error('An absolute test socket directory is required');
    }
    sql = postgres({
      host: socket,
      port: 54938,
      username: 'orange_test',
      database: 'postgres',
      prepare: false,
    });
    for (const id of [owner, friend, outsider]) {
      await sql`insert into users(id, email, username, password_hash, full_name)
        values (${id}, ${id + '@example.invalid'}, ${id}, 'disabled', 'Test')`;
    }
    await sql`insert into friendships(user_id, friend_id) values (${friend}, ${owner}), (${owner}, ${friend})`;
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DrizzleService)
      .useValue({ db: drizzle(sql) })
      .overrideProvider(AuthSessionService)
      .useValue({
        verifyAccessToken: (sub: string) => Promise.resolve({ sub }),
      })
      .compile();
    app = module.createNestApplication();
    configureHttpApi(app);
    await app.init();
    posts = module.get(PostsService);
  });

  afterAll(async () => {
    await app?.close();
    if (sql) {
      try {
        await sql`delete from users where id in (${owner}, ${friend}, ${outsider})`;
      } finally {
        await sql.end();
      }
    }
  });

  function call(
    actor: string,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${actor}`);
  }

  it('filters by audience, rolls back blank edits and handles repeated soft deletion', async () => {
    const post = await posts.createPost(owner, { content: 'Original' }, []);
    const path = `/posts/${post.id}`;
    await call(outsider, 'get', path).expect(200);
    await call(outsider, 'patch', path).send({ content: 'Forged' }).expect(404);
    await call(friend, 'delete', path).expect(404);
    await call(owner, 'patch', path).send({ content: '  ' }).expect(400);
    await call(owner, 'patch', path).send({ privacy: 'friends' }).expect(200);
    await call(outsider, 'get', path).expect(404);
    expect(await posts.getVisiblePost(friend, post.id)).toMatchObject({
      content: 'Original',
      privacy: 'friends',
      permissions: { canEdit: false, canDelete: false },
    });
    expect(
      (await posts.listFriendsFeed(friend, { limit: 10 })).items,
    ).toHaveLength(1);
    await call(owner, 'patch', path)
      .send({ content: 'Private', privacy: 'only_me' })
      .expect(200);
    expect(
      (await posts.listFriendsFeed(friend, { limit: 10 })).items,
    ).toHaveLength(0);
    await call(friend, 'get', path).expect(404);
    await call(friend, 'get', `${path}/comments`).expect(404);
    await call(friend, 'put', `${path}/reaction`).expect(404);
    await call(owner, 'delete', path).expect(200);
    await call(owner, 'delete', path).expect(200);
    await call(owner, 'get', path).expect(404);
    await call(owner, 'patch', path).send({ privacy: 'public' }).expect(404);
    expect((await posts.listOwnPosts(owner, { limit: 10 })).items).toHaveLength(
      0,
    );
  });

  it('counts concurrent reactions once, even after switching types', async () => {
    const post = await posts.createPost(owner, { content: 'Reactions' }, []);
    const path = `/posts/${post.id}/reaction`;
    await Promise.all([
      call(friend, 'put', path).expect(200),
      call(friend, 'put', path).expect(200),
    ]);
    await call(friend, 'put', path).send({ type: 'like' }).expect(200);
    expect(await posts.getVisiblePost(friend, post.id)).toMatchObject({
      reactionCount: 1,
      currentUserReaction: 'like',
    });
    await call(friend, 'delete', path).expect(200);
    await call(friend, 'delete', path).expect(200);
    expect(await posts.getVisiblePost(friend, post.id)).toMatchObject({
      reactionCount: 0,
      currentUserReaction: null,
    });
  });

  it('rechecks saved IDs in order, excluding duplicates, private and removed posts', async () => {
    const a = await posts.createPost(owner, { content: 'A' }, []);
    const b = await posts.createPost(
      owner,
      { content: 'B', privacy: 'friends' },
      [],
    );
    const c = await posts.createPost(owner, { content: 'C' }, []);
    const ids = [c.id, a.id, b.id, c.id.toUpperCase()];
    const lookup = () =>
      call(friend, 'post', '/posts/lookup').send({ ids }).expect(200);
    expect((await lookup()).body).toMatchObject({
      data: [{ id: c.id }, { id: a.id }, { id: b.id }],
    });
    await posts.updateOwnPost(owner, b.id, { privacy: 'only_me' });
    await posts.deleteOwnPost(owner, c.id);
    expect((await lookup()).body).toMatchObject({ data: [{ id: a.id }] });
    for (const invalid of [[], ['bad'], Array<string>(51).fill(a.id)]) {
      await call(friend, 'post', '/posts/lookup')
        .send({ ids: invalid })
        .expect(400);
    }
    await request(app.getHttpServer())
      .post('/posts/lookup')
      .send({ ids })
      .expect(401);
  });

  it('preserves paged replies after parent deletion, enforcing ownership and thread boundaries', async () => {
    const post = await posts.createPost(owner, { content: 'Thread' }, []);
    const other = await posts.createPost(owner, { content: 'Other' }, []);
    const path = `/posts/${post.id}/comments`;
    const root = { requestId: randomUUID(), content: 'Original' };
    const first = {
      requestId: randomUUID(),
      parentId: root.requestId,
      content: 'Reply',
    };
    const second = {
      ...first,
      requestId: randomUUID(),
      content: 'Another reply',
    };
    await call(friend, 'post', path).send(root).expect(201);
    await call(owner, 'post', `/posts/${other.id}/comments`)
      .send(first)
      .expect(404);
    await Promise.all([
      call(owner, 'post', path).send(first).expect(201),
      call(owner, 'post', path).send(first).expect(201),
    ]);
    await call(owner, 'post', path)
      .send({ ...first, parentId: undefined })
      .expect(409);
    await call(owner, 'post', path)
      .send({ ...second, parentId: first.requestId })
      .expect(404);
    await call(owner, 'post', path).send(second).expect(201);
    const replies = `${path}?parentId=${root.requestId}&limit=1`;
    expect((await call(friend, 'get', replies).expect(200)).body).toMatchObject(
      {
        data: {
          items: [{ id: second.requestId }],
          nextCursor: second.requestId,
          commentCount: 3,
        },
      },
    );
    expect(
      (
        await call(
          friend,
          'get',
          `${replies}&cursor=${second.requestId}`,
        ).expect(200)
      ).body,
    ).toMatchObject({
      data: { items: [{ id: first.requestId }], nextCursor: null },
    });
    const parent = `${path}/${root.requestId}`;
    await call(owner, 'patch', parent).send({ content: 'Invalid' }).expect(404);
    await call(owner, 'delete', parent).expect(404);
    await call(friend, 'patch', parent).send({ content: 'Edited' }).expect(200);
    expect((await call(friend, 'get', path).expect(200)).body).toMatchObject({
      data: { items: [{ content: 'Edited', replyCount: 2 }] },
    });
    await call(friend, 'delete', parent).expect(200);
    await call(friend, 'delete', parent).expect(200);
    await call(owner, 'post', path)
      .send({ ...first, requestId: randomUUID() })
      .expect(404);
    expect((await call(friend, 'get', path).expect(200)).body).toMatchObject({
      data: {
        items: [{ content: '', deleted: true, replyCount: 2 }],
        commentCount: 2,
      },
    });
    await call(owner, 'delete', `${path}/${first.requestId}`).expect(200);
    await call(owner, 'delete', `${path}/${second.requestId}`).expect(200);
    expect((await call(friend, 'get', path).expect(200)).body).toMatchObject({
      data: { items: [], commentCount: 0 },
    });
  });
});
