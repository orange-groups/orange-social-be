import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  ACTOR_A as A,
  ACTOR_B as B,
  ACTOR_C as C,
  createActors,
} from './support/full-actors';
import { createFullApp } from './support/full-app';
import {
  createFullDatabase,
  FULL_PG_ENABLED,
  type FullDatabase,
} from './support/full-postgres';

const suite = FULL_PG_ENABLED ? describe : describe.skip;

suite('One-way follows and per-account write limits', () => {
  let db: FullDatabase;
  let instance: Awaited<ReturnType<typeof createFullApp>>;
  let tokens: Record<string, string>;
  beforeAll(async () => {
    db = await createFullDatabase();
    instance = await createFullApp(db);
    tokens = await createActors(instance, db);
  });
  beforeEach(async () => {
    await db.client`TRUNCATE posts, follows, friendships, friend_requests, notifications CASCADE`;
    await db.client`UPDATE users SET deleted_at=null`;
  });
  afterAll(async () => {
    try {
      await instance?.app.close();
    } finally {
      await db?.close();
    }
  });

  function call(
    method: 'get' | 'put' | 'delete' | 'post',
    path: string,
    actor = A,
  ) {
    return request(instance.app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${tokens[actor]}`);
  }
  const follow = (id: string, actor = A) =>
    call('put', `/follows/${id}`, actor);
  const unfollow = (id: string) => call('delete', `/follows/${id}`);

  it('requires login and an active target other than the viewer', async () => {
    const guest = request(instance.app.getHttpServer());
    await guest.put(`/follows/${B}`).expect(401);
    await guest.delete(`/follows/${B}`).expect(401);
    await guest.get('/feed/following').expect(401);
    await guest.get('/follows').expect(401);
    await follow(A.toUpperCase()).expect(400);
    await unfollow(A).expect(400);
    await follow('invalid').expect(400);
    await follow(randomUUID()).expect(404);
    await call('get', `/follows?viewerId=${B}`).expect(400);
    await call('get', '/follows?limit=51').expect(400);
    await db.client`UPDATE users SET deleted_at=now() WHERE id=${B}`;
    await follow(B).expect(404);
  });

  it('serializes concurrent follows, hides viewer state from guests and preserves reverse follows and friends', async () => {
    const [one, two] = await Promise.all([
      follow(B).expect(200),
      follow(B).expect(200),
    ]);
    const data = { isFollowing: true, followerCount: 1, followingCount: 0 };
    for (const response of [one, two])
      expect(response.body).toMatchObject({ data });
    expect((await call('get', `/profile/${B}`)).body).toMatchObject({
      data: { ...data, relationship: { status: 'none' } },
    });
    expect((await call('get', `/public/profile/${B}`)).body).toMatchObject({
      data: { ...data, isFollowing: false },
    });
    expect((await call('get', '/profile/me')).body).toMatchObject({
      data: { isFollowing: false, followerCount: 0, followingCount: 1 },
    });
    await call('post', '/chat/messages')
      .send({ receiverId: B, content: 'hi', requestId: randomUUID() })
      .expect(403);
    await follow(A, B).expect(200);
    await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${B}),(${B},${A})`;
    await Promise.all([unfollow(B).expect(200), unfollow(B).expect(200)]);
    expect((await call('get', `/profile/${B}`)).body).toMatchObject({
      data: {
        isFollowing: false,
        followerCount: 0,
        followingCount: 1,
        relationship: { status: 'friends' },
      },
    });
    expect(await db.client`SELECT * FROM follows`).toHaveLength(1);
  });

  it('paginates only active followed users and their public posts, even for friends', async () => {
    await follow(B).expect(200);
    await follow(C).expect(200);
    await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${B}),(${B},${A})`;
    await db.client`INSERT INTO posts(author_id,content,privacy) VALUES
      (${A},'own','public'),(${B},'friends','friends'),(${B},'private','only_me'),
      (${B},'one','public'),(${B},'two','public')`;
    const page = (await call('get', '/follows?limit=1').expect(200)).body as {
      data: { nextCursor: string; items: { id: string }[] };
    };
    expect(page.data.items).toMatchObject([{ id: C }]);
    const next = `/follows?cursor=${page.data.nextCursor}`;
    await call('get', next, B).expect(400);
    expect((await call('get', next)).body).toMatchObject({
      data: { items: [{ id: B }] },
    });
    const feed = (await call('get', '/feed/following?limit=1').expect(200))
      .body as {
      data: { nextCursor: string; items: { id: string; privacy: string }[] };
    };
    const cursor = feed.data.nextCursor;
    const after = `/feed/following?cursor=${cursor}`;
    await call('get', `/feed?cursor=${cursor}`).expect(400);
    await call('get', after, B).expect(400);
    const second = (await call('get', after).expect(200)).body as typeof feed;
    const posts = [...feed.data.items, ...second.data.items];
    expect(posts.map((p) => p.privacy)).toEqual(['public', 'public']);
    expect(new Set(posts.map((p) => p.id)).size).toBe(2);
    await unfollow(B).expect(200);
    expect((await call('get', after)).body).toMatchObject({
      data: { items: [] },
    });
    await db.client`UPDATE users SET deleted_at=now() WHERE id=${C}`;
    expect((await call('get', '/follows')).body).toMatchObject({
      data: { items: [] },
    });
    expect((await call('get', '/profile/me')).body).toMatchObject({
      data: { followingCount: 0 },
    });
  });

  it('limits rapid PUT requests by account and always allows unfollow', async () => {
    for (let i = 0; i < 20; i++) await follow(B, C).expect(200);
    await follow(B, C).expect(429).expect('Retry-After', /^\d+$/);
    await call('delete', `/follows/${B}`, C).expect(200);
    await follow(B).expect(200);
  });

  it('blocks repeated or high-volume posts, preserves request retries and resets after expiry', async () => {
    const send = (content: string, requestId = randomUUID(), actor = A) =>
      call('post', '/posts', actor).send({ content, requestId });
    const first = randomUUID();
    await send('Test posts', first).expect(201);
    await send('TEST   posts').expect(201);
    const rejected = await send('test posts')
      .expect(429)
      .expect('Retry-After', /^\d+$/);
    expect(rejected.body).toMatchObject({
      success: false,
      error: { code: 'TOO_MANY_REQUESTS' },
    });
    await send('Test posts', first).expect(201);
    await send('Test posts', randomUUID(), B).expect(201);
    for (let i = 0; i < 4; i++) await send(`fresh ${i}`).expect(201);
    await call('delete', `/posts/${first}`).expect(200);
    await send('another').expect(429);
    await db.client`UPDATE posts SET created_at=now()-interval '61 seconds' WHERE author_id=${A}`;
    await send('Test posts').expect(201);
  });

  it('shares the comment quota across replies and posts with no extra count or notification', async () => {
    const post = randomUUID(),
      other = randomUUID();
    await db.client`INSERT INTO posts(id,author_id,content) VALUES (${post},${B},'one'),(${other},${B},'two')`;
    const root = randomUUID();
    const send = (id: string, requestId = randomUUID(), replyToId?: string) =>
      call('post', `/posts/${id}/comments`).send({
        requestId,
        content: 'same',
        replyToId,
      });
    await send(post, root).expect(201);
    await send(post, root).expect(201);
    const parallel = await Promise.all([
      send(post, randomUUID(), root),
      send(other),
    ]);
    expect(parallel.map((r) => r.status).sort()).toEqual([201, 429]);
    await send(post, randomUUID(), root).expect(429);
    expect(await db.client`SELECT * FROM comments`).toHaveLength(2);
    expect(await db.client`SELECT * FROM notifications`).toHaveLength(2);
    expect(
      await db.client`SELECT sum(comment_count)::int AS n FROM posts`,
    ).toMatchObject([{ n: 2 }]);
  });

  it('counts cancelled invitations without charging a retry of a pending request', async () => {
    const invite = () =>
      call('post', '/friends/requests').send({ receiverId: B });
    for (let i = 0; i < 2; i++) {
      const r = await invite().expect(201);
      const { id } = (r.body as { data: { id: string } }).data;
      expect((await invite().expect(201)).body).toMatchObject({ data: { id } });
      await call('delete', `/friends/requests/${id}`).expect(200);
    }
    await invite().expect(429);
    expect(await db.client`SELECT * FROM friend_requests`).toHaveLength(2);
  });
});
