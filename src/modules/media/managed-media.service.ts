import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  HttpException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DrizzleService } from '../../database/drizzle.service';
import { mediaAssets, postMedia, posts, users } from '../../database/schema';
import type { DatabaseTransaction } from '../../database/types/transaction';
import { CloudinaryService } from './cloudinary.service';
import { decodeMedia } from './file-validation';
type Purpose = 'post' | 'story' | 'avatar' | 'cover';
@Injectable()
export class ManagedMediaService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly cloud: CloudinaryService,
    private readonly config: ConfigService,
  ) {}
  private number(key: string, fallback: number) {
    const value = Number(this.config.get(key));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }
  private summary(row: typeof mediaAssets.$inferSelect) {
    return { id: row.id, type: row.type, bytes: row.bytes, status: row.state };
  }
  private isDirect(row: typeof mediaAssets.$inferSelect) {
    return row.digest.startsWith('direct:v1:');
  }
  private directDeadline(row: typeof mediaAssets.$inferSelect) {
    return row.createdAt.getTime() + 65 * 60 * 1000;
  }
  private async activeUser(tx: DatabaseTransaction, userId: string) {
    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .for('no key update');
    if (!user) throw new NotFoundException();
  }
  async prepare(
    userId: string,
    input: {
      requestId: string;
      purpose: Purpose;
      type: 'image' | 'video';
      bytes: number;
    },
  ) {
    const { requestId: id, purpose, type, bytes } = input;
    if (type === 'video' && purpose !== 'post')
      throw new UnsupportedMediaTypeException();
    const max =
      (type === 'video' ? 20 : purpose === 'avatar' ? 2 : 5) * 1024 * 1024;
    if (!Number.isSafeInteger(bytes) || bytes <= 0)
      throw new BadRequestException();
    if (bytes > max) throw new PayloadTooLargeException();
    const digest = `direct:v1:${purpose}:${type}:${bytes}`;
    const row = await this.drizzle.db.transaction(async (tx) => {
      await this.activeUser(tx, userId);
      const [existing] = await tx
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, id))
        .for('update');
      if (existing) {
        if (
          existing.ownerId !== userId ||
          existing.digest !== digest ||
          existing.purpose !== purpose ||
          existing.type !== type ||
          existing.bytes !== bytes
        )
          throw new ConflictException('Mã upload đã được dùng.');
        if (
          !['uploading', 'uploaded', 'attached'].includes(existing.state) ||
          (existing.state !== 'attached' &&
            existing.availableUntil.getTime() <= Date.now())
        )
          throw new ConflictException('Upload đã hết hạn hoặc hủy.');
        return existing;
      }
      const [quota] = await tx
        .select({
          minute: sql<number>`count(*) filter(where ${mediaAssets.createdAt}>clock_timestamp()-interval '1 minute')::int`,
          daily: sql<number>`count(*)::int`,
          bytes: sql<number>`coalesce(sum(${mediaAssets.bytes}),0)::float8`,
        })
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.ownerId, userId),
            sql`${mediaAssets.createdAt}>clock_timestamp()-interval '1 day'`,
          ),
        );
      if (
        quota.minute >= this.number('MEDIA_UPLOADS_PER_MINUTE', 10) ||
        quota.daily >= this.number('MEDIA_UPLOADS_PER_DAY', 200) ||
        quota.bytes + bytes >
          this.number('MEDIA_BYTES_PER_DAY', 500 * 1024 * 1024)
      )
        throw new HttpException('Vượt quota upload.', 429);
      const now = new Date();
      const [created] = await tx
        .insert(mediaAssets)
        .values({
          id,
          ownerId: userId,
          purpose,
          type,
          bytes,
          digest,
          format: '',
          state: 'uploading',
          storageKey: `orange-social/managed/${userId}/${id}`,
          createdAt: now,
          availableUntil: new Date(
            now.getTime() +
              Math.max(
                65 * 60 * 1000,
                this.number('MEDIA_UNATTACHED_TTL_MS', 3600000),
              ),
          ),
          leaseUntil: null,
        })
        .returning();
      return created;
    });
    if (row.state !== 'uploading') return { asset: this.summary(row) };
    // Never renew a signature beyond the original cleanup horizon.
    if (Date.now() >= row.createdAt.getTime() + 3600000)
      throw new ConflictException(
        'Chữ ký đã hết hạn; hãy xác nhận upload hoặc tạo lượt mới.',
      );
    return {
      assetId: row.id,
      ...this.cloud.prepareManaged(
        row.storageKey,
        row.type,
        Math.floor(row.createdAt.getTime() / 1000),
      ),
    };
  }
  async complete(userId: string, id: string) {
    const asset = await this.drizzle.db.transaction(async (tx) => {
      await this.activeUser(tx, userId);
      const [row] = await tx
        .select()
        .from(mediaAssets)
        .where(and(eq(mediaAssets.id, id), eq(mediaAssets.ownerId, userId)))
        .for('update');
      if (!row || !this.isDirect(row)) throw new NotFoundException();
      if (
        !['uploading', 'uploaded', 'attached'].includes(row.state) ||
        (row.state !== 'attached' && row.availableUntil.getTime() <= Date.now())
      )
        throw new ConflictException();
      return row;
    });
    if (asset.state !== 'uploading') return this.summary(asset);
    const metadata = await this.cloud.inspectManaged(
      asset.storageKey,
      asset.type,
    );
    const { width, height, bytes, format, duration } = metadata;
    const valid =
      metadata.public_id === asset.storageKey &&
      metadata.resource_type === asset.type &&
      metadata.type === 'authenticated' &&
      Number.isSafeInteger(bytes) &&
      bytes === asset.bytes &&
      typeof format === 'string' &&
      (asset.type === 'image'
        ? ['jpg', 'jpeg', 'png', 'webp']
        : ['mp4', 'webm']
      ).includes(format) &&
      typeof width === 'number' &&
      typeof height === 'number' &&
      Number.isSafeInteger(width) &&
      Number.isSafeInteger(height) &&
      width > 0 &&
      height > 0 &&
      width * height <= (asset.type === 'image' ? 25_000_000 : 16_777_216) &&
      (asset.type === 'image'
        ? (metadata.pages === undefined || metadata.pages === 1) &&
          (metadata.frames === undefined || metadata.frames === 1)
        : typeof duration === 'number' &&
          Number.isFinite(duration) &&
          duration > 0 &&
          duration <= 600);
    return this.drizzle.db.transaction(async (tx) => {
      await this.activeUser(tx, userId);
      const [row] = await tx
        .select()
        .from(mediaAssets)
        .where(and(eq(mediaAssets.id, id), eq(mediaAssets.ownerId, userId)))
        .for('update');
      if (
        !row ||
        !['uploading', 'uploaded', 'attached'].includes(row.state) ||
        (row.state !== 'attached' && row.availableUntil.getTime() <= Date.now())
      )
        throw new ConflictException();
      if (row.state !== 'uploading') return this.summary(row);
      if (!valid)
        throw new UnsupportedMediaTypeException(
          'Metadata media không khớp hoặc vượt giới hạn.',
        );
      const [ready] = await tx
        .update(mediaAssets)
        .set({ state: 'uploaded', format, leaseUntil: null })
        .where(eq(mediaAssets.id, id))
        .returning();
      return this.summary(ready);
    });
  }
  async upload(
    userId: string,
    id: string,
    purpose: Purpose,
    file: Buffer | undefined,
  ) {
    if (!file?.length) throw new BadRequestException('Thiếu tệp.');
    if (
      file.length >
      (purpose === 'avatar' ? 2 : purpose === 'post' ? 20 : 5) * 1024 * 1024
    )
      throw new PayloadTooLargeException();
    const decoded = await decodeMedia(file, purpose !== 'post');
    if (
      decoded.type === 'image' &&
      file.length > (purpose === 'avatar' ? 2 : 5) * 1024 * 1024
    )
      throw new PayloadTooLargeException();
    const digest = createHash('sha256').update(file).digest('hex');
    const reserved = await this.drizzle.db.transaction(async (tx) => {
      const [user] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deletedAt)))
        .for('no key update');
      if (!user) throw new NotFoundException();
      const [existing] = await tx
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, id))
        .for('update');
      if (existing) {
        if (
          existing.ownerId !== userId ||
          existing.purpose !== purpose ||
          existing.digest !== digest
        )
          throw new ConflictException('Mã upload đã được dùng.');
        if (!['uploaded', 'attached'].includes(existing.state))
          throw new ConflictException('Upload chưa sẵn sàng hoặc đã hủy.');
        return { row: existing, fresh: false };
      }
      const [quota] = await tx
        .select({
          minute: sql<number>`count(*) filter(where ${mediaAssets.createdAt}>clock_timestamp()-interval '1 minute')::int`,
          daily: sql<number>`count(*)::int`,
          bytes: sql<number>`coalesce(sum(${mediaAssets.bytes}),0)::float8`,
        })
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.ownerId, userId),
            sql`${mediaAssets.createdAt}>clock_timestamp()-interval '1 day'`,
          ),
        );
      if (
        quota.minute >= this.number('MEDIA_UPLOADS_PER_MINUTE', 10) ||
        quota.daily >= this.number('MEDIA_UPLOADS_PER_DAY', 200) ||
        quota.bytes + file.length >
          this.number('MEDIA_BYTES_PER_DAY', 500 * 1024 * 1024)
      )
        throw new HttpException('Vượt quota upload.', 429);
      const [row] = await tx
        .insert(mediaAssets)
        .values({
          id,
          ownerId: userId,
          purpose,
          type: decoded.type,
          format: decoded.format,
          bytes: file.length,
          digest,
          state: 'uploading',
          storageKey: `orange-social/managed/${userId}/${id}`,
          availableUntil: new Date(
            Date.now() + this.number('MEDIA_UNATTACHED_TTL_MS', 3600000),
          ),
          leaseUntil: new Date(Date.now() + 300000),
        })
        .returning();
      return { row, fresh: true };
    });
    if (!reserved.fresh) return this.summary(reserved.row);
    let uploaded: { publicId: string; secureUrl: string };
    try {
      uploaded = await this.cloud.uploadManaged(
        file,
        reserved.row.storageKey,
        decoded.type,
        decoded.format,
        purpose === 'post' || purpose === 'story',
      );
    } catch (error) {
      await this.drizzle.db
        .update(mediaAssets)
        .set({
          state: 'queued',
          leaseUntil: null,
          errorCode: 'PROVIDER_UPLOAD_FAILED',
        })
        .where(and(eq(mediaAssets.id, id), eq(mediaAssets.state, 'uploading')));
      throw error;
    }
    const [row] = await this.drizzle.db
      .update(mediaAssets)
      .set({
        state: 'uploaded',
        providerUrl: uploaded.secureUrl,
        leaseUntil: null,
      })
      .where(and(eq(mediaAssets.id, id), eq(mediaAssets.state, 'uploading')))
      .returning();
    if (!row) throw new ConflictException('Upload không còn khả dụng.');
    return this.summary(row);
  }
  async claim(
    tx: DatabaseTransaction,
    userId: string,
    id: string,
    purpose: Purpose,
    parentId: string,
  ) {
    const [asset] = await tx
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, id))
      .for('update');
    if (!asset || asset.ownerId !== userId || asset.purpose !== purpose)
      throw new NotFoundException('Không tìm thấy asset.');
    if (asset.state === 'attached' && asset.parentId === parentId) return asset;
    if (
      asset.state !== 'uploaded' ||
      asset.availableUntil.getTime() <= Date.now()
    )
      throw new ConflictException('Asset đã hết hạn hoặc được sử dụng.');
    await tx
      .update(mediaAssets)
      .set({ state: 'attached', parentId })
      .where(eq(mediaAssets.id, id));
    return asset;
  }
  async detach(tx: DatabaseTransaction, ids: string[]) {
    if (ids.length)
      await tx
        .update(mediaAssets)
        .set({
          state: 'queued',
          parentId: null,
          availableUntil: new Date(
            Date.now() + this.number('MEDIA_CLEANUP_DELAY_MS', 3600000),
          ),
        })
        .where(
          and(inArray(mediaAssets.id, ids), eq(mediaAssets.state, 'attached')),
        );
  }
  async cancel(userId: string, id: string) {
    await this.drizzle.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(mediaAssets)
        .where(and(eq(mediaAssets.id, id), eq(mediaAssets.ownerId, userId)))
        .for('update');
      if (!row) throw new NotFoundException();
      if (
        row.state === 'attached' ||
        (row.state === 'uploading' && !this.isDirect(row))
      )
        throw new ConflictException('Không thể hủy asset đang được dùng.');
      if (
        row.state === 'uploaded' ||
        (row.state === 'uploading' && this.isDirect(row))
      )
        await tx
          .update(mediaAssets)
          .set({
            state: 'queued',
            availableUntil: new Date(
              Math.max(
                Date.now() + 3600000,
                this.isDirect(row) ? this.directDeadline(row) : 0,
              ),
            ),
          })
          .where(eq(mediaAssets.id, id));
    });
    return { id, cancelled: true };
  }
  private async publicPostAsset(id: string) {
    const [asset] = await this.drizzle.db
      .select({
        storageKey: mediaAssets.storageKey,
        type: mediaAssets.type,
        format: mediaAssets.format,
      })
      .from(mediaAssets)
      .innerJoin(postMedia, eq(postMedia.id, mediaAssets.id))
      .innerJoin(posts, eq(posts.id, postMedia.postId))
      .innerJoin(users, eq(users.id, posts.authorId))
      .where(
        and(
          eq(mediaAssets.id, id),
          eq(mediaAssets.state, 'attached'),
          eq(mediaAssets.purpose, 'post'),
          eq(mediaAssets.parentId, posts.id),
          eq(mediaAssets.ownerId, posts.authorId),
          eq(mediaAssets.storageKey, postMedia.storageKey),
          eq(posts.privacy, 'public'),
          isNull(posts.groupId),
          isNull(posts.deletedAt),
          isNull(users.deletedAt),
        ),
      );
    if (!asset) throw new NotFoundException();
    return asset;
  }

  async publicPostContent(id: string) {
    const asset = await this.publicPostAsset(id);
    const bytes = await this.cloud.readManaged(
      asset.storageKey,
      asset.type,
      asset.format,
      false,
    );
    // The author can remove the attachment or change privacy during provider I/O.
    const current = await this.publicPostAsset(id);
    if (current.storageKey !== asset.storageKey) throw new NotFoundException();
    return this.mediaContent(asset, bytes);
  }

  async content(userId: string, id: string, preview = false) {
    const [asset] = await this.drizzle.db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.id, id), eq(mediaAssets.state, 'attached')));
    if (!asset || !asset.parentId || !['post', 'story'].includes(asset.purpose))
      throw new NotFoundException();
    const allowed = await this.drizzle.db.transaction(async (tx) => {
      const pair = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            inArray(users.id, [userId, asset.ownerId]),
            isNull(users.deletedAt),
          ),
        )
        .orderBy(asc(users.id))
        .for('no key update');
      if (pair.length !== new Set([userId, asset.ownerId]).size) return false;
      if (asset.purpose === 'post') {
        const rows = await tx.execute(
          sql`select 1 from posts p join post_media m on m.post_id=p.id where m.id=${id}::uuid and p.id=${asset.parentId}::uuid and p.author_id=${asset.ownerId}::uuid and p.deleted_at is null and p.group_id is null and (p.author_id=${userId}::uuid or p.privacy='public' or (p.privacy='friends' and exists(select 1 from friendships f where f.user_id=${userId}::uuid and f.friend_id=p.author_id))) for share of p`,
        );
        return rows.length > 0;
      }
      const rows = await tx.execute(
        sql`select 1 from stories s where s.id=${asset.parentId}::uuid and s.storage_key=${asset.storageKey} and s.author_id=${asset.ownerId}::uuid and s.deleted_at is null and s.expires_at>clock_timestamp() and (s.author_id=${userId}::uuid or (s.privacy='friends' and exists(select 1 from friendships f where f.user_id=${userId}::uuid and f.friend_id=s.author_id))) for share of s`,
      );
      return rows.length > 0;
    });
    if (!allowed) throw new NotFoundException();
    const bytes = await this.cloud.readManaged(
      asset.storageKey,
      asset.type,
      asset.format,
      preview && asset.purpose === 'story' && asset.type === 'image',
    );
    // Provider I/O does not hold locks. Recheck revocation/expiry before returning bytes.
    const valid = await this.drizzle.db.execute(
      sql`select 1 from media_assets a where a.id=${id}::uuid and a.state='attached' and (a.owner_id=${userId}::uuid or exists(select 1 from users u where u.id=a.owner_id and u.deleted_at is null)) and (a.purpose='post' and exists(select 1 from posts p join post_media m on m.post_id=p.id where m.id=a.id and p.id=a.parent_id and p.deleted_at is null and (p.author_id=${userId}::uuid or p.privacy='public' or (p.privacy='friends' and exists(select 1 from friendships f where f.user_id=${userId}::uuid and f.friend_id=p.author_id)))) or a.purpose='story' and exists(select 1 from stories s where s.id=a.parent_id and s.deleted_at is null and s.expires_at>clock_timestamp() and (s.author_id=${userId}::uuid or (s.privacy='friends' and exists(select 1 from friendships f where f.user_id=${userId}::uuid and f.friend_id=s.author_id)))))`,
    );
    const [viewer] = await this.drizzle.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)));
    if (!viewer || !valid.length) throw new NotFoundException();
    return this.mediaContent(asset, bytes);
  }

  private mediaContent(
    asset: Pick<typeof mediaAssets.$inferSelect, 'type' | 'format'>,
    bytes: Buffer,
  ) {
    return {
      bytes,
      contentType:
        asset.type === 'image'
          ? `image/${asset.format === 'jpg' ? 'jpeg' : asset.format}`
          : `video/${asset.format}`,
    };
  }
  async publicUpload(
    userId: string,
    id: string,
    purpose: 'avatar' | 'cover',
    file: Buffer | undefined,
  ) {
    await this.upload(userId, id, purpose, file);
    const [asset] = await this.drizzle.db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.id, id), eq(mediaAssets.ownerId, userId)));
    if (!asset?.providerUrl) throw new ConflictException();
    return { publicId: asset.storageKey, secureUrl: asset.providerUrl };
  }
  async replaceProfile(
    userId: string,
    id: string,
    purpose: 'avatar' | 'cover',
  ) {
    return this.drizzle.db.transaction(async (tx) => {
      const [user] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deletedAt)))
        .for('no key update');
      if (!user) throw new NotFoundException();
      const old = purpose === 'avatar' ? user.avatarUrl : user.coverUrl;
      const asset = await this.claim(tx, userId, id, purpose, userId);
      const providerUrl = this.isDirect(asset)
        ? this.cloud.profileDeliveryUrl(asset.storageKey, asset.format)
        : asset.providerUrl;
      if (!providerUrl) throw new ConflictException();
      if (this.isDirect(asset))
        await tx
          .update(mediaAssets)
          .set({ providerUrl })
          .where(eq(mediaAssets.id, id));
      await tx
        .update(users)
        .set(
          purpose === 'avatar'
            ? { avatarUrl: providerUrl, updatedAt: new Date() }
            : { coverUrl: providerUrl, updatedAt: new Date() },
        )
        .where(eq(users.id, userId));
      if (old !== providerUrl) {
        const previous = old
          ? await tx
              .select({ id: mediaAssets.id })
              .from(mediaAssets)
              .where(
                and(
                  eq(mediaAssets.ownerId, userId),
                  eq(mediaAssets.purpose, purpose),
                  eq(mediaAssets.providerUrl, old),
                  eq(mediaAssets.state, 'attached'),
                ),
              )
          : [];
        await this.detach(
          tx,
          previous.map((a) => a.id),
        );
      }
      return purpose === 'avatar'
        ? { avatarUrl: providerUrl }
        : { coverUrl: providerUrl };
    });
  }
  async removeProfile(userId: string, purpose: 'avatar' | 'cover') {
    return this.drizzle.db.transaction(async (tx) => {
      const [user] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deletedAt)))
        .for('no key update');
      if (!user) throw new NotFoundException();
      const old = purpose === 'avatar' ? user.avatarUrl : user.coverUrl;
      await tx
        .update(users)
        .set(
          purpose === 'avatar'
            ? { avatarUrl: null, updatedAt: new Date() }
            : { coverUrl: null, updatedAt: new Date() },
        )
        .where(eq(users.id, userId));
      const assets = old
        ? await tx
            .select({ id: mediaAssets.id })
            .from(mediaAssets)
            .where(
              and(
                eq(mediaAssets.ownerId, userId),
                eq(mediaAssets.purpose, purpose),
                eq(mediaAssets.providerUrl, old),
              ),
            )
        : [];
      await this.detach(
        tx,
        assets.map((a) => a.id),
      );
      return purpose === 'avatar' ? { avatarUrl: null } : { coverUrl: null };
    });
  }
  async cleanup(limit = 20) {
    await this.drizzle.db.transaction(async (tx) => {
      await tx.execute(
        sql`delete from post_media m using posts p where m.post_id=p.id and p.deleted_at is not null`,
      );
      await tx.execute(
        sql`update media_assets a set state='queued',parent_id=null,available_until=clock_timestamp()+interval '1 hour' where a.state='attached' and ((a.purpose='post' and not exists(select 1 from posts p join post_media m on m.post_id=p.id where p.id=a.parent_id and m.id=a.id and p.deleted_at is null)) or (a.purpose='story' and not exists(select 1 from stories s where s.id=a.parent_id and s.storage_key=a.storage_key and s.deleted_at is null and s.expires_at>clock_timestamp())))`,
      );
    });
    const candidates = await this.drizzle.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(mediaAssets)
        .where(
          sql`(${mediaAssets.digest} not like 'direct:v1:%' or ${mediaAssets.createdAt}+interval '65 minutes'<clock_timestamp()) and ${mediaAssets.attempts}<3 and ${mediaAssets.availableUntil}<clock_timestamp() and ((${mediaAssets.state} in ('uploaded','queued','uploading','error') and (${mediaAssets.leaseUntil} is null or ${mediaAssets.leaseUntil}<clock_timestamp())) or (${mediaAssets.state}='deleting' and ${mediaAssets.leaseUntil}<clock_timestamp()))`,
        )
        .orderBy(asc(mediaAssets.id))
        .limit(Math.min(100, Math.max(1, limit)))
        .for('update', { skipLocked: true });
      const claimed: typeof rows = [];
      for (const row of rows) {
        const refs = await tx.execute(
          sql`select 1 where exists(select 1 from post_media where id=${row.id}::uuid) or exists(select 1 from stories where storage_key=${row.storageKey} and deleted_at is null and expires_at>clock_timestamp()) or exists(select 1 from users where avatar_url=${row.providerUrl} or cover_url=${row.providerUrl})`,
        );
        if (row.parentId || refs.length) continue;
        await tx
          .update(mediaAssets)
          .set({
            state: 'deleting',
            leaseUntil: new Date(Date.now() + 60000),
            attempts: row.attempts + 1,
          })
          .where(eq(mediaAssets.id, row.id));
        claimed.push(row);
      }
      return claimed;
    });
    let deleted = 0,
      failed = 0;
    for (const row of candidates) {
      try {
        if (this.isDirect(row)) await this.cloud.destroyDirect(row.storageKey);
        else
          await this.cloud.destroyManaged(
            row.storageKey,
            row.type,
            row.purpose === 'post' || row.purpose === 'story',
          );
        await this.drizzle.db
          .update(mediaAssets)
          .set({
            state: 'deleted',
            providerUrl: null,
            leaseUntil: null,
            errorCode: null,
          })
          .where(
            and(
              eq(mediaAssets.id, row.id),
              eq(mediaAssets.state, 'deleting'),
              eq(mediaAssets.attempts, row.attempts + 1),
            ),
          );
        deleted++;
      } catch {
        await this.drizzle.db
          .update(mediaAssets)
          .set({
            state: 'error',
            leaseUntil: null,
            errorCode: 'PROVIDER_DELETE_FAILED',
            availableUntil: new Date(Date.now() + 300000),
          })
          .where(
            and(
              eq(mediaAssets.id, row.id),
              eq(mediaAssets.state, 'deleting'),
              eq(mediaAssets.attempts, row.attempts + 1),
            ),
          );
        failed++;
      }
    }
    return { claimed: candidates.length, deleted, failed };
  }
}
