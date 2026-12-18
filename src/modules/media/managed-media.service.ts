import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DrizzleService } from '../../database/drizzle.service';
import type { DatabaseTransaction } from '../../database/types/transaction';
import { CloudinaryService } from './cloudinary.service';
import { decodeStoryImage } from './story-image';

type Asset = { id: string; storageKey: string; format: string; type: 'image' };

@Injectable()
export class ManagedMediaService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly cloud: CloudinaryService,
  ) {}

  async upload(
    owner: string,
    requestId: string,
    purpose: 'story',
    file?: Buffer,
  ) {
    if (!file?.length) throw new BadRequestException('Thiếu ảnh.');
    if (file.length > 5 * 1024 * 1024) throw new PayloadTooLargeException();
    const id = requestId.toLowerCase();
    const format = await decodeStoryImage(file);
    const digest = createHash('sha256').update(file).digest('hex');
    const key = `orange-social/managed/${owner}/${id}`;
    const fresh = await this.drizzle.db.transaction(async (tx) => {
      const [user] = await tx.execute(
        sql`select id from users where id=${owner} and deleted_at is null for no key update`,
      );
      if (!user) throw new NotFoundException();
      const [old] = await tx.execute(sql`
        select 1 from media_assets where id=${id} and owner_id=${owner}
        and purpose=${purpose} and digest=${digest} and (state='attached'
        or (state='uploaded' and available_until>clock_timestamp())) for update`);
      if (old) return false;
      const [quota] = await tx.execute<{ minute: number; daily: number }>(sql`
        select count(*) filter (where created_at>clock_timestamp()-interval '1 minute')::int as minute,
          count(*)::int as daily from media_assets
        where owner_id=${owner} and purpose='story' and created_at>clock_timestamp()-interval '24 hours'`);
      if (quota.minute >= 10 || quota.daily >= 200)
        throw new HttpException('Vượt giới hạn tải ảnh.', 429);
      const [row] = await tx.execute(sql`
        insert into media_assets(id,owner_id,purpose,type,state,storage_key,format,bytes,digest,available_until)
        values (${id},${owner},${purpose},'image','uploading',${key},${format},${file.length},${digest},clock_timestamp()+interval '1 hour')
        on conflict do nothing returning id`);
      if (!row) throw new ConflictException('Mã tải ảnh đã được dùng.');
      return true;
    });
    if (fresh) {
      try {
        const uploaded = await this.cloud.uploadManaged(
          file,
          key,
          'image',
          format,
        );
        const [saved] = await this.drizzle.db.execute(sql`
          update media_assets set state='uploaded',provider_url=${uploaded.secureUrl}
          where id=${id} and state='uploading' returning id`);
        if (!saved) throw new ConflictException();
      } catch (error) {
        await this.drizzle.db.execute(
          sql`update media_assets set state='queued' where id=${id} and state='uploading'`,
        );
        throw error;
      }
    }
    return { id, type: 'image', bytes: file.length };
  }

  async claim(
    tx: DatabaseTransaction,
    owner: string,
    id: string,
    purpose: 'story',
    parent: string,
  ) {
    const [asset] = await tx.execute<Asset>(sql`
      update media_assets set state='attached',parent_id=${parent}
      where id=${id} and owner_id=${owner} and purpose=${purpose} and type='image'
        and state='uploaded' and available_until>clock_timestamp()
      returning id,type,format,storage_key as "storageKey"`);
    if (!asset) throw new NotFoundException('Không tìm thấy ảnh khả dụng.');
    return asset;
  }

  async detach(tx: DatabaseTransaction, parent: string, owner: string) {
    await tx.execute(sql`update media_assets set state='queued',parent_id=null,
      available_until=clock_timestamp()+interval '1 hour' where purpose='story'
      and parent_id=${parent} and owner_id=${owner} and state='attached'`);
  }

  async cancel(owner: string, id: string) {
    const [asset] = await this.drizzle.db.execute(sql`
      update media_assets set state='queued' where id=${id} and owner_id=${owner}
        and purpose='story' and state in ('uploaded','queued') and parent_id is null returning id`);
    if (!asset) throw new NotFoundException();
    return { id, cancelled: true };
  }

  private async accessible(viewer: string, id: string) {
    const [asset] = await this.drizzle.db.execute<Asset>(sql`
      select a.id,a.storage_key as "storageKey",a.type,a.format
      from media_assets a join stories s on s.id=a.parent_id and s.storage_key=a.storage_key
      join users u on u.id=s.author_id and u.id=a.owner_id
      where a.id=${id} and a.purpose='story' and a.state='attached' and a.type='image'
        and u.deleted_at is null and s.deleted_at is null and s.expires_at>clock_timestamp()
        and exists(select 1 from users where id=${viewer} and deleted_at is null)
        and (s.author_id=${viewer} or (s.privacy='friends' and exists (
          select 1 from friendships f where f.user_id=${viewer} and f.friend_id=s.author_id)))`);
    if (!asset) throw new NotFoundException();
    return asset;
  }

  async content(viewer: string, id: string, preview: boolean) {
    const asset = await this.accessible(viewer, id);
    const bytes = await this.cloud.readManaged(
      asset.storageKey,
      'image',
      asset.format,
      preview,
    );
    // A deletion, expiry or unfriend may have happened during provider I/O.
    await this.accessible(viewer, id);
    return {
      bytes,
      contentType: `image/${asset.format === 'jpg' ? 'jpeg' : asset.format}`,
    };
  }

  async cleanup(limit: number) {
    const batch = Math.min(20, Math.max(1, limit));
    await this.drizzle.db.execute(sql`
      update media_assets set state='queued',parent_id=null,available_until=clock_timestamp()+interval '1 hour'
      where id in (
        select a.id from media_assets a join stories s on s.id=a.parent_id
        where a.purpose='story' and a.state='attached' and a.owner_id=s.author_id
          and a.storage_key=s.storage_key
          and a.storage_key='orange-social/managed/'||a.owner_id::text||'/'||a.id::text
          and (s.deleted_at is not null or s.expires_at<=clock_timestamp())
        order by s.expires_at limit ${batch} for update of a skip locked
      )`);
    const rows = await this.drizzle.db.execute<Asset>(sql`
      update media_assets set state='deleting',attempts=attempts+1,lease_until=clock_timestamp()+interval '10 minutes'
      where id in (select a.id from media_assets a
        where a.purpose='story' and a.type='image' and a.parent_id is null and a.attempts<3
        and a.storage_key='orange-social/managed/'||a.owner_id::text||'/'||a.id::text
        and a.available_until<clock_timestamp() and (a.state in ('uploaded','queued','uploading','error')
          or (a.state='deleting' and a.lease_until<clock_timestamp()))
        and not exists(select 1 from stories s where s.storage_key=a.storage_key and s.deleted_at is null and s.expires_at>clock_timestamp())
        order by a.available_until limit ${batch} for update skip locked)
      returning id,storage_key as "storageKey"`);
    let failed = 0;
    for (const row of rows) {
      try {
        await this.cloud.destroyManaged(row.storageKey, 'image');
      } catch {
        failed++;
        await this.drizzle.db.execute(
          sql`update media_assets set state='error',available_until=clock_timestamp()+interval '5 minutes' where id=${row.id} and state='deleting'`,
        );
        continue;
      }
      await this.drizzle.db.execute(
        sql`update media_assets set state='deleted',provider_url=null,lease_until=null where id=${row.id} and state='deleting'`,
      );
    }
    return { claimed: rows.length, failed };
  }
}
