import request from 'supertest';
import { randomUUID } from 'node:crypto';
import {
  createFullDatabase,
  FULL_PG_ENABLED,
  type FullDatabase,
} from './support/full-postgres';
import { createFullApp } from './support/full-app';
import {
  ACTOR_A as A,
  ACTOR_B as B,
  ACTOR_C as C,
  createActors,
} from './support/full-actors';
import { FriendsService } from '../src/modules/friends/friends.service';
import { CommentsService } from '../src/modules/comments/comments.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { SavedService } from '../src/modules/saved/saved.service';

type Comment = {
  id: string;
  parentId: string | null;
  replyToId: string | null;
  revision: number;
};
(FULL_PG_ENABLED ? describe : describe.skip)(
  'G3/G4 comments, saved and cross-feature PostgreSQL regressions',
  () => {
    let db: FullDatabase;
    let instance: Awaited<ReturnType<typeof createFullApp>>;
    let tokens: Record<string, string>;
    beforeAll(async () => {
      db = await createFullDatabase();
      instance = await createFullApp(db);
      tokens = await createActors(instance, db);
    });
    afterAll(async () => {
      try {
        if (instance) await instance.app.close();
      } finally {
        if (db) await db.close();
      }
    });
    beforeEach(async () => {
      await db.client`TRUNCATE posts,friendships,notifications CASCADE`;
    });
    const call = (
      method: 'get' | 'post' | 'patch' | 'delete' | 'put',
      path: string,
      actor = A,
    ) =>
      request(instance.app.getHttpServer())
        [method](path)
        .set('Authorization', `Bearer ${tokens[actor]}`);
    let fixtureId = 0;
    async function post(privacy = 'public') {
      const r = await call('post', '/posts')
        .send({
          content: `Needle confidential content ${++fixtureId}`,
          privacy,
        })
        .expect(201);
      return (r.body as { data: { id: string } }).data.id;
    }
    async function comment(
      postId: string,
      actor = B,
      replyToId?: string,
      requestId = randomUUID(),
    ) {
      const r = await call('post', `/posts/${postId}/comments`, actor)
        .send({ requestId, content: 'Comment confidential text', replyToId })
        .expect(201);
      return (r.body as { data: { comment: Comment } }).data.comment;
    }
    it('normalizes reply-to-reply, preserves recipient identity on fresh pagination, and deduplicates request/count/notifications', async () => {
      const id = await post();
      const root = await comment(id, A);
      const req = randomUUID();
      const first = await comment(id, B, root.id, req);
      await comment(id, B, root.id, req);
      const second = await comment(id, C, first.id);
      expect(second.parentId).toBe(root.id);
      expect(second.replyToId).toBe(first.id);
      const [stored] =
        await db.client`SELECT comment_count FROM posts WHERE id=${id}`;
      expect(stored.comment_count).toBe(3);
      const notifications =
        await db.client`SELECT recipient_id FROM notifications ORDER BY recipient_id`;
      expect(notifications).toHaveLength(3);
      expect(notifications.filter((n) => n.recipient_id === A)).toHaveLength(2);
      expect(notifications.filter((n) => n.recipient_id === B)).toHaveLength(1);
      const page = await call(
        'get',
        `/posts/${id}/comments/${root.id}/replies?limit=1`,
      ).expect(200);
      const cursor = (page.body as { data: { nextCursor: string } }).data
        .nextCursor;
      const next = await call(
        'get',
        `/posts/${id}/comments/${root.id}/replies?limit=1&cursor=${cursor}`,
      ).expect(200);
      expect(next.body).toMatchObject({
        data: {
          items: [{ id: second.id, replyTo: { id: B, fullName: 'Bob' } }],
        },
      });
    });
    it('only comment author edits, post owner deletes, stale edits conflict and deletion retries count once', async () => {
      const id = await post();
      const root = await comment(id);
      await call('patch', `/posts/${id}/comments/${root.id}`, A)
        .send({ revision: 1, content: 'impersonated' })
        .expect(404);
      await call('patch', `/posts/${id}/comments/${root.id}`, B)
        .send({ revision: 1, content: 'edited' })
        .expect(200);
      await call('patch', `/posts/${id}/comments/${root.id}`, B)
        .send({ revision: 1, content: 'stale' })
        .expect(409);
      await call('delete', `/posts/${id}/comments/${root.id}`, C).expect(404);
      await call('delete', `/posts/${id}/comments/${root.id}`, A).expect(200);
      await call('delete', `/posts/${id}/comments/${root.id}`, A).expect(200);
      const [row] =
        await db.client`SELECT comment_count FROM posts WHERE id=${id}`;
      expect(row.comment_count).toBe(0);
      await call('patch', `/posts/${id}/comments/${root.id}`, B)
        .send({ revision: 2, content: 'resurrect' })
        .expect(404);
    });
    it('anonymizes deleted root while retaining replies and rejects every new reply into its thread', async () => {
      const id = await post();
      const root = await comment(id);
      const child = await comment(id, C, root.id);
      await call('delete', `/posts/${id}/comments/${root.id}`, B).expect(200);
      const roots = await call('get', `/posts/${id}/comments`).expect(200);
      expect(roots.body).toMatchObject({
        data: {
          items: [
            {
              id: root.id,
              author: null,
              content: null,
              deleted: true,
              replyCount: 1,
            },
          ],
        },
      });
      const replies = await call(
        'get',
        `/posts/${id}/comments/${root.id}/replies`,
      ).expect(200);
      expect(replies.body).toMatchObject({
        data: { items: [{ id: child.id }] },
      });
      for (const replyToId of [root.id, child.id])
        await call('post', `/posts/${id}/comments`, C)
          .send({ requestId: randomUUID(), content: 'late', replyToId })
          .expect(409);
      expect(JSON.stringify(roots.body)).not.toContain(
        'Comment confidential text',
      );
    });
    it('rejects cross-post parents/cursors and reused idempotency payloads', async () => {
      const id = await post();
      const other = await post();
      const root = await comment(id);
      const req = randomUUID();
      await comment(id, B, undefined, req);
      await call('post', `/posts/${other}/comments`, B)
        .send({
          requestId: randomUUID(),
          content: 'wrong parent',
          replyToId: root.id,
        })
        .expect(409);
      await call('get', `/posts/${other}/comments?cursor=${root.id}`).expect(
        409,
      );
      await call('post', `/posts/${id}/comments`, B)
        .send({ requestId: req, content: 'changed payload' })
        .expect(409);
    });
    it('serializes root deletion versus reply, keeps persisted count equal to active rows', async () => {
      const id = await post();
      const root = await comment(id);
      const result = await db.race(
        'SELECT id FROM users ORDER BY id FOR NO KEY UPDATE',
        [
          () => instance.module.get(CommentsService).remove(B, id, root.id),
          () =>
            instance.module.get(CommentsService).create(C, id, {
              requestId: randomUUID(),
              content: 'race',
              replyToId: root.id,
            }),
        ],
      );
      expect(result[0].status).toBe('fulfilled');
      const [row] =
        await db.client`SELECT p.comment_count,(SELECT count(*)::int FROM comments c WHERE c.post_id=p.id AND c.deleted_at IS NULL) AS actual FROM posts p WHERE p.id=${id}`;
      expect(row.comment_count).toBe(row.actual);
    });
    it('rechecks current privacy before reply/edit/list and does not leak notification text', async () => {
      const id = await post();
      const root = await comment(id, B);
      await comment(id, A, root.id);
      await call('patch', `/posts/${id}`)
        .send({ revision: 1, privacy: 'only_me' })
        .expect(200);
      await call('post', `/posts/${id}/comments`, B)
        .send({
          requestId: randomUUID(),
          content: 'stale draft',
          replyToId: root.id,
        })
        .expect(404);
      await call('get', `/posts/${id}/comments`, B).expect(404);
      await instance.module
        .get(NotificationsService)
        .listForUser(B, { limit: 10, unreadOnly: false });
      const list = await call('get', '/notifications', B).expect(200);
      expect(JSON.stringify(list.body)).not.toContain('confidential');
      await call('delete', `/posts/${id}`).expect(200);
      await call('get', `/posts/${id}`, B).expect(404);
    });
    it('saved entries are private/idempotent, unavailable entries are neutral and searchable content never leaks', async () => {
      await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${B}),(${B},${A})`;
      const id = await post('friends');
      await call('put', `/saved/${id}`, B).expect(200);
      await call('put', `/saved/${id}`, B).expect(200);
      expect((await call('get', '/saved', C).expect(200)).body).toMatchObject({
        data: { items: [] },
      });
      await instance.module.get(FriendsService).removeFriend(A, B);
      const list = await call('get', '/saved', B).expect(200);
      expect(list.body).toMatchObject({
        data: { items: [{ postId: id, available: false, post: null }] },
      });
      expect(JSON.stringify(list.body)).not.toContain('Needle');
      expect(JSON.stringify(list.body)).not.toContain('Alice');
      for (const filter of ['text', 'media'])
        expect(
          (await call('get', `/saved?filter=${filter}`, B).expect(200)).body,
        ).toMatchObject({ data: { items: [] } });
      for (const q of ['Needle', 'Alice'])
        expect(
          (await call('get', `/saved?q=${q}`, B).expect(200)).body,
        ).toMatchObject({ data: { items: [] } });
      await call('patch', `/posts/${id}`)
        .send({ revision: 1, privacy: 'public' })
        .expect(200);
      expect(
        (await call('get', '/saved?q=Needle', B).expect(200)).body,
      ).toMatchObject({ data: { items: [{ postId: id, available: true }] } });
      expect(
        (await call('get', '/saved?q=Needle&filter=text', B).expect(200)).body,
      ).toMatchObject({ data: { items: [{ postId: id }] } });
      expect(
        (await call('get', '/saved?filter=media', B).expect(200)).body,
      ).toMatchObject({ data: { items: [] } });
      await call('get', '/saved?filter=unknown', B).expect(400);
      await db.client`INSERT INTO post_media(post_id,type,url,storage_key) VALUES (${id},'image','https://fixture.invalid/public.png','public')`;
      expect(
        (await call('get', '/saved?q=Needle&filter=media', B).expect(200)).body,
      ).toMatchObject({ data: { items: [{ postId: id }] } });
      expect(
        (await call('get', '/saved?filter=text', B).expect(200)).body,
      ).toMatchObject({ data: { items: [] } });
      await call('delete', `/posts/${id}`).expect(200);
      await call('delete', `/saved/${id}`, B).expect(200);
      await call('delete', `/saved/${id}`, B).expect(200);
      expect((await call('get', '/saved', B).expect(200)).body).toMatchObject({
        data: { items: [] },
      });
    });
    it('searches all saved rows server-side and cannot page into another owner list', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        const id = await post();
        ids.push(id);
        await call('put', `/saved/${id}`, B).expect(200);
      }
      const page = await call('get', '/saved?limit=1', B).expect(200);
      const cursor = (page.body as { data: { nextCursor: string } }).data
        .nextCursor;
      await call('get', `/saved?cursor=${cursor}`, C).expect(409);
      const search = await call('get', '/saved?q=Needle&limit=50', B).expect(
        200,
      );
      expect(
        (search.body as { data: { items: unknown[] } }).data.items,
      ).toHaveLength(3);
      expect(ids).toHaveLength(3);
    });
    it('serializes unfriend versus save and refuses new saves after relation removal', async () => {
      await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${B}),(${B},${A})`;
      const id = await post('friends');
      const result = await db.race(
        'SELECT id FROM users ORDER BY id FOR NO KEY UPDATE',
        [
          () => instance.module.get(FriendsService).removeFriend(A, B),
          () => instance.module.get(SavedService).save(B, id),
        ],
      );
      expect(result[0].status).toBe('fulfilled');
      await call('put', `/saved/${id}`, B).expect(404);
      const list = await call('get', '/saved', B).expect(200);
      expect(JSON.stringify(list.body)).not.toContain('Needle');
    });
  },
);
