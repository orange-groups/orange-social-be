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
import { ReactionsService } from '../src/modules/reactions/reactions.service';

(FULL_PG_ENABLED ? describe : describe.skip)(
  'G2 production HTTP and PostgreSQL regressions',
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
      await db.client`TRUNCATE posts, friendships, notifications CASCADE`;
    });
    const call = (
      method: 'get' | 'post' | 'patch' | 'delete' | 'put',
      route: string,
      actor = A,
    ) =>
      request(instance.app.getHttpServer())
        [method](route)
        .set('Authorization', `Bearer ${tokens[actor]}`);
    const create = async (privacy = 'public') => {
      const response = await call('post', '/posts')
        .send({ content: 'Original private text', privacy })
        .expect(201);
      return (
        response.body as {
          data: { id: string; revision: number; createdAt: string };
        }
      ).data;
    };
    it('enforces owner edits/deletes, increments revision, preserves creation ordering and rejects stale/empty edits', async () => {
      const post = await create();
      await call('patch', `/posts/${post.id}`, B)
        .send({ revision: 1, content: 'forged' })
        .expect(404);
      await call('delete', `/posts/${post.id}`, B).expect(404);
      const edited = await call('patch', `/posts/${post.id}`)
        .send({ revision: 1, content: 'Edited' })
        .expect(200);
      expect(edited.body).toMatchObject({
        success: true,
        data: {
          id: post.id,
          revision: 2,
          content: 'Edited',
          createdAt: post.createdAt,
          permissions: { canEdit: true, canDelete: true },
        },
      });
      await call('patch', `/posts/${post.id}`)
        .send({ revision: 1, content: 'stale' })
        .expect(409);
      await call('patch', `/posts/${post.id}`)
        .send({ revision: 2, content: '   ' })
        .expect(400);
      expect(
        (await call('get', `/posts/${post.id}`).expect(200)).body,
      ).toMatchObject({ data: { content: 'Edited', revision: 2 } });
    });
    it('checks three audiences in detail, profile lists, and batch after privacy change/unfriend', async () => {
      await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${B}),(${B},${A})`;
      const pub = await create();
      const friends = await create('friends');
      const own = await create('only_me');
      await call('get', `/posts/${pub.id}`, C).expect(200);
      await call('get', `/posts/${friends.id}`, B).expect(200);
      await call('get', `/posts/${friends.id}`, C).expect(404);
      await call('get', `/posts/${own.id}`, B).expect(404);
      await call('patch', `/posts/${pub.id}`)
        .send({ revision: 1, privacy: 'only_me' })
        .expect(200);
      await call('get', `/posts/${pub.id}`, C).expect(404);
      await instance.module.get(FriendsService).removeFriend(A, B);
      await call('get', `/posts/${friends.id}`, B).expect(404);
      const page = await call('get', `/posts?authorId=${A}`, B).expect(200);
      expect(page.body).toMatchObject({ data: { items: [] } });
    });
    it('soft-deletes idempotently and blocks detail/comments/reactions without count changes', async () => {
      const post = await create();
      await call('delete', `/posts/${post.id}`).expect(200);
      await call('delete', `/posts/${post.id}`).expect(200);
      await call('get', `/posts/${post.id}`).expect(404);
      await call('post', `/posts/${post.id}/comments`, B)
        .send({ requestId: randomUUID(), content: 'late' })
        .expect(404);
      await call('put', `/posts/${post.id}/reaction`, B)
        .send({ type: 'love' })
        .expect(404);
      const [row] =
        await db.client`SELECT comment_count,reaction_count,revision FROM posts WHERE id=${post.id}`;
      expect(row).toMatchObject({
        comment_count: 0,
        reaction_count: 0,
        revision: 2,
      });
    });
    it('rejects restricted use of genuinely public legacy media', async () => {
      const post = await create();
      await db.client`INSERT INTO post_media(post_id,type,url,storage_key) VALUES (${post.id},'image','https://res.cloudinary.com/public/image/upload/legacy.png','legacy')`;
      await call('patch', `/posts/${post.id}`)
        .send({ revision: 1, privacy: 'friends' })
        .expect(409);
      expect(
        (await call('get', `/posts/${post.id}`).expect(200)).body,
      ).toMatchObject({ data: { privacy: 'public', revision: 1 } });
    });
    it('serializes concurrent stale edits and edit-vs-delete without resurrection', async () => {
      const post = await create();
      const results = await db.race(
        'SELECT id FROM users ORDER BY id FOR NO KEY UPDATE',
        [
          () =>
            call('patch', `/posts/${post.id}`)
              .send({ revision: 1, content: 'one' })
              .then((r) => r.status),
          () =>
            call('patch', `/posts/${post.id}`)
              .send({ revision: 1, content: 'two' })
              .then((r) => r.status),
        ],
      );
      expect(
        results.map((r) => (r.status === 'fulfilled' ? r.value : 0)).sort(),
      ).toEqual([200, 409]);
      const competing = await db.race(
        'SELECT id FROM users ORDER BY id FOR NO KEY UPDATE',
        [
          () =>
            call('patch', `/posts/${post.id}`)
              .send({ revision: 2, content: 'final' })
              .then((r) => r.status),
          () => call('delete', `/posts/${post.id}`).then((r) => r.status),
        ],
      );
      expect(competing[1]).toMatchObject({ status: 'fulfilled', value: 200 });
      await call('get', `/posts/${post.id}`).expect(404);
    });
    it.each(['comment', 'reaction'] as const)(
      'serializes unfriend-vs-%s at current friendship authorization',
      async (kind) => {
        await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${B}),(${B},${A})`;
        const post = await create('friends');
        const result = await db.race(
          'SELECT id FROM users ORDER BY id FOR NO KEY UPDATE',
          [
            () => instance.module.get(FriendsService).removeFriend(A, B),
            () =>
              kind === 'comment'
                ? instance.module.get(CommentsService).create(B, post.id, {
                    requestId: randomUUID(),
                    content: 'racing',
                  })
                : instance.module.get(ReactionsService).set(B, post.id, 'love'),
          ],
        );
        expect(result[0].status).toBe('fulfilled');
        const [row] =
          await db.client`SELECT comment_count,reaction_count FROM posts WHERE id=${post.id}`;
        expect(
          row[kind === 'comment' ? 'comment_count' : 'reaction_count'],
        ).toBe(result[1].status === 'fulfilled' ? 1 : 0);
        await call('post', `/posts/${post.id}/comments`, B)
          .send({ requestId: randomUUID(), content: 'after' })
          .expect(404);
      },
    );
    it.each(['comment', 'reaction'] as const)(
      'CROSS-03 serializes post deletion against %s and keeps stored counts equal to source rows',
      async (kind) => {
        const post = await create();
        const result = await db.race(
          'SELECT id FROM users ORDER BY id FOR NO KEY UPDATE',
          [
            () =>
              call('delete', `/posts/${post.id}`).then(
                (response) => response.status,
              ),
            () =>
              kind === 'comment'
                ? instance.module.get(CommentsService).create(B, post.id, {
                    requestId: randomUUID(),
                    content: 'racing delete',
                  })
                : instance.module.get(ReactionsService).set(B, post.id, 'love'),
          ],
        );
        expect(result[0]).toMatchObject({ status: 'fulfilled', value: 200 });
        const [row] =
          await db.client`SELECT deleted_at,comment_count,reaction_count,(SELECT count(*)::int FROM comments WHERE post_id=${post.id} AND deleted_at IS NULL) AS actual_comments,(SELECT count(*)::int FROM post_reactions WHERE post_id=${post.id}) AS actual_reactions FROM posts WHERE id=${post.id}`;
        expect(row.deleted_at).not.toBeNull();
        expect(row.comment_count).toBe(row.actual_comments);
        expect(row.reaction_count).toBe(row.actual_reactions);
        await call('post', `/posts/${post.id}/comments`, B)
          .send({ requestId: randomUUID(), content: 'after delete' })
          .expect(404);
        await call('put', `/posts/${post.id}/reaction`, B).expect(404);
      },
    );
  },
);
