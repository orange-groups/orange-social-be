import request from 'supertest';
import { HttpException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createFullDatabase,
  FULL_PG_ENABLED,
  type FullDatabase,
} from './support/full-postgres';
import { createFullApp, LOCAL_CONFIG } from './support/full-app';
import { createFixtureCloud } from './support/fixture-cloud';
import {
  ACTOR_A as A,
  ACTOR_B as B,
  ACTOR_C as C,
  createActors,
} from './support/full-actors';
import { ManagedMediaService } from '../src/modules/media/managed-media.service';
import { FriendsService } from '../src/modules/friends/friends.service';
const IMAGE = readFileSync(resolve(__dirname, 'fixtures/managed.png'));
(FULL_PG_ENABLED ? describe : describe.skip)(
  'G5 protected media with actual decode/auth/PostgreSQL and fixture provider',
  () => {
    let db: FullDatabase;
    let instance: Awaited<ReturnType<typeof createFullApp>>;
    let cloud: ReturnType<typeof createFixtureCloud>;
    let tokens: Record<string, string>;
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
      jest.restoreAllMocks();
      delete LOCAL_CONFIG.MEDIA_UPLOADS_PER_MINUTE;
      await db.client`TRUNCATE posts,friendships,notifications,media_assets,user_blocks CASCADE`;
      cloud.objects.clear();
      cloud.calls.length = 0;
      await db.client`UPDATE users SET deleted_at=null,token_version=0`;
    });
    const call = (
      method: 'get' | 'post' | 'patch' | 'delete',
      path: string,
      actor = A,
    ) =>
      request(instance.app.getHttpServer())
        [method](path)
        .set('Authorization', `Bearer ${tokens[actor]}`);
    async function upload(actor = A, id = randomUUID(), bytes = IMAGE) {
      const response = await call('post', '/media/assets', actor)
        .field('purpose', 'post')
        .field('requestId', id)
        .attach('file', bytes, 'image.png')
        .expect(201);
      expect(response.body).toMatchObject({
        data: { id, type: 'image', bytes: bytes.length },
      });
      expect(JSON.stringify(response.body)).not.toContain('fixture.invalid');
      return id;
    }
    async function post(
      assetIds: string[],
      privacy = 'only_me',
      requestId = randomUUID(),
    ) {
      const response = await call('post', '/posts')
        .send({ content: 'protected fixture', privacy, assetIds, requestId })
        .expect(201);
      return (
        response.body as {
          data: {
            id: string;
            revision: number;
            media: { id: string; url: string }[];
          };
        }
      ).data;
    }
    it('serves guest media only while attached to a public post, including during provider I/O', async () => {
      const guest = request(instance.app.getHttpServer());
      const id = await upload();
      const url = `/media/public/assets/${id}/content`;
      await guest.get(url).expect(404);
      const created = await post([id], 'friends');
      await guest.get(url).expect(404);
      await call('patch', `/posts/${created.id}`)
        .send({ revision: 1, privacy: 'public' })
        .expect(200);
      const detail = await guest.get(`/public/posts/${created.id}`).expect(200);
      expect(detail.body).toMatchObject({ data: { media: [{ id, url }] } });
      const image = await guest.get(url).expect(200);
      expect(image.body).toEqual(IMAGE);
      expect(image.headers['cache-control']).toContain('no-store');
      const original = cloud.provider.readManaged;
      jest
        .spyOn(cloud.provider, 'readManaged')
        .mockImplementationOnce(async (...args) => {
          const bytes = await original(...args);
          await call('patch', `/posts/${created.id}`)
            .send({ revision: 2, privacy: 'only_me' })
            .expect(200);
          return bytes;
        });
      await guest.get(url).expect(404);
      await guest.get(url).expect(404);
      await guest.get(`/public/posts/${created.id}`).expect(404);
    });
    it('revokes authenticated media access when the owner blocks during delivery', async () => {
      const id = await upload();
      await post([id], 'public');
      const path = `/media/assets/${id}/content`;
      const original = cloud.provider.readManaged;
      jest
        .spyOn(cloud.provider, 'readManaged')
        .mockImplementationOnce(async (...args) => {
          const bytes = await original(...args);
          await request(instance.app.getHttpServer())
            .put(`/blocks/${B}`)
            .set('Authorization', `Bearer ${tokens[A]}`)
            .expect(200);
          return bytes;
        });
      await call('get', path, B).expect(404);
      await call('get', path, B).expect(404);
      await call('get', path, C).expect(200);
    });
    it('serves original image bytes over authenticated HTTP without success/JSON wrapping or public URL', async () => {
      const id = await upload();
      const created = await post([id]);
      expect(created.media).toMatchObject([
        { id, url: `/media/assets/${id}/content` },
      ]);
      const response = await call('get', created.media[0].url)
        .expect(200)
        .expect('Content-Type', /image\/png/);
      expect(Buffer.isBuffer(response.body)).toBe(true);
      expect(response.body).toEqual(IMAGE);
      expect(response.headers['content-length']).toBe(String(IMAGE.length));
      expect(response.headers['cache-control']).toContain('no-store');
      expect(response.headers.vary).toContain('Authorization');
      await request(instance.app.getHttpServer())
        .get(created.media[0].url)
        .expect(401);
      await call('get', created.media[0].url, B).expect(404);
      await call('delete', `/media/assets/${id}`).expect(409);
    });
    it('revalidates friend permissions, privacy and token revocation on every media read', async () => {
      await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${B}),(${B},${A})`;
      const id = await upload();
      const created = await post([id], 'friends');
      const url = created.media[0].url;
      await call('get', url, B).expect(200);
      await instance.module.get(FriendsService).removeFriend(A, B);
      await call('get', url, B).expect(404);
      await call('patch', `/posts/${created.id}`)
        .send({ revision: 1, privacy: 'public' })
        .expect(200);
      await call('get', url, C).expect(200);
      await call('patch', `/posts/${created.id}`)
        .send({ revision: 2, privacy: 'only_me' })
        .expect(200);
      await call('get', url, C).expect(404);
      await db.client`UPDATE users SET token_version=1 WHERE id=${A}`;
      await call('get', url).expect(401);
    });
    it('denies bytes if privacy is revoked while provider I/O is in flight', async () => {
      const id = await upload();
      const created = await post([id], 'public');
      const original = cloud.provider.readManaged;
      jest
        .spyOn(cloud.provider, 'readManaged')
        .mockImplementation(async (...args) => {
          const bytes = await original(...args);
          await call('patch', `/posts/${created.id}`)
            .send({ revision: 1, privacy: 'only_me' })
            .expect(200);
          return bytes;
        });
      await call('get', created.media[0].url, B).expect(404);
    });
    it('decodes actual bytes and rejects forged/truncated media before reserving or calling provider', async () => {
      for (const bytes of [Buffer.from('plain text'), IMAGE.subarray(0, 30)]) {
        await call('post', '/media/assets')
          .field('purpose', 'post')
          .field('requestId', randomUUID())
          .attach('file', bytes, {
            filename: 'fake.png',
            contentType: 'image/png',
          })
          .expect(415);
      }
      expect(cloud.calls).toHaveLength(0);
      const rows = await db.client`SELECT id FROM media_assets`;
      expect(rows).toHaveLength(0);
    });
    it('deduplicates upload/create retries, rejects changed upload payload and foreign ownership', async () => {
      const id = await upload();
      await upload(A, id);
      expect(cloud.calls.filter((c) => c.operation === 'upload')).toHaveLength(
        1,
      );
      await call('post', '/media/assets', B)
        .field('purpose', 'post')
        .field('requestId', id)
        .attach('file', IMAGE, 'image.png')
        .expect(409);
      const req = randomUUID();
      const created = await post([id], 'only_me', req);
      const retry = await post([id], 'only_me', req);
      expect(retry.id).toBe(created.id);
      await call('post', '/posts', B)
        .send({ content: 'stolen', assetIds: [id] })
        .expect(404);
      const posts = await db.client`SELECT id FROM posts`;
      expect(posts).toHaveLength(1);
    });
    it('keeps exact arbitrary media order, denies removed bytes and rolls back all claims on invalid final selection', async () => {
      const first = await upload(),
        second = await upload(),
        third = await upload();
      const created = await post([first, second]);
      const updated = await call('patch', `/posts/${created.id}`)
        .send({
          revision: 1,
          mediaIds: [first, second],
          assetIds: [third],
          mediaOrder: [third, first, second],
        })
        .expect(200);
      expect(
        (updated.body as { data: { media: { id: string }[] } }).data.media.map(
          (m) => m.id,
        ),
      ).toEqual([third, first, second]);
      const fourth = await upload();
      await call('patch', `/posts/${created.id}`)
        .send({
          revision: 2,
          content: 'must rollback',
          mediaIds: [first],
          assetIds: [fourth],
          mediaOrder: [first],
        })
        .expect(400);
      const [row] =
        await db.client`SELECT state,parent_id FROM media_assets WHERE id=${fourth}`;
      expect(row).toMatchObject({ state: 'uploaded', parent_id: null });
      const [stored] =
        await db.client`SELECT revision,content FROM posts WHERE id=${created.id}`;
      expect(stored).toMatchObject({
        revision: 2,
        content: 'protected fixture',
      });
      await call('patch', `/posts/${created.id}`)
        .send({
          revision: 2,
          mediaIds: [first],
          assetIds: [],
          mediaOrder: [first],
        })
        .expect(200);
      await call('get', `/media/assets/${second}/content`).expect(404);
    });
    it('reserves quota before provider and returns cancelled assets to bounded cleanup', async () => {
      LOCAL_CONFIG.MEDIA_UPLOADS_PER_MINUTE = '1';
      const id = await upload();
      await call('post', '/media/assets')
        .field('purpose', 'post')
        .field('requestId', randomUUID())
        .attach('file', IMAGE, 'image.png')
        .expect(429);
      expect(cloud.calls.filter((c) => c.operation === 'upload')).toHaveLength(
        1,
      );
      await call('delete', `/media/assets/${id}`).expect(200);
      await call('delete', `/media/assets/${id}`).expect(200);
      await db.client`UPDATE media_assets SET available_until=clock_timestamp()-interval '1 second' WHERE id=${id}`;
      await instance.module.get(ManagedMediaService).cleanup(1);
      const [row] =
        await db.client`SELECT state FROM media_assets WHERE id=${id}`;
      expect(row.state).toBe('deleted');
      expect(cloud.objects.size).toBe(0);
    });
    it('retains live attached assets during cleanup and recovers expired deletion leases idempotently', async () => {
      const attached = await upload();
      await post([attached]);
      const abandoned = await upload();
      await db.client`UPDATE media_assets SET available_until=clock_timestamp()-interval '1 hour'`;
      await db.client`UPDATE media_assets SET state='deleting',lease_until=clock_timestamp()-interval '1 second' WHERE id=${abandoned}`;
      await instance.module.get(ManagedMediaService).cleanup(10);
      const rows =
        await db.client`SELECT id,state FROM media_assets ORDER BY id`;
      expect(rows.find((r) => r.id === attached)?.state).toBe('attached');
      expect(rows.find((r) => r.id === abandoned)?.state).toBe('deleted');
      expect(cloud.calls.filter((c) => c.operation === 'destroy')).toHaveLength(
        1,
      );
      await instance.module.get(ManagedMediaService).cleanup(10);
      expect(cloud.calls.filter((c) => c.operation === 'destroy')).toHaveLength(
        1,
      );
    });
    it('failed DB update preserves old attachments/content and leaves uploaded asset available for cleanup', async () => {
      const old = await upload(),
        added = await upload();
      const created = await post([old]);
      await db.client.unsafe(
        "CREATE FUNCTION qa_fail_post_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'QA forced rollback'; END $$",
      );
      await db.client.unsafe(
        'CREATE TRIGGER qa_fail_post_update BEFORE UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION qa_fail_post_update()',
      );
      try {
        await call('patch', `/posts/${created.id}`)
          .send({
            revision: 1,
            content: 'failed',
            mediaIds: [],
            assetIds: [added],
          })
          .expect(500);
      } finally {
        await db.client.unsafe('DROP TRIGGER qa_fail_post_update ON posts');
        await db.client.unsafe('DROP FUNCTION qa_fail_post_update()');
      }
      const [stored] =
        await db.client`SELECT content,revision FROM posts WHERE id=${created.id}`;
      expect(stored).toMatchObject({
        content: 'protected fixture',
        revision: 1,
      });
      const media = await db.client<
        { id: string }[]
      >`SELECT id FROM post_media WHERE post_id=${created.id}`;
      expect(media.map((m) => m.id)).toEqual([old]);
      const [asset] =
        await db.client`SELECT state,parent_id FROM media_assets WHERE id=${added}`;
      expect(asset).toMatchObject({ state: 'uploaded', parent_id: null });
      await call('get', `/media/assets/${old}/content`).expect(200);
    });
    it('skips an asset held by attach, then preserves it after attach commits (actual held-row-lock CROSS-10)', async () => {
      const id = await upload();
      const created = await post([]);
      let release: () => void = () => undefined,
        ready: () => void = () => undefined;
      const locked = new Promise<void>((done) => {
          ready = done;
        }),
        unlock = new Promise<void>((done) => {
          release = done;
        });
      const blocker = db.client.begin(async (tx) => {
        await tx`SELECT id FROM media_assets WHERE id=${id} FOR UPDATE`;
        ready();
        await unlock;
      });
      await locked;
      const attaching = call('patch', `/posts/${created.id}`)
        .send({ revision: 1, assetIds: [id] })
        .then((response) => response);
      try {
        const deadline = Date.now() + 3000;
        for (;;) {
          const [row] =
            await db.client`SELECT count(*)::int AS total FROM pg_stat_activity WHERE application_name=${db.namespace} AND wait_event_type='Lock'`;
          if (row.total >= 1) break;
          if (Date.now() > deadline)
            throw Error('Attach did not wait on actual PG row lock');
          await new Promise((done) => setTimeout(done, 10));
        }
        const cleaned = await instance.module
          .get(ManagedMediaService)
          .cleanup(10);
        expect(cleaned.deleted).toBe(0);
        expect(
          cloud.calls.filter((c) => c.operation === 'destroy'),
        ).toHaveLength(0);
      } finally {
        release();
        await blocker;
      }
      expect((await attaching).status).toBe(200);
      await db.client`UPDATE media_assets SET available_until=clock_timestamp()-interval '1 second' WHERE id=${id}`;
      await instance.module.get(ManagedMediaService).cleanup(10);
      const [row] =
        await db.client`SELECT state FROM media_assets WHERE id=${id}`;
      expect(row.state).toBe('attached');
    });
    it('two simultaneous cleanup claimers delete once under real SKIP LOCKED leases', async () => {
      const id = await upload();
      await db.client`UPDATE media_assets SET available_until=clock_timestamp()-interval '1 second' WHERE id=${id}`;
      const result = await Promise.all([
        instance.module.get(ManagedMediaService).cleanup(1),
        instance.module.get(ManagedMediaService).cleanup(1),
      ]);
      expect(result.reduce((sum, r) => sum + r.deleted, 0)).toBe(1);
      expect(cloud.calls.filter((c) => c.operation === 'destroy')).toHaveLength(
        1,
      );
      const [row] =
        await db.client`SELECT state,attempts FROM media_assets WHERE id=${id}`;
      expect(row).toMatchObject({ state: 'deleted', attempts: 1 });
    });

    it('preserves reverse UUID create selection, multipart protected media and exact video bytes', async () => {
      const high = await upload(A, 'ffffffff-ffff-4fff-8fff-ffffffffffff'),
        low = await upload(A, '00000000-0000-4000-8000-000000000001');
      const created = await post([high, low]);
      expect(created.media.map((item) => item.id)).toEqual([high, low]);
      await call('post', '/posts')
        .send({ content: 'duplicate', assetIds: [low, low] })
        .expect(400);
      const video = readFileSync(resolve(__dirname, 'fixtures/managed.mp4'));
      const result = await call('post', '/posts')
        .field('privacy', 'only_me')
        .attach('files', video, 'clip.mp4')
        .attach('files', IMAGE, 'photo.png')
        .expect(201);
      const media = (
        result.body as {
          data: { media: { id: string; type: string; url: string }[] };
        }
      ).data.media;
      expect(media.map((item) => item.type)).toEqual(['video', 'image']);
      expect(
        (
          await call('get', media[0].url)
            .expect(200)
            .expect('Content-Type', /video\/mp4/)
        ).body,
      ).toEqual(video);
      const [row] =
        await db.client`SELECT m.storage_key,a.storage_key AS actual FROM post_media m JOIN media_assets a ON a.id=m.id WHERE m.id=${media[0].id}`;
      expect(row.storage_key).toBe(row.actual);
    });
    it('rejects unknown legacy byte budget when adding managed media, allows safe replacement', async () => {
      const created = await post([], 'public');
      const [legacy] = await db.client<
        { id: string }[]
      >`INSERT INTO post_media(post_id,type,url,storage_key) VALUES(${created.id},'image','https://res.cloudinary.com/public/image/upload/legacy.png','legacy-unmeasured') RETURNING id`;
      const added = await upload();
      await call('patch', `/posts/${created.id}`)
        .send({ revision: 1, mediaIds: [legacy.id], assetIds: [added] })
        .expect(409);
      const [asset] =
        await db.client`SELECT state,parent_id FROM media_assets WHERE id=${added}`;
      expect(asset).toMatchObject({ state: 'uploaded', parent_id: null });
      await call('patch', `/posts/${created.id}`)
        .send({
          revision: 1,
          mediaIds: [],
          assetIds: [added],
          privacy: 'only_me',
        })
        .expect(200);
      await call('get', `/media/assets/${added}/content`).expect(200);
    });

    it('no longer registers story routes or accepts story uploads', async () => {
      const path = `/stories/${randomUUID()}`;
      await call('get', '/stories').expect(404);
      await call('post', '/stories').send({}).expect(404);
      await call('get', path).expect(404);
      await call('delete', path).expect(404);
      await call('get', `${path}/views`).expect(404);
      await call('post', `${path}/views`).send({ displayed: true }).expect(404);
      await call('post', '/media/assets')
        .field('purpose', 'story')
        .field('requestId', randomUUID())
        .attach('file', IMAGE, 'image.png')
        .expect(400);
      expect(await db.client`SELECT id FROM media_assets`).toHaveLength(0);
      expect(cloud.calls).toHaveLength(0);
    });

    it.each(['post', 'avatar'] as const)(
      'real %s claim holds eligible expired row against cleanup until attachment commits',
      async (purpose) => {
        const media = instance.module.get(ManagedMediaService),
          id = randomUUID();
        await media.upload(A, id, purpose, IMAGE);
        const parent = purpose === 'post' ? await post([]) : null;
        await db.client`UPDATE media_assets SET available_until=clock_timestamp()+interval '800 milliseconds' WHERE id=${id}`;
        let ready: () => void = () => undefined,
          release: () => void = () => undefined,
          held = false;
        const claimed = new Promise<void>((done) => {
            ready = done;
          }),
          unlock = new Promise<void>((done) => {
            release = done;
          });
        const original = media.claim.bind(
          media,
        ) as ManagedMediaService['claim'];
        jest.spyOn(media, 'claim').mockImplementation(async (...args) => {
          const asset = await original(...args);
          if (args[2] === id && !held) {
            held = true;
            ready();
            await unlock;
          }
          return asset;
        });
        const attaching =
          purpose === 'avatar'
            ? media.replaceProfile(A, id, 'avatar').then(
                () => 200,
                (error) =>
                  error instanceof HttpException ? error.getStatus() : 500,
              )
            : call('patch', `/posts/${parent!.id}`)
                .send({ revision: 1, assetIds: [id] })
                .then((response) => response.status);
        try {
          await Promise.race([
            claimed,
            attaching.then((status) => {
              throw Error(`Attach completed before claim barrier: ${status}`);
            }),
          ]);
          const deadline = Date.now() + 3000;
          for (;;) {
            const [visible] =
              await db.client`SELECT count(*)::int AS total FROM media_assets WHERE id=${id} AND state='uploaded' AND available_until<clock_timestamp()`;
            if (visible.total === 1) break;
            if (Date.now() > deadline)
              throw Error(
                'Held claim did not expose expired uploaded version to cleanup',
              );
            await new Promise((done) => setTimeout(done, 10));
          }
          // The outside MVCC view is NOW cleanup-eligible; production claim still holds row lock.
          expect((await media.cleanup(10)).claimed).toBe(0);
          expect(
            cloud.calls.filter((call) => call.operation === 'destroy'),
          ).toHaveLength(0);
        } finally {
          release();
        }
        expect(await attaching).toBe(200);
        const [asset] = await db.client<
          { state: string; parent_id: string | null }[]
        >`SELECT state,parent_id FROM media_assets WHERE id=${id}`;
        expect(asset.state).toBe('attached');
        expect(asset.parent_id).not.toBeNull();
        expect((await media.cleanup(10)).deleted).toBe(0);
        expect(
          cloud.calls.filter((call) => call.operation === 'destroy'),
        ).toHaveLength(0);
        if (purpose === 'avatar') {
          const [profile] =
            await db.client`SELECT avatar_url FROM users WHERE id=${A}`;
          expect(profile.avatar_url).not.toBeNull();
        } else {
          expect(
            await db.client`SELECT id FROM post_media WHERE id=${id}`,
          ).toHaveLength(1);
          await call('get', `/media/assets/${id}/content`).expect(200);
        }
      },
    );
  },
);
