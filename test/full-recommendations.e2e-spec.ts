import request from 'supertest';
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
import { RecommendationRanker } from '../src/modules/feed/recommendation-ranker';
import { PostsService } from '../src/modules/posts/posts.service';
import { FriendsService } from '../src/modules/friends/friends.service';
type Page = {
  items: { id: string }[];
  nextCursor: string | null;
  hasMore: boolean;
  sessionId: string;
  mode: string;
  expiresAt: string;
};
(FULL_PG_ENABLED ? describe : describe.skip)(
  'G8 ranked sessions with real HTTP/auth/PostgreSQL',
  () => {
    let db: FullDatabase,
      instance: Awaited<ReturnType<typeof createFullApp>>,
      tokens: Record<string, string>;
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
      jest.restoreAllMocks();
      await db.client`TRUNCATE posts,friendships,feed_rank_sessions CASCADE`;
      await db.client`UPDATE users SET deleted_at=null`;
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
    async function post(actor = B, privacy = 'public') {
      const r = await call('post', '/posts', actor)
        .send({ content: `rank fixture ${actor} ${++fixtureId}`, privacy })
        .expect(201);
      return (r.body as { data: { id: string } }).data.id;
    }
    async function page(cursor?: string, actor = A, limit = 1) {
      const r = await call(
        'get',
        `/feed/recommended?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        actor,
      ).expect(200);
      return (r.body as { data: Page }).data;
    }
    it('removes ex-friends from the friends tab even for public posts', async () => {
      const id = await post(B);
      await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${B}),(${B},${A})`;
      const lookup = async (friendsOnly?: boolean) => {
        const response = await call('post', '/posts/lookup')
          .send({ ids: [id], friendsOnly })
          .expect(200);
        return (response.body as { data: unknown[] }).data;
      };
      expect(await lookup(true)).toHaveLength(1);
      await call('delete', `/friends/${B}`).expect(200);
      expect(await lookup(true)).toHaveLength(0);
      expect(await lookup()).toHaveLength(1);
    });
    it('probes only visible new recommendations without creating sessions', async () => {
      const first = await page();
      const path = `/feed/recommended/${first.sessionId}/updates`;
      await request(instance.app.getHttpServer()).get(path).expect(401);
      await call('get', path, B).expect(409);
      await post(A);
      await post(B, 'only_me');
      const hidden = await post(C);
      await call('put', `/feed/hidden/${hidden}`).expect(200);
      const probe = async () => {
        const response = await call('get', path).expect(200);
        return (response.body as { data: { hasNewPosts: boolean } }).data;
      };
      expect(await probe()).toEqual({ hasNewPosts: false });
      await post(B);
      expect(await probe()).toEqual({ hasNewPosts: true });
      expect(await db.client`SELECT id FROM feed_rank_sessions`).toHaveLength(
        1,
      );
    });
    it('cold start uses public content, stable persisted session pages survive scores/new posts and refresh makes new session', async () => {
      const ids = [await post(B), await post(C), await post(B)];
      await post(C, 'only_me');
      const first = await page();
      expect(first.mode).toBe('ranked');
      expect(first.expiresAt).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
      );
      expect(first.items).toHaveLength(1);
      expect(first.hasMore).toBe(true);
      const session = first.nextCursor!.split(':')[0];
      const expected = await db.client<
        { post_id: string }[]
      >`SELECT post_id FROM feed_rank_items WHERE session_id=${session} ORDER BY position`;
      expect(expected.map((r) => r.post_id).sort()).toEqual([...ids].sort());
      const later = await post(C);
      await db.client`UPDATE posts SET reaction_count=1000`;
      const all = [...first.items];
      let cursor = first.nextCursor;
      while (cursor) {
        const next = await page(cursor);
        all.push(...next.items);
        cursor = next.nextCursor;
      }
      expect(all.map((p) => p.id)).toEqual(expected.map((r) => r.post_id));
      expect(new Set(all.map((p) => p.id)).size).toBe(3);
      expect(all.some((p) => p.id === later)).toBe(false);
      const refreshed = await page();
      expect(refreshed.nextCursor!.split(':')[0]).not.toBe(session);
      expect(await db.client`SELECT id FROM feed_rank_sessions`).toHaveLength(
        2,
      );
    });
    it('binds cursor to viewer, rejects invalid/expired sessions and leaves friends chronological feed separate', async () => {
      await post();
      await post(C);
      const first = await page();
      const cursor = first.nextCursor!;
      await call(
        'get',
        `/feed/recommended?cursor=${encodeURIComponent(cursor)}`,
        B,
      ).expect(409);
      await call('get', '/feed/recommended?cursor=bad').expect(400);
      await db.client`UPDATE feed_rank_sessions SET expires_at=clock_timestamp()-interval '1 second'`;
      await call(
        'get',
        `/feed/recommended?cursor=${encodeURIComponent(cursor)}`,
      ).expect(409);
      expect((await call('get', '/feed').expect(200)).body).toMatchObject({
        data: { items: [] },
      });
    });
    it('rechecks privacy/delete/unfriend/hides between pages and filters ranking-time revocation before first hydration', async () => {
      await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${B}),(${B},${A})`;
      const public1 = await post(C),
        friends = await post(B, 'friends'),
        public2 = await post(C),
        deleted = await post(B);
      const ranker = instance.module.get(RecommendationRanker);
      jest
        .spyOn(ranker, 'rank')
        .mockResolvedValueOnce([public1, friends, public2, deleted]);
      const first = await page();
      expect(first.items.map((p) => p.id)).toEqual([public1]);
      await instance.module.get(FriendsService).removeFriend(A, B);
      await call('delete', `/posts/${deleted}`, B).expect(200);
      const next = await page(first.nextCursor!);
      expect(next.items.map((p) => p.id)).toEqual([public2]);
      expect(next.hasMore).toBe(false);
      jest.spyOn(ranker, 'rank').mockImplementationOnce(async (candidates) => {
        await call('patch', `/posts/${public2}`, C)
          .send({ revision: 1, privacy: 'only_me' })
          .expect(200);
        return candidates.map((p) => p.id);
      });
      const fresh = await page(undefined, A, 50);
      expect(fresh.items.map((p) => p.id)).not.toContain(public2);
    });
    it('private hide is idempotent, suppresses current/future sessions; undo works after privacy loss', async () => {
      const a = await post(),
        b = await post(C),
        c = await post();
      const ranker = instance.module.get(RecommendationRanker);
      jest.spyOn(ranker, 'rank').mockResolvedValueOnce([a, b, c]);
      const first = await page();
      await call('put', `/feed/hidden/${b}`).expect(200);
      await call('put', `/feed/hidden/${b}`).expect(200);
      const next = await page(first.nextCursor!);
      expect(next.items.map((p) => p.id)).toEqual([c]);
      expect(
        (await page(undefined, A, 50)).items.map((p) => p.id),
      ).not.toContain(b);
      expect((await page(undefined, B, 50)).items.map((p) => p.id)).toContain(
        b,
      );
      await call('patch', `/posts/${b}`, C)
        .send({ revision: 1, privacy: 'only_me' })
        .expect(200);
      await call('delete', `/feed/hidden/${b}`).expect(200);
      const rows =
        await db.client`SELECT * FROM feed_hidden_posts WHERE user_id=${A}`;
      expect(rows).toHaveLength(0);
      await call('put', `/feed/hidden/${b}`).expect(404);
    });
    it('first ranking failure falls back explicitly; later hydration failure is HTTP error and cannot masquerade as empty/end', async () => {
      await post();
      await post(C);
      const ranker = instance.module.get(RecommendationRanker);
      jest.spyOn(ranker, 'rank').mockRejectedValueOnce(Error('ranking down'));
      const first = await page();
      expect(first.mode).toBe('fallback');
      expect(first.items).toHaveLength(1);
      jest
        .spyOn(instance.module.get(PostsService), 'listVisibleByIds')
        .mockRejectedValueOnce(Error('DB unavailable'));
      await call(
        'get',
        `/feed/recommended?cursor=${encodeURIComponent(first.nextCursor!)}`,
      ).expect(500);
      const retry = await page(first.nextCursor!);
      expect(retry.mode).toBe('fallback');
      expect(retry.items).toHaveLength(1);
    });
    it('invalid rank output falls back without injecting outsiders or duplicating positions', async () => {
      const id = await post();
      await post(C);
      jest
        .spyOn(instance.module.get(RecommendationRanker), 'rank')
        .mockResolvedValueOnce([id, id]);
      const result = await page(undefined, A, 50);
      expect(result.mode).toBe('fallback');
      expect(result.items).toHaveLength(2);
      expect(new Set(result.items.map((p) => p.id)).size).toBe(2);
    });
  },
);
