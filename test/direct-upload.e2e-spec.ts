import request from 'supertest';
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
  createActors,
} from './support/full-actors';
import { ManagedMediaService } from '../src/modules/media/managed-media.service';
import * as decoder from '../src/modules/media/file-validation';

(FULL_PG_ENABLED ? describe : describe.skip)(
  'signed direct browser uploads (isolated provider)',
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
      for (const name of [
        'MEDIA_UPLOADS_PER_MINUTE',
        'MEDIA_UPLOADS_PER_DAY',
        'MEDIA_BYTES_PER_DAY',
        'MEDIA_UNATTACHED_TTL_MS',
        'MEDIA_CLEANUP_DELAY_MS',
      ])
        delete LOCAL_CONFIG[name];
      await db.client`TRUNCATE posts,stories,notifications,media_assets CASCADE`;
      await db.client`UPDATE users SET avatar_url=null,cover_url=null,deleted_at=null,token_version=0`;
      cloud.objects.clear();
      cloud.metadata.clear();
      cloud.calls.length = 0;
    });
    const call = (method: 'get' | 'post' | 'delete', path: string, actor = A) =>
      request(instance.app.getHttpServer())
        [method](path)
        .set('Authorization', `Bearer ${tokens[actor]}`);
    const input = (overrides: object = {}) => ({
      requestId: randomUUID(),
      purpose: 'post',
      type: 'image',
      bytes: 32,
      ...overrides,
    });
    async function prepare(body = input(), actor = A) {
      const result = await call('post', '/media/assets/prepare', actor)
        .send(body)
        .expect(201);
      return (result.body as { data: unknown }).data as {
        assetId: string;
        uploadUrl: string;
        fields: Record<string, string>;
        asset?: { id: string };
      };
    }
    const complete = (id: string, actor = A) =>
      call('post', `/media/assets/${id}/complete`, actor).send({});

    async function seed(id: string, overrides: Record<string, unknown> = {}) {
      const [row] =
        await db.client`SELECT storage_key,type FROM media_assets WHERE id=${id}`;
      cloud.directUpload(
        String(row.storage_key),
        row.type as 'image' | 'video',
        overrides,
      );
      return String(row.storage_key);
    }
    async function ready(purpose = 'post', type = 'image') {
      const pending = await prepare(input({ purpose, type }));
      await seed(pending.assetId);
      await complete(pending.assetId).expect(201);
      return pending.assetId;
    }
    it('requires auth and rejects forged owner, URLs and completion metadata', async () => {
      await request(instance.app.getHttpServer())
        .post('/media/assets/prepare')
        .send(input())
        .expect(401);
      for (const extra of [
        { userId: B },
        { ownerId: B },
        { url: 'https://evil.invalid/a.png' },
      ])
        await call('post', '/media/assets/prepare')
          .send(input(extra))
          .expect(400);
      const pending = await prepare();
      for (const extra of [
        { url: 'https://evil.invalid/a.png' },
        { bytes: 1 },
        { publicId: 'foreign' },
      ])
        await call('post', `/media/assets/${pending.assetId}/complete`)
          .send(extra)
          .expect(400);
      await complete(pending.assetId, B).expect(404);
      await call('delete', `/media/assets/${pending.assetId}`, B).expect(404);
    });

    it('pins reservation and signature fields across retries and rejects changed identity', async () => {
      const body = input();
      const first = await prepare(body),
        second = await prepare(body);
      expect(first).toEqual(second);
      expect(first.assetId).toBe(body.requestId);
      expect(first.fields).toMatchObject({
        type: 'authenticated',
        overwrite: 'false',
      });
      expect(first.fields.public_id).toContain(`${A}/${body.requestId}`);
      expect(first.fields.signature).toBeTruthy();
      for (const changed of [
        { bytes: 33 },
        { purpose: 'cover' },
        { type: 'video' },
      ])
        await call('post', '/media/assets/prepare')
          .send({ ...body, ...changed })
          .expect(409);
      await call('post', '/media/assets/prepare', B).send(body).expect(409);
      expect(await db.client`SELECT id FROM media_assets`).toHaveLength(1);
    });

    it('reserves quotas before issuing more signatures including parallel requests', async () => {
      LOCAL_CONFIG.MEDIA_UPLOADS_PER_MINUTE = '1';
      const responses = await Promise.all(
        [1, 2].map(() => call('post', '/media/assets/prepare').send(input())),
      );
      expect(responses.map((r) => r.status).sort()).toEqual([201, 429]);
      expect(await db.client`SELECT id FROM media_assets`).toHaveLength(1);
    });

    it('rejects invalid declarations before provider calls', async () => {
      for (const changed of [
        { bytes: 0 },
        { bytes: 0.1 },
        { bytes: -1 },
        { type: 'raw' },
        { purpose: 'story' },
      ])
        await call('post', '/media/assets/prepare')
          .send(input(changed))
          .expect(400);
      for (const changed of [
        { bytes: 5 * 1024 * 1024 + 1 },
        { purpose: 'avatar', bytes: 2 * 1024 * 1024 + 1 },
      ])
        await call('post', '/media/assets/prepare')
          .send(input(changed))
          .expect(413);
      expect(await db.client`SELECT id FROM media_assets`).toHaveLength(0);
      expect(cloud.calls).toHaveLength(0);
    });

    it('cancel is idempotent and cleanup cannot run before provider signature expiry', async () => {
      const body = input(),
        pending = await prepare(body);
      await call('delete', `/media/assets/${pending.assetId}`).expect(200);
      await call('delete', `/media/assets/${pending.assetId}`).expect(200);
      await complete(pending.assetId).expect(409);
      await call('post', '/media/assets/prepare').send(body).expect(409);
      const [row] = await db.client<
        { available_until: Date; created_at: Date }[]
      >`SELECT available_until,created_at FROM media_assets WHERE id=${pending.assetId}`;
      expect(
        new Date(row.available_until).getTime() -
          new Date(row.created_at).getTime(),
      ).toBeGreaterThanOrEqual(65 * 60 * 1000 - 1000);
      expect(
        (await instance.module.get(ManagedMediaService).cleanup(10)).deleted,
      ).toBe(0);
      expect(cloud.calls.filter((c) => c.operation === 'destroy')).toHaveLength(
        0,
      );
    });
    it.each([
      { bytes: 1 },
      { resource_type: 'video' },
      { type: 'upload' },
      { public_id: 'foreign/key' },
      { format: 'svg' },
      { width: 0 },
      { width: 5001, height: 5000 },
      { width: 1.5 },
      { pages: 2 },
      { frames: 2 },
    ])(
      'rejects authoritative metadata mismatch %j without consuming reservation',
      async (metadata) => {
        const pending = await prepare();
        await seed(pending.assetId, metadata);
        await complete(pending.assetId).expect(415);
        const [row] =
          await db.client`SELECT state,parent_id FROM media_assets WHERE id=${pending.assetId}`;
        expect(row).toMatchObject({ state: 'uploading', parent_id: null });
        await seed(pending.assetId);
        await complete(pending.assetId).expect(201);
      },
    );
    it.each([
      { duration: 601 },
      { duration: 0 },
      { width: 4097, height: 4096 },
      { format: 'avi' },
    ])('rejects actual video limits %j', async (metadata) => {
      const pending = await prepare(input({ type: 'video' }));
      await seed(pending.assetId, metadata);
      await complete(pending.assetId).expect(415);
    });
    it('retries missing metadata and returns idempotent completion and prepare summaries', async () => {
      const body = input(),
        pending = await prepare(body);
      await complete(pending.assetId).expect(502);
      await seed(pending.assetId);
      const first = await complete(pending.assetId).expect(201),
        second = await complete(pending.assetId).expect(201);
      expect(first.body).toEqual(second.body);
      expect((await prepare(body)).asset).toMatchObject({
        id: pending.assetId,
        status: 'uploaded',
      });
      expect(cloud.calls.filter((c) => c.operation === 'inspect')).toHaveLength(
        2,
      );
    });
    it('cancellation during metadata lookup cannot resurrect the upload', async () => {
      const pending = await prepare();
      const key = await seed(pending.assetId);
      let release: (value: Record<string, unknown>) => void = () => undefined;
      let entered: () => void = () => undefined;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      jest.spyOn(cloud.provider, 'inspectManaged').mockImplementation(() => {
        entered();
        return new Promise((resolve) => {
          release = resolve;
        });
      });
      const completing = complete(pending.assetId).then((r) => r);
      await started;
      await call('delete', `/media/assets/${pending.assetId}`).expect(200);
      release(cloud.metadata.get(key)!);
      expect((await completing).status).toBe(409);
      const [row] =
        await db.client`SELECT state FROM media_assets WHERE id=${pending.assetId}`;
      expect(row.state).toBe('queued');
    });
    it('does not reissue expired signature and cannot attach expired asset', async () => {
      const body = input(),
        pending = await prepare(body);
      await seed(pending.assetId);
      await db.client`UPDATE media_assets SET created_at=clock_timestamp()-interval '61 minutes' WHERE id=${pending.assetId}`;
      await call('post', '/media/assets/prepare').send(body).expect(409);
      await complete(pending.assetId).expect(201);
      await db.client`UPDATE media_assets SET available_until=clock_timestamp()-interval '1 second' WHERE id=${pending.assetId}`;
      await complete(pending.assetId).expect(409);
      await call('post', '/posts')
        .send({ assetIds: [pending.assetId], privacy: 'only_me' })
        .expect(409);
    });
    it('does not complete, cancel or serve historical story assets', async () => {
      const id = randomUUID();
      const parent = randomUUID();
      const key = `orange-social/managed/${A}/${id}`;
      const path = `/media/assets/${id}`;
      await db.client`INSERT INTO media_assets
        (id,owner_id,purpose,type,state,storage_key,format,bytes,digest,available_until)
        VALUES (${id},${A},'story','image','uploading',${key},'',32,'direct:v1:story:image:32',now()+interval '1 hour')`;
      await complete(id).expect(404);
      await call('delete', path).expect(404);
      await db.client`INSERT INTO stories (id,author_id,type,media_url,storage_key)
        VALUES (${parent},${A},'image',${`${path}/content`},${key})`;
      await db.client`UPDATE media_assets SET state='attached',format='png',parent_id=${parent} WHERE id=${id}`;
      await complete(id).expect(404);
      await call('get', `${path}/content`).expect(404);
      await call('get', `${path}/content?preview=1`).expect(404);
      await request(instance.app.getHttpServer())
        .get(`/media/public/assets/${id}/content`)
        .expect(404);
      expect(cloud.calls).toHaveLength(0);
      const media = instance.module.get(ManagedMediaService);
      await media.cleanup();
      expect(
        await db.client`SELECT state FROM media_assets WHERE id=${id}`,
      ).toMatchObject([{ state: 'attached' }]);
      await db.client`UPDATE stories SET created_at=now()-interval '25 hours',expires_at=now()-interval '1 hour' WHERE id=${parent}`;
      await media.cleanup();
      expect(
        await db.client`SELECT state FROM media_assets WHERE id=${id}`,
      ).toMatchObject([{ state: 'queued' }]);
      expect(
        await db.client`SELECT id FROM stories WHERE id=${parent}`,
      ).toHaveLength(1);
    });
    it('direct post claims and protected reads work with empty PATH and unavailable decoder', async () => {
      const previous = process.env.PATH;
      const decoding = jest
        .spyOn(decoder, 'decodeMedia')
        .mockRejectedValue(Error('decoder unavailable'));
      process.env.PATH = '';
      try {
        const id = await ready();
        await call('post', '/posts')
          .send({ assetIds: [id], privacy: 'only_me' })
          .expect(201);
        const path = `/media/assets/${id}/content`;
        const result = await call('get', path).expect(200);
        expect(result.body).toEqual(Buffer.alloc(32, 7));
        await call('get', path, B).expect(404);
        await request(instance.app.getHttpServer()).get(path).expect(401);
        expect(decoding).not.toHaveBeenCalled();
      } finally {
        process.env.PATH = previous;
      }
    });
    it('profile replacement publishes signed URL, rolls back failure, cleans authenticated bytes only after horizon', async () => {
      const old = await ready('avatar');
      const attached = await call('post', '/profile/me/avatar')
        .send({ assetId: old })
        .expect(200);
      expect(
        (attached.body as { data: { avatarUrl: string } }).data.avatarUrl,
      ).toContain('/authenticated/s--');
      const added = await ready('avatar');
      await db.client.unsafe(
        "CREATE FUNCTION qa_fail_profile() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'QA profile rollback'; END $$",
      );
      await db.client.unsafe(
        'CREATE TRIGGER qa_fail_profile BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION qa_fail_profile()',
      );
      try {
        await call('post', '/profile/me/avatar')
          .send({ assetId: added })
          .expect(500);
      } finally {
        await db.client.unsafe('DROP TRIGGER qa_fail_profile ON users');
        await db.client.unsafe('DROP FUNCTION qa_fail_profile()');
      }
      const [user] =
        await db.client`SELECT avatar_url FROM users WHERE id=${A}`;
      expect(user.avatar_url).toBe(
        (attached.body as { data: { avatarUrl: string } }).data.avatarUrl,
      );
      const [candidate] =
        await db.client`SELECT state,parent_id,provider_url FROM media_assets WHERE id=${added}`;
      expect(candidate).toMatchObject({
        state: 'uploaded',
        parent_id: null,
        provider_url: null,
      });
      await call('post', '/profile/me/avatar')
        .send({ assetId: added })
        .expect(200);
      await db.client`UPDATE media_assets SET available_until=clock_timestamp()-interval '1 second' WHERE id=${old}`;
      expect(
        (await instance.module.get(ManagedMediaService).cleanup()).deleted,
      ).toBe(0);
      await db.client`UPDATE media_assets SET created_at=clock_timestamp()-interval '66 minutes' WHERE id=${old}`;
      expect(
        (await instance.module.get(ManagedMediaService).cleanup()).deleted,
      ).toBe(1);
      expect(cloud.objects.size).toBe(1);
    });
    it.each(['MEDIA_UPLOADS_PER_DAY', 'MEDIA_BYTES_PER_DAY'])(
      'reserves %s quota before signing',
      async (limit) => {
        LOCAL_CONFIG[limit] = limit === 'MEDIA_BYTES_PER_DAY' ? '32' : '1';
        await prepare();
        await call('post', '/media/assets/prepare').send(input()).expect(429);
        expect(cloud.calls.filter((c) => c.operation === 'sign')).toHaveLength(
          1,
        );
      },
    );
    it('short TTL and queued state cannot bypass signature horizon, late bytes clean after expiry', async () => {
      LOCAL_CONFIG.MEDIA_UNATTACHED_TTL_MS = '1';
      LOCAL_CONFIG.MEDIA_CLEANUP_DELAY_MS = '1';
      const pending = await prepare();
      await call('delete', `/media/assets/${pending.assetId}`).expect(200);
      // Browser may finish uploading despite local abort or cancellation.
      await seed(pending.assetId);
      await db.client`UPDATE media_assets SET available_until=clock_timestamp()-interval '1 second' WHERE id=${pending.assetId}`;
      expect(
        (await instance.module.get(ManagedMediaService).cleanup()).claimed,
      ).toBe(0);
      await db.client`UPDATE media_assets SET created_at=clock_timestamp()-interval '66 minutes' WHERE id=${pending.assetId}`;
      expect(
        (await instance.module.get(ManagedMediaService).cleanup()).deleted,
      ).toBe(1);
      expect(cloud.objects.size).toBe(0);
      expect(
        (await instance.module.get(ManagedMediaService).cleanup()).claimed,
      ).toBe(0);
    });
    it('cover claims are public signed delivery while foreign claims and pending reads fail', async () => {
      const id = await ready('cover');
      await call('post', '/profile/me/cover', B)
        .send({ assetId: id })
        .expect(404);
      await call('get', `/media/assets/${id}/content`).expect(404);
      const attached = await call('post', '/profile/me/cover')
        .send({ assetId: id })
        .expect(200);
      expect(
        (attached.body as { data: { coverUrl: string } }).data.coverUrl,
      ).toContain('/authenticated/s--');
      const publicProfile = await call('get', `/profile/${A}`, B).expect(200);
      expect(
        (publicProfile.body as { data: { coverUrl: string } }).data.coverUrl,
      ).toBe((attached.body as { data: { coverUrl: string } }).data.coverUrl);
      await call('post', '/profile/me/cover').send({ assetId: id }).expect(200);
    });
    it('legacy profile cleanup uses public upload namespace while direct replacement stays authenticated', async () => {
      const media = instance.module.get(ManagedMediaService),
        legacy = randomUUID();
      const bytes = readFileSync(resolve(__dirname, 'fixtures/managed.png'));
      await media.upload(A, legacy, 'avatar', bytes);
      await media.replaceProfile(A, legacy, 'avatar');
      const [old] =
        await db.client`SELECT storage_key FROM media_assets WHERE id=${legacy}`;
      expect(cloud.objects.has(`upload:image:${String(old.storage_key)}`)).toBe(
        true,
      );
      const direct = await ready('avatar');
      await call('post', '/profile/me/avatar')
        .send({ assetId: direct })
        .expect(200);
      await db.client`UPDATE media_assets SET available_until=clock_timestamp()-interval '1 second' WHERE id=${legacy}`;
      expect((await media.cleanup()).deleted).toBe(1);
      expect(cloud.objects.has(`upload:image:${String(old.storage_key)}`)).toBe(
        false,
      );
      const [current] =
        await db.client`SELECT storage_key FROM media_assets WHERE id=${direct}`;
      expect(
        cloud.objects.has(`authenticated:image:${String(current.storage_key)}`),
      ).toBe(true);
    });
    it('completes video and image, preserves mixed post order, proxies original video type and bytes', async () => {
      const video = await ready('post', 'video'),
        image = await ready('post', 'image');
      const created = await call('post', '/posts')
        .send({
          content: 'direct mixed media',
          privacy: 'only_me',
          assetIds: [video, image],
        })
        .expect(201);
      const media = (
        created.body as { data: { media: { id: string; type: string }[] } }
      ).data.media;
      expect(media.map((item) => [item.id, item.type])).toEqual([
        [video, 'video'],
        [image, 'image'],
      ]);
      const response = await call('get', `/media/assets/${video}/content`)
        .expect(200)
        .expect('Content-Type', /video\/mp4/);
      expect(response.body as unknown).toEqual(Buffer.alloc(32, 7));
      expect(response.headers['content-length']).toBe('32');
      await call('get', `/media/assets/${video}/content`, B).expect(404);
      await call('get', `/media/assets/${image}/content`)
        .expect(200)
        .expect('Content-Type', /image\/png/);
    });
  },
);
