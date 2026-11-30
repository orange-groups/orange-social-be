import { BadGatewayException } from '@nestjs/common';
import request from 'supertest';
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
  createActors,
} from './support/full-actors';
const ROUTE = '/media/avatar',
  PROFILE_ROUTE = '/profile/me/avatar',
  COVER_ROUTE = '/profile/me/cover';
const MAX_BYTES = 2 * 1024 * 1024,
  MAX_COVER_BYTES = 5 * 1024 * 1024;
const IMAGE = readFileSync(resolve(__dirname, 'fixtures/managed.png'));

// G5 replaces signature-only/provider SQL doubles with real decode and PG.
(FULL_PG_ENABLED ? describe : describe.skip)(
  'Backend avatar and cover uploads (actual local PG)',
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
      jest.restoreAllMocks();
      cloud.objects.clear();
      cloud.calls.length = 0;
      await db.client`TRUNCATE media_assets CASCADE`;
      await db.client`UPDATE users SET avatar_url=null,cover_url=null,deleted_at=null`;
    });
    const authenticatedUpload = (route = ROUTE) =>
      request(instance.app.getHttpServer())
        .post(route)
        .set('Authorization', `Bearer ${tokens[A]}`);
    const padded = (size: number) => {
      const image = Buffer.alloc(size);
      IMAGE.copy(image);
      return image;
    };
    const user = async (id = A) =>
      (
        await db.client`SELECT avatar_url,cover_url FROM users WHERE id=${id}`
      )[0];
    it('requires a Bearer token before accepting a file', async () => {
      await request(instance.app.getHttpServer())
        .post(ROUTE)
        .attach('file', IMAGE, 'avatar.png')
        .expect(401);
      expect(cloud.calls).toHaveLength(0);
    });
    it('accepts exactly 2 MiB, uses authenticated owner, and wraps response without attaching', async () => {
      const image = padded(MAX_BYTES);
      const r = await authenticatedUpload()
        .attach('file', image, 'avatar.png')
        .expect(201);
      const response = r.body as {
        success: boolean;
        data: { publicId: string; secureUrl: string };
      };
      expect(response.success).toBe(true);
      expect(response.data.publicId).toContain(`orange-social/managed/${A}/`);
      expect(response.data.secureUrl).toContain('fixture.invalid/upload/');
      const [row] =
        await db.client`SELECT owner_id,state,purpose,bytes FROM media_assets`;
      expect(row).toMatchObject({
        owner_id: A,
        state: 'uploaded',
        purpose: 'avatar',
        bytes: MAX_BYTES,
      });
      expect((await user()).avatar_url).toBeNull();
      expect((await user(B)).avatar_url).toBeNull();
    });
    it.each(['jpg', 'webp'])(
      'decodes a complete supported %s image',
      async (extension) => {
        await authenticatedUpload()
          .attach(
            'file',
            readFileSync(resolve(__dirname, `fixtures/managed.${extension}`)),
            `avatar.${extension}`,
          )
          .expect(201);
      },
    );
    it('rejects missing files, multiple files, and extra fields', async () => {
      await authenticatedUpload().expect(400);
      await authenticatedUpload()
        .field('userId', B)
        .attach('file', IMAGE, 'avatar.png')
        .expect(400);
      await authenticatedUpload()
        .attach('file', IMAGE, 'avatar.png')
        .attach('file', IMAGE, 'other.png')
        .expect(400);
      expect(cloud.calls).toHaveLength(0);
    });
    it('rejects non-image and truncated signature bytes despite declared MIME', async () => {
      for (const bytes of [Buffer.from('Not an image'), IMAGE.subarray(0, 8)])
        await authenticatedUpload()
          .attach('file', bytes, {
            filename: 'avatar.png',
            contentType: 'image/png',
          })
          .expect(415);
      expect(cloud.calls).toHaveLength(0);
    });
    it('rejects oversized files before calling provider', async () => {
      await authenticatedUpload()
        .attach('file', Buffer.alloc(MAX_BYTES + 1), 'avatar.png')
        .expect(413);
      expect(cloud.calls).toHaveLength(0);
    });
    it('updates only authenticated active user and attaches the returned provider URL', async () => {
      const r = await authenticatedUpload(PROFILE_ROUTE)
        .attach('file', IMAGE, 'avatar.png')
        .expect(200);
      expect((await user()).avatar_url).toBe(
        (r.body as { data: { avatarUrl: string } }).data.avatarUrl,
      );
      expect((await user(B)).avatar_url).toBeNull();
      const [asset] =
        await db.client`SELECT owner_id,state,purpose,parent_id FROM media_assets`;
      expect(asset).toMatchObject({
        owner_id: A,
        state: 'attached',
        purpose: 'avatar',
        parent_id: A,
      });
    });
    it('does not upload or write when profile request has no token or injects a URL', async () => {
      await request(instance.app.getHttpServer())
        .post(PROFILE_ROUTE)
        .attach('file', IMAGE, 'avatar.png')
        .expect(401);
      await authenticatedUpload(PROFILE_ROUTE)
        .field('avatarUrl', 'https://example.org/forged.png')
        .attach('file', IMAGE, 'avatar.png')
        .expect(400);
      expect(cloud.calls).toHaveLength(0);
      expect((await user()).avatar_url).toBeNull();
    });
    it('does not change stored avatar if provider fails and queues reserved asset for cleanup', async () => {
      jest
        .spyOn(cloud.provider, 'uploadManaged')
        .mockRejectedValueOnce(new BadGatewayException());
      await authenticatedUpload(PROFILE_ROUTE)
        .attach('file', IMAGE, 'avatar.png')
        .expect(502);
      expect((await user()).avatar_url).toBeNull();
      const [asset] =
        await db.client`SELECT state,error_code FROM media_assets`;
      expect(asset).toMatchObject({
        state: 'queued',
        error_code: 'PROVIDER_UPLOAD_FAILED',
      });
    });
    it('does not report success when DB write fails or no active user remains', async () => {
      await db.client.unsafe(
        "CREATE FUNCTION qa_fail_profile() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'QA forced rollback'; END $$",
      );
      await db.client.unsafe(
        'CREATE TRIGGER qa_fail_profile BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION qa_fail_profile()',
      );
      try {
        await authenticatedUpload(PROFILE_ROUTE)
          .attach('file', IMAGE, 'avatar.png')
          .expect(500);
      } finally {
        await db.client.unsafe('DROP TRIGGER qa_fail_profile ON users');
        await db.client.unsafe('DROP FUNCTION qa_fail_profile()');
      }
      expect((await user()).avatar_url).toBeNull();
      await db.client`UPDATE users SET deleted_at=clock_timestamp() WHERE id=${A}`;
      await authenticatedUpload(PROFILE_ROUTE)
        .attach('file', IMAGE, 'avatar.png')
        .expect(401);
    });
    it('accepts a 5 MiB cover and updates only authenticated active user', async () => {
      const r = await authenticatedUpload(COVER_ROUTE)
        .attach('file', padded(MAX_COVER_BYTES), 'cover.png')
        .expect(200);
      expect((await user()).cover_url).toBe(
        (r.body as { data: { coverUrl: string } }).data.coverUrl,
      );
      expect((await user(B)).cover_url).toBeNull();
      const [asset] =
        await db.client`SELECT owner_id,state,purpose,bytes FROM media_assets`;
      expect(asset).toMatchObject({
        owner_id: A,
        state: 'attached',
        purpose: 'cover',
        bytes: MAX_COVER_BYTES,
      });
    });
    it('rejects unauthenticated and invalid cover uploads before provider', async () => {
      await request(instance.app.getHttpServer())
        .post(COVER_ROUTE)
        .attach('file', IMAGE, 'cover.png')
        .expect(401);
      await authenticatedUpload(COVER_ROUTE).expect(400);
      await authenticatedUpload(COVER_ROUTE)
        .field('coverUrl', 'https://example.org/forged.png')
        .attach('file', IMAGE, 'cover.png')
        .expect(400);
      await authenticatedUpload(COVER_ROUTE)
        .attach('file', Buffer.from('Not an image'), 'cover.png')
        .expect(415);
      await authenticatedUpload(COVER_ROUTE)
        .attach('file', Buffer.alloc(MAX_COVER_BYTES + 1), 'cover.png')
        .expect(413);
      expect(cloud.calls).toHaveLength(0);
    });
    it('keeps existing cover if provider fails', async () => {
      await db.client`UPDATE users SET cover_url='https://legacy.example/cover.png' WHERE id=${A}`;
      jest
        .spyOn(cloud.provider, 'uploadManaged')
        .mockRejectedValueOnce(new BadGatewayException());
      await authenticatedUpload(COVER_ROUTE)
        .attach('file', IMAGE, 'cover.png')
        .expect(502);
      expect((await user()).cover_url).toBe('https://legacy.example/cover.png');
    });
    it('does not return success when active profile disappears during provider upload', async () => {
      const original = cloud.provider.uploadManaged;
      jest
        .spyOn(cloud.provider, 'uploadManaged')
        .mockImplementationOnce(async (...args) => {
          const result = await original(...args);
          await db.client`UPDATE users SET deleted_at=clock_timestamp() WHERE id=${A}`;
          return result;
        });
      await authenticatedUpload(COVER_ROUTE)
        .attach('file', IMAGE, 'cover.png')
        .expect(404);
      expect((await user()).cover_url).toBeNull();
    });
    it('replaces/deletes profiles atomically and preserves unknown legacy provider assets', async () => {
      await db.client`UPDATE users SET avatar_url='https://legacy.example/avatar.png' WHERE id=${A}`;
      await authenticatedUpload(PROFILE_ROUTE)
        .attach('file', IMAGE, 'first.png')
        .expect(200);
      await authenticatedUpload(PROFILE_ROUTE)
        .attach('file', IMAGE, 'second.png')
        .expect(200);
      let rows = await db.client<
        { state: string }[]
      >`SELECT state FROM media_assets ORDER BY created_at`;
      expect(rows.map((r) => r.state)).toEqual(['queued', 'attached']);
      await request(instance.app.getHttpServer())
        .delete(PROFILE_ROUTE)
        .set('Authorization', `Bearer ${tokens[A]}`)
        .expect(200);
      expect((await user()).avatar_url).toBeNull();
      rows = await db.client<
        { state: string }[]
      >`SELECT state FROM media_assets`;
      expect(rows.every((r) => r.state === 'queued')).toBe(true);
      expect(cloud.calls.filter((c) => c.operation === 'destroy')).toHaveLength(
        0,
      );
    });
  },
);
