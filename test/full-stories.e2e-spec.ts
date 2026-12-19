import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createFullDatabase,
  FULL_PG_ENABLED,
  type FullDatabase,
} from './support/full-postgres';
import { createFullApp } from './support/full-app';
import { createFixtureCloud } from './support/fixture-cloud';
import {
  ACTOR_A as A,
  ACTOR_B as B,
  ACTOR_C as C,
  createActors,
} from './support/full-actors';
import { FriendsService } from '../src/modules/friends/friends.service';
import { ManagedMediaService } from '../src/modules/media/managed-media.service';
import { StoriesService } from '../src/modules/stories/stories.service';
const IMAGE = readFileSync(resolve(__dirname, 'fixtures/managed.png'));
type Story = {
  id: string;
  mediaUrl: string;
  expiresAt: string;
  createdAt: string;
};
(FULL_PG_ENABLED ? describe : describe.skip)(
  'G7 protected stories on actual auth/decode/PG',
  () => {
    let db: FullDatabase,
      instance: Awaited<ReturnType<typeof createFullApp>>,
      cloud: ReturnType<typeof createFixtureCloud>,
      tokens: Record<string, string>;
    beforeAll(async () => {
      db = await createFullDatabase();
      cloud = createFixtureCloud();
      instance = await createFullApp(db, { cloud: cloud.provider });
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
      await db.client`TRUNCATE stories,media_assets,friendships CASCADE`;
      cloud.objects.clear();
      cloud.calls.length = 0;
      await db.client`UPDATE users SET deleted_at=null`;
      await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${B}),(${B},${A})`;
    });
    const call = (method: 'get' | 'post' | 'delete', path: string, actor = A) =>
      request(instance.app.getHttpServer())
        [method](path)
        .set('Authorization', `Bearer ${tokens[actor]}`);
    async function upload(purpose = 'story', actor = A) {
      const id = randomUUID();
      await call('post', '/media/assets', actor)
        .field('purpose', purpose)
        .field('requestId', id)
        .attach('file', IMAGE, 'story.png')
        .expect(201);
      return id;
    }
    async function story(
      assetId?: string,
      audience = 'friends',
      requestId = randomUUID(),
    ) {
      const id = assetId ?? (await upload());
      const r = await call('post', '/stories')
        .send({ requestId, assetId: id, audience, caption: 'QA story caption' })
        .expect(201);
      return (r.body as { data: Story }).data;
    }
    it('rejects invalid files before upload and prevents attaching cancelled images', async () => {
      for (const bytes of [
        Buffer.from('not an image'),
        IMAGE.subarray(0, 12),
      ]) {
        await call('post', '/media/assets')
          .field('purpose', 'story')
          .field('requestId', randomUUID())
          .attach('file', bytes, 'story.png')
          .expect(415);
      }
      expect(cloud.calls).toHaveLength(0);
      const id = await upload();
      await call('delete', `/media/assets/${id}`, B).expect(404);
      await call('delete', `/media/assets/${id}`).expect(200);
      await call('post', '/stories')
        .send({ requestId: randomUUID(), assetId: id, audience: 'friends' })
        .expect(409);
      expect(await db.client`SELECT id FROM stories`).toHaveLength(0);
    });
    it('creates one owned image with 24h expiry, idempotent retry and no provider URL leak', async () => {
      const asset = await upload(),
        id = randomUUID(),
        created = await story(asset, 'friends', id),
        retry = await story(asset, 'friends', id);
      expect(retry).toEqual(created);
      expect(created.createdAt).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
      );
      expect(created.expiresAt).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
      );
      expect(
        Date.parse(created.expiresAt) - Date.parse(created.createdAt),
      ).toBe(86400000);
      expect(created.mediaUrl).toBe(`/media/assets/${asset}/content`);
      expect(JSON.stringify(created)).not.toContain('fixture.invalid');
      expect(await db.client`SELECT id FROM stories`).toHaveLength(1);
      await call('post', '/stories')
        .send({
          requestId: id,
          assetId: asset,
          audience: 'only_me',
          caption: 'changed',
        })
        .expect(409);
      const foreign = await upload('story', B);
      await call('post', '/stories')
        .send({
          requestId: randomUUID(),
          assetId: foreign,
          audience: 'friends',
        })
        .expect(404);
      const postAsset = await upload('post');
      await call('post', '/stories')
        .send({
          requestId: randomUUID(),
          assetId: postAsset,
          audience: 'friends',
        })
        .expect(404);
    });
    it('lists only active accessible stories; only_me and strangers cannot read media or detail', async () => {
      const friends = await story(),
        privateStory = await story(undefined, 'only_me');
      const list = await call('get', '/stories', B).expect(200);
      expect(list.body).toMatchObject({
        data: { items: [{ id: friends.id }], hasMore: false },
      });
      expect((await call('get', '/stories', C).expect(200)).body).toMatchObject(
        { data: { items: [] } },
      );
      await call('get', `/stories/${privateStory.id}`, B).expect(404);
      await call('get', privateStory.mediaUrl, B).expect(404);
      await call('get', `${privateStory.mediaUrl}?preview=1`, B).expect(404);
      expect((await call('get', friends.mediaUrl, B).expect(200)).body).toEqual(
        IMAGE,
      );
      await request(instance.app.getHttpServer())
        .get(`/stories/${friends.id}`)
        .expect(401);
    });
    it('paginates by creation time and rejects inaccessible anchors', async () => {
      const first = await story();
      const hidden = await story(undefined, 'only_me');
      const latest = await story();
      const page = await call('get', '/stories?limit=1', B).expect(200);
      expect(page.body).toMatchObject({
        data: { items: [{ id: latest.id }], nextCursor: latest.id },
      });
      const next = await call(
        'get',
        `/stories?limit=1&cursor=${latest.id}`,
        B,
      ).expect(200);
      expect(next.body).toMatchObject({
        data: { items: [{ id: first.id }], nextCursor: null },
      });
      await call('get', `/stories?cursor=${hidden.id}`, B).expect(400);
      await call('get', '/stories?limit=51', B).expect(400);
    });
    it('withholds the bytes if friendship ends while a preview is downloading', async () => {
      const created = await story();
      const read = jest
        .spyOn(cloud.provider, 'readManaged')
        .mockImplementationOnce(async () => {
          await db.client`DELETE FROM friendships WHERE user_id=${B} and friend_id=${A}`;
          return IMAGE;
        });
      try {
        await call('get', `${created.mediaUrl}?preview=1`, B).expect(404);
        expect(read).toHaveBeenCalledTimes(1);
      } finally {
        read.mockRestore();
      }
    });
    it('GET alone never records views; displayed true is required, unique concurrent viewer counted once and owner excluded', async () => {
      const created = await story();
      await call('get', `/stories/${created.id}`, B).expect(200);
      await call('get', created.mediaUrl, B).expect(200);
      expect(await db.client`SELECT * FROM story_views`).toHaveLength(0);
      for (const body of [
        {},
        { displayed: false },
        { displayed: true, viewerId: C },
      ])
        await call('post', `/stories/${created.id}/views`, B)
          .send(body)
          .expect(400);
      const service = instance.module.get(StoriesService);
      const results = await db.race(
        `SELECT id FROM stories WHERE id='${created.id}' FOR UPDATE`,
        [
          () => service.view(B, created.id, { displayed: true }),
          () => service.view(B, created.id, { displayed: true }),
        ],
      );
      expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
      await call('post', `/stories/${created.id}/views`)
        .send({ displayed: true })
        .expect(201);
      const [row] =
        await db.client`SELECT view_count FROM stories WHERE id=${created.id}`;
      expect(row.view_count).toBe(1);
      expect(await db.client`SELECT * FROM story_views`).toHaveLength(1);
      expect(
        (await call('get', `/stories/${created.id}`, B).expect(200)).body,
      ).toMatchObject({ data: { viewed: true } });
    });
    it('owner viewers paginate unique people with total and reject non-owner access', async () => {
      await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${C}),(${C},${A})`;
      const created = await story();
      for (const actor of [B, C])
        await call('post', `/stories/${created.id}/views`, actor)
          .send({ displayed: true })
          .expect(201);
      const first = await call(
        'get',
        `/stories/${created.id}/views?limit=1`,
      ).expect(200);
      expect(first.body).toMatchObject({ data: { total: 2, hasMore: true } });
      const data = (
        first.body as { data: { items: { id: string }[]; nextCursor: string } }
      ).data;
      const next = await call(
        'get',
        `/stories/${created.id}/views?limit=1&cursor=${data.nextCursor}`,
      ).expect(200);
      expect(next.body).toMatchObject({ data: { total: 2, hasMore: false } });
      expect(
        (next.body as { data: { items: { id: string }[] } }).data.items[0].id,
      ).not.toBe(data.items[0].id);
      await call('get', `/stories/${created.id}/views`, B).expect(404);
    });
    it('server expiry blocks list/detail/media/view/viewers without cleanup, then expired asset queues and deletes', async () => {
      const created = await story();
      await db.client`UPDATE stories SET created_at=clock_timestamp()-interval '25 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE id=${created.id}`;
      expect((await call('get', '/stories', B).expect(200)).body).toMatchObject(
        { data: { items: [] } },
      );
      for (const actor of [A, B]) {
        await call('get', `/stories/${created.id}`, actor).expect(404);
        await call('get', created.mediaUrl, actor).expect(404);
        await call('post', `/stories/${created.id}/views`, actor)
          .send({ displayed: true })
          .expect(404);
      }
      await call('get', `/stories/${created.id}/views`).expect(404);
      const media = instance.module.get(ManagedMediaService);
      await media.cleanup(10);
      const [asset] = await db.client`SELECT state,parent_id FROM media_assets`;
      expect(asset).toMatchObject({ state: 'queued', parent_id: null });
      await db.client`UPDATE media_assets SET available_until=clock_timestamp()-interval '1 second'`;
      await media.cleanup(10);
      expect(cloud.objects.size).toBe(0);
      expect(await db.client`SELECT * FROM story_views`).toHaveLength(0);
    });
    it('serializes a concurrent delete and view, then stops serving the photo', async () => {
      const created = await story();
      const service = instance.module.get(StoriesService);
      const [deleted, viewed] = await db.race<unknown>(
        `SELECT id FROM stories WHERE id='${created.id}' FOR UPDATE`,
        [
          () => service.remove(A, created.id),
          () => service.view(B, created.id, { displayed: true }),
        ],
      );
      expect(deleted.status).toBe('fulfilled');
      if (viewed.status === 'rejected')
        expect(viewed.reason).toMatchObject({ status: 404 });
      await call('get', created.mediaUrl, B).expect(404);
      await call('post', `/stories/${created.id}/views`, B)
        .send({ displayed: true })
        .expect(404);
      const [row] =
        await db.client`SELECT view_count FROM stories WHERE id=${created.id}`;
      expect(row.view_count).toBe(viewed.status === 'fulfilled' ? 1 : 0);
    });
    it('unfriend invalidates detail/media/new view while preserving owner view records and delete is owner-only/idempotent', async () => {
      const created = await story();
      await call('post', `/stories/${created.id}/views`, B)
        .send({ displayed: true })
        .expect(201);
      await instance.module.get(FriendsService).removeFriend(A, B);
      await call('get', `/stories/${created.id}`, B).expect(404);
      await call('get', created.mediaUrl, B).expect(404);
      await call('post', `/stories/${created.id}/views`, B)
        .send({ displayed: true })
        .expect(404);
      expect(
        (await call('get', `/stories/${created.id}/views`).expect(200)).body,
      ).toMatchObject({ data: { total: 1 } });
      await call('delete', `/stories/${created.id}`, B).expect(404);
      await call('delete', `/stories/${created.id}`).expect(200);
      await call('delete', `/stories/${created.id}`).expect(200);
      await call('get', created.mediaUrl).expect(404);
    });
  },
);
