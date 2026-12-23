import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { ApiSuccess } from '../src/common/types/api-response';
import type { PostChangesDto } from '../src/modules/posts/dto/post-response.dto';
import { PostsService } from '../src/modules/posts/posts.service';
import { createFullApp } from './support/full-app';
import {
  createFullDatabase,
  FULL_PG_ENABLED,
  type FullDatabase,
} from './support/full-postgres';
import {
  ACTOR_A as owner,
  ACTOR_B as friend,
  ACTOR_C as outsider,
  createActors,
} from './support/full-actors';

const suite = FULL_PG_ENABLED ? describe : describe.skip;

suite('Post interactions on isolated PostgreSQL', () => {
  let db: FullDatabase;
  let tokens: Record<string, string>;
  let app: INestApplication<App>;
  let posts: PostsService;

  beforeAll(async () => {
    db = await createFullDatabase();
    const instance = await createFullApp(db);
    app = instance.app;
    tokens = await createActors(instance, db);
    posts = instance.module.get(PostsService);
    await db.client`insert into friendships(user_id, friend_id) values (${friend}, ${owner}), (${owner}, ${friend})`;
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      await db?.close();
    }
  });

  beforeEach(async () => {
    await db.client`truncate posts, notifications cascade`;
  });

  function call(
    actor: string,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${tokens[actor]}`);
  }

  it('filters by audience, rolls back blank edits and handles repeated soft deletion', async () => {
    const post = await posts.createPost(owner, { content: 'Original' }, []);
    const path = `/posts/${post.id}`;
    await call(outsider, 'get', path).expect(200);
    await call(outsider, 'patch', path)
      .send({ revision: 1, content: 'Forged' })
      .expect(404);
    await call(friend, 'delete', path).expect(404);
    await call(owner, 'patch', path)
      .send({ revision: 1, content: '  ' })
      .expect(400);
    await call(owner, 'patch', path)
      .send({ revision: 1, privacy: 'friends' })
      .expect(200);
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
      .send({ revision: 2, content: 'Private', privacy: 'only_me' })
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
    await call(owner, 'patch', path)
      .send({ revision: 3, privacy: 'public' })
      .expect(404);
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
    await posts.updatePost(owner, b.id, { privacy: 'only_me', revision: 1 });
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

  it('sends only counters for unchanged posts and full edits for the current audience', async () => {
    const a = await posts.createPost(owner, { content: 'Unchanged' }, []);
    const b = await posts.createPost(owner, { content: 'Original' }, []);
    const c = await posts.createPost(owner, { content: 'Deleted' }, []);
    const items = [a, b, c, a].map(({ id }) => ({ id, revision: 1 }));
    await posts.updatePost(owner, b.id, {
      content: 'Edited',
      privacy: 'friends',
      revision: 1,
    });
    await posts.deleteOwnPost(owner, c.id);
    await call(friend, 'put', `/posts/${a.id}/reaction`)
      .send({ type: 'like' })
      .expect(200);
    const changes = (response: request.Response) =>
      (response.body as ApiSuccess<PostChangesDto>).data;
    const check = (viewer: string, feed: string) =>
      call(viewer, 'post', '/posts/changes')
        .send({ items, feed })
        .expect(200)
        .then(changes);
    const summary = {
      id: a.id,
      revision: 1,
      reactionCount: 1,
      commentCount: 0,
      currentUserReaction: 'like',
    };
    const friends = await check(friend, 'friends');
    expect(friends.unchanged).toEqual([summary]);
    expect(friends.updated).toMatchObject([
      {
        id: b.id,
        content: 'Edited',
        revision: 2,
        privacy: 'friends',
        permissions: { canEdit: false },
      },
    ]);
    const empty = { unchanged: [], updated: [] };
    expect(await check(outsider, 'friends')).toEqual(empty);
    expect(await check(friend, 'following')).toEqual(empty);
    await db.client`INSERT INTO follows(follower_id,following_id) VALUES (${friend},${owner})`;
    expect(await check(friend, 'following')).toEqual({
      unchanged: [summary],
      updated: [],
    });
    await call(friend, 'put', `/feed/hidden/${a.id}`).expect(200);
    expect((await check(friend, 'recommended')).unchanged).toEqual([]);
    expect((await check(owner, 'recommended')).updated).toMatchObject([
      { id: b.id, permissions: { canEdit: true } },
    ]);
    const guest = () =>
      request(app.getHttpServer())
        .post('/public/posts/changes')
        .send({ items })
        .expect('Cache-Control', 'no-store')
        .expect(200)
        .then(changes);
    expect(await guest()).toEqual({
      unchanged: [{ ...summary, currentUserReaction: null }],
      updated: [],
    });
    await posts.updatePost(owner, a.id, { revision: 1, privacy: 'only_me' });
    await posts.updatePost(owner, b.id, { revision: 2, privacy: 'public' });
    expect(await guest()).toMatchObject({
      unchanged: [],
      updated: [{ id: b.id, revision: 3, privacy: 'public' }],
    });
  });

  it('validates cached post versions and never accepts a private scope from a guest', async () => {
    const item = { id: randomUUID(), revision: 1 };
    const valid = { feed: 'friends', items: [item] };
    await request(app.getHttpServer())
      .post('/posts/changes')
      .send(valid)
      .expect(401);
    await request(app.getHttpServer())
      .post('/public/posts/changes')
      .send(valid)
      .expect(400);
    for (const body of [
      { items: [item] },
      { ...valid, feed: 'other' },
      { ...valid, items: [] },
      { ...valid, items: [null] },
      { ...valid, items: [{ ...item, revision: 0 }] },
      { ...valid, items: [{ ...item, id: 'bad' }] },
      { ...valid, items: [{ ...item, authorId: owner }] },
      { ...valid, items: Array(51).fill(item) },
    ]) {
      await call(friend, 'post', '/posts/changes').send(body).expect(400);
    }
  });

  it('preserves paged replies after parent deletion, enforcing ownership and thread boundaries', async () => {
    const post = await posts.createPost(owner, { content: 'Thread' }, []);
    const other = await posts.createPost(owner, { content: 'Other' }, []);
    const path = `/posts/${post.id}/comments`;
    const root = { requestId: randomUUID(), content: 'Original' };
    const first = {
      requestId: randomUUID(),
      replyToId: root.requestId,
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
      .expect(409);
    await Promise.all([
      call(owner, 'post', path).send(first).expect(201),
      call(owner, 'post', path).send(first).expect(201),
    ]);
    await call(owner, 'post', path)
      .send({ ...first, replyToId: undefined })
      .expect(409);
    await call(owner, 'post', path)
      .send({ ...second, replyToId: first.requestId })
      .expect(201);
    const replies = `${path}/${root.requestId}/replies?limit=1`;
    expect((await call(friend, 'get', replies).expect(200)).body).toMatchObject(
      {
        data: {
          items: [{ id: first.requestId }],
          nextCursor: first.requestId,
        },
      },
    );
    expect(
      (
        await call(
          friend,
          'get',
          `${replies}&cursor=${first.requestId}`,
        ).expect(200)
      ).body,
    ).toMatchObject({
      data: {
        items: [{ id: second.requestId, parentId: root.requestId }],
        nextCursor: null,
      },
    });
    expect((await posts.getVisiblePost(friend, post.id)).commentCount).toBe(3);
    const parent = `${path}/${root.requestId}`;
    await call(owner, 'patch', parent)
      .send({ revision: 1, content: 'Invalid' })
      .expect(404);
    await call(outsider, 'delete', parent).expect(404);
    await call(friend, 'patch', parent)
      .send({ revision: 1, content: 'Edited' })
      .expect(200);
    expect((await call(friend, 'get', path).expect(200)).body).toMatchObject({
      data: { items: [{ content: 'Edited', replyCount: 2 }] },
    });
    await call(friend, 'delete', parent).expect(200);
    await call(friend, 'delete', parent).expect(200);
    await call(owner, 'post', path)
      .send({ ...first, requestId: randomUUID() })
      .expect(409);
    expect((await call(friend, 'get', path).expect(200)).body).toMatchObject({
      data: {
        items: [{ content: null, deleted: true, replyCount: 2 }],
      },
    });
    expect((await posts.getVisiblePost(friend, post.id)).commentCount).toBe(2);
    await call(owner, 'delete', `${path}/${first.requestId}`).expect(200);
    await call(owner, 'delete', `${path}/${second.requestId}`).expect(200);
    expect((await call(friend, 'get', path).expect(200)).body).toMatchObject({
      data: { items: [] },
    });
    expect((await posts.getVisiblePost(friend, post.id)).commentCount).toBe(0);
  });
});
