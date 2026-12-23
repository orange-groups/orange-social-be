import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { ChatService } from '../src/modules/chat/chat.service';
import { BlocksService } from '../src/modules/friends/blocks.service';
import { FollowsService } from '../src/modules/friends/follows.service';
import { FriendsService } from '../src/modules/friends/friends.service';
import { FriendsRepository } from '../src/modules/friends/repositories/friends.repository';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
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

suite('Account blocking on isolated PostgreSQL', () => {
  let db: FullDatabase;
  let instance: Awaited<ReturnType<typeof createFullApp>>;
  let tokens: Record<string, string>;
  beforeAll(async () => {
    db = await createFullDatabase();
    instance = await createFullApp(db);
    tokens = await createActors(instance, db);
  });
  beforeEach(async () => {
    await db.client`TRUNCATE user_blocks, friendships, follows, friend_requests,
      chat_conversations, notifications, posts CASCADE`;
    await db.client`UPDATE users SET deleted_at=null`;
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    try {
      await instance?.app.close();
    } finally {
      await db?.close();
    }
  });

  function call(
    method: 'get' | 'post' | 'put' | 'delete' | 'patch',
    path: string,
    actor = A,
  ) {
    return request(instance.app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${tokens[actor]}`);
  }
  const block = (target = B, actor = A) =>
    call('put', `/blocks/${target}`, actor);
  const unblock = (target = B, actor = A) =>
    call('delete', `/blocks/${target}`, actor);
  const list = async (path: string, actor = A) =>
    (
      (await call('get', path, actor).expect(200)).body as {
        data: { items: unknown[]; nextCursor: string | null };
      }
    ).data;

  it('validates the authenticated actor, target and list parameters', async () => {
    const guest = request(instance.app.getHttpServer());
    await guest.get('/blocks').expect(401);
    await guest.put(`/blocks/${B}`).expect(401);
    await guest.delete(`/blocks/${B}`).expect(401);
    await block(A.toUpperCase()).expect(400);
    await unblock(A).expect(400);
    await block('invalid').expect(400);
    await block(randomUUID()).expect(404);
    await call('get', `/blocks?viewerId=${B}`).expect(400);
    await call('get', '/blocks?limit=51').expect(400);
    await db.client`UPDATE users SET deleted_at=now() WHERE id=${B}`;
    await block().expect(404);
    await expect(
      db.client`INSERT INTO user_blocks(blocker_id,blocked_id) VALUES (${A},${A})`,
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('lists only outgoing blocks, scopes cursors, and keeps the reverse block on removal', async () => {
    const refresh = jest.spyOn(
      instance.module.get(NotificationsService),
      'relationshipsChanged',
    );
    for (const id of [B.toUpperCase(), B]) {
      expect((await block(id).expect(200)).body).toMatchObject({
        data: { userId: B, blocked: true },
      });
    }
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith([A, B]);
    expect((await list('/blocks', B)).items).toEqual([]);
    await block(C).expect(200);
    await db.client`UPDATE user_blocks SET created_at=now()`;
    const first = await list('/blocks?limit=1');
    expect(first.items).toEqual([
      { id: C, username: 'Carol', fullName: 'Carol', avatarUrl: null },
    ]);
    const next = `?cursor=${first.nextCursor}`;
    await call('get', `/blocks${next}`, B).expect(400);
    await call('get', `/follows${next}`).expect(400);
    expect(await list(`/blocks${next}`)).toMatchObject({
      items: [{ id: B }],
      nextCursor: null,
      hasMore: false,
    });
    await unblock(A, B).expect(200);
    await call('get', `/profile/${B}`).expect(404);
    await block(A, B).expect(200);
    await unblock().expect(200);
    await unblock().expect(200);
    await call('get', `/profile/${B}`).expect(404);
    await unblock(A, B).expect(200);
    await call('get', `/profile/${B}`).expect(200);
  });

  it('cancels pending requests, hides notifications and prevents interactions both ways', async () => {
    const { id } = await instance.module.get(FriendsService).sendRequest(B, A);
    const [notice] = await db.client<
      { id: string }[]
    >`SELECT id FROM notifications WHERE recipient_id=${A}`;
    await block().expect(200);
    expect((await list('/friends/requests?direction=incoming')).items).toEqual(
      [],
    );
    await call('post', `/friends/requests/${id}/accept`).expect(404);
    expect((await list('/notifications')).items).toEqual([]);
    expect(
      (await call('get', '/notifications/unread-count')).body,
    ).toMatchObject({ data: { unreadCount: 0 } });
    await call('patch', `/notifications/${notice.id}/read`).expect(404);
    expect((await call('patch', '/notifications/read-all')).body).toMatchObject(
      { data: { updatedCount: 0 } },
    );
    for (const [actor, peer, query] of [
      [A, B, 'Bob'],
      [B, A, 'Alice'],
    ]) {
      expect((await list(`/users?q=${query}`, actor)).items).toEqual([]);
      await call('get', `/profile/${peer}`, actor).expect(404);
      await call('post', '/friends/requests', actor)
        .send({ receiverId: peer })
        .expect(404);
      await call('put', `/follows/${peer}`, actor).expect(404);
    }
    expect((await list('/users?q=Bob', C)).items).toMatchObject([{ id: B }]);
    await unblock().expect(200);
    expect(
      (await list('/friends/requests?direction=incoming')).items,
    ).toMatchObject([{ id }]);
    await call('post', `/friends/requests/${id}/accept`).expect(200);
  });

  it('removes friendship and follows and hides history, including retries and read receipts', async () => {
    await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${B}),(${B},${A})`;
    await db.client`INSERT INTO follows(follower_id,following_id) VALUES (${A},${B}),(${B},${A}),(${A},${C})`;
    const chat = instance.module.get(ChatService);
    const dto = { requestId: randomUUID(), receiverId: B, content: 'test' };
    const message = await chat.send(A, dto);
    const path = `/chat/conversations/${message.conversationId}`;
    await block().expect(200);
    expect((await list('/follows')).items).toMatchObject([{ id: C }]);
    expect((await list('/follows', B)).items).toEqual([]);
    for (const [actor, peer] of [
      [A, B],
      [B, A],
    ]) {
      expect((await list('/friends', actor)).items).toEqual([]);
      expect((await list('/chat/conversations', actor)).items).toEqual([]);
      expect(
        (await call('get', `/chat/with/${peer}`, actor)).body,
      ).toMatchObject({ data: { conversation: null, canSend: false } });
      await call('get', `${path}/messages`, actor).expect(404);
      await call('post', `${path}/read`, actor)
        .send({ messageId: message.id })
        .expect(404);
      await call('post', '/chat/messages', actor)
        .send({ ...dto, receiverId: peer })
        .expect(403);
      expect(await chat.canSend(actor, peer)).toBe(false);
    }
    await unblock().expect(200);
    expect((await list(`${path}/messages`, B)).items).toMatchObject([
      { id: message.id },
    ]);
    expect((await call('get', `/profile/${B}`)).body).toMatchObject({
      data: {
        isFollowing: true,
        followerCount: 1,
        followingCount: 1,
        relationship: { status: 'friends' },
      },
    });
    expect(await chat.canSend(A, B)).toBe(true);
    expect(await chat.canSend(B, A)).toBe(true);
  });

  it.each([true, false])(
    'restores only the original follow after both unblock (first blocker lifts first: %s)',
    async (first) => {
      await db.client`INSERT INTO follows(follower_id,following_id,created_at)
      VALUES (${B},${A},'2026-01-01T12:00:00.123456Z')`;
      await block().expect(200);
      await block().expect(200);
      await block(A, B).expect(200);
      const liftFirst = () => (first ? unblock() : unblock(A, B));
      const liftLast = () => (first ? unblock(A, B) : unblock());
      await liftFirst().expect(200);
      await liftFirst().expect(200);
      expect(await db.client`SELECT * FROM follows`).toHaveLength(0);
      await liftLast().expect(200);
      await liftLast().expect(200);
      expect(
        await db.client`SELECT follower_id, following_id,
      created_at='2026-01-01T12:00:00.123456Z' AS original FROM follows`,
      ).toEqual([{ follower_id: B, following_id: A, original: true }]);
      expect(await db.client`SELECT * FROM friendships`).toHaveLength(0);
      await db.client`DELETE FROM follows`;
      await block().expect(200);
      await unblock().expect(200);
      expect(await db.client`SELECT * FROM follows`).toHaveLength(0);
    },
  );

  it('applies visibility to feeds, saved items, previous IDs and comments on a third-party post', async () => {
    const post = randomUUID(),
      common = randomUUID(),
      comment = randomUUID();
    await db.client`INSERT INTO posts(id,author_id,content,privacy) VALUES
      (${post},${A},'orange','public'),(${common},${C},'shared','public')`;
    const path = `/posts/${post}`;
    const comments = `/posts/${common}/comments`;
    await call('put', `/saved/${post}`, B).expect(200);
    await call('post', comments)
      .send({ requestId: comment, content: 'reply here' })
      .expect(201);
    await block().expect(200);
    await call('get', path, B).expect(404);
    await call('get', `/posts?authorId=${A}`, B).expect(404);
    await call('get', path, C).expect(200);
    await request(instance.app.getHttpServer())
      .get(`/public${path}`)
      .expect(200);
    expect((await list('/feed/recommended', B)).items).toMatchObject([
      { id: common },
    ]);
    expect(
      (await call('post', '/posts/lookup', B).send({ ids: [post] })).body,
    ).toMatchObject({ data: [] });
    expect(
      (
        await call('post', '/posts/changes', B).send({
          items: [{ id: post, revision: 1 }],
          feed: 'recommended',
        })
      ).body,
    ).toMatchObject({ data: { unchanged: [], updated: [] } });
    expect((await list('/saved', B)).items).toMatchObject([
      { available: false, post: null },
    ]);
    expect((await list('/saved?q=orange', B)).items).toEqual([]);
    await call('put', `/saved/${post}`, B).expect(404);
    await call('put', `${path}/reaction`, B).send({ type: 'like' }).expect(404);
    await call('post', `${path}/comments`, B)
      .send({ requestId: randomUUID(), content: 'test' })
      .expect(404);
    expect((await list(comments, B)).items).toEqual([]);
    expect((await list(comments, C)).items).toMatchObject([{ id: comment }]);
    await call('get', `${comments}/${comment}/replies`, B).expect(404);
    await call('post', comments, B)
      .send({ requestId: randomUUID(), replyToId: comment, content: 'test' })
      .expect(409);
  });

  it('serializes blocks with an incoming follow and friend request', async () => {
    const result = await db.race<unknown>(
      'SELECT id FROM users ORDER BY id FOR NO KEY UPDATE',
      [
        () => instance.module.get(BlocksService).set(A, B, true),
        () => instance.module.get(FollowsService).set(B, A, true),
        () => instance.module.get(FriendsService).sendRequest(B, A),
      ],
    );
    expect(result[0].status).toBe('fulfilled');
    for (const outcome of result.slice(1)) {
      if (outcome.status === 'rejected')
        expect(outcome.reason).toMatchObject({ status: 404 });
    }
    expect(await db.client`SELECT * FROM follows`).toHaveLength(0);
    expect(
      await db.client`SELECT * FROM friend_requests WHERE status='pending'`,
    ).toHaveLength(0);
    expect(await db.client`SELECT * FROM user_blocks`).toHaveLength(1);
  });

  it('rolls back the block and friendship removal without broadcasting on failure', async () => {
    await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${B}),(${B},${A})`;
    const refresh = jest.spyOn(
      instance.module.get(NotificationsService),
      'relationshipsChanged',
    );
    jest
      .spyOn(instance.module.get(FriendsRepository), 'cancelPairRequests')
      .mockRejectedValueOnce(new Error('rollback'));
    await expect(
      instance.module.get(BlocksService).set(A, B, true),
    ).rejects.toThrow('rollback');
    expect(await db.client`SELECT * FROM friendships`).toHaveLength(2);
    expect(await db.client`SELECT * FROM user_blocks`).toHaveLength(0);
    expect(refresh).not.toHaveBeenCalled();
  });
});
