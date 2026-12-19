import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DrizzleService } from '../../database/drizzle.service';
import { users } from '../../database/schema';
import type { DatabaseTransaction } from '../../database/types/transaction';
import type { UserSummary } from '../../common/types/user-summary';
import { ManagedMediaService } from '../media/managed-media.service';
import type {
  CreateStoryDto,
  DisplayStoryDto,
  StoryPageDto,
} from './stories.dto';
type Story = {
  id: string;
  author: UserSummary;
  authorId: string;
  caption: string | null;
  audience: 'friends' | 'only_me';
  createdAt: string;
  expiresAt: string;
  mediaUrl: string;
  viewed: boolean;
  createFingerprint: string | null;
};
@Injectable()
export class StoriesService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly media: ManagedMediaService,
  ) {}
  private columns(viewer: string) {
    return sql`s.id, s.author_id as "authorId",
      json_build_object('id',u.id,'username',u.username,'fullName',u.full_name,'avatarUrl',u.avatar_url) as author,
      s.caption, s.privacy as audience, s.created_at as "createdAt", s.expires_at as "expiresAt",
      s.media_url as "mediaUrl", s.create_fingerprint as "createFingerprint",
      exists(select 1 from story_views v where v.story_id=s.id and v.viewer_id=${viewer}::uuid) as viewed`;
  }
  private allowed(viewer: string) {
    return sql`s.deleted_at is null and s.expires_at>clock_timestamp() and u.deleted_at is null
      and (s.author_id=${viewer}::uuid or (s.privacy='friends' and exists(
        select 1 from friendships f where f.user_id=${viewer}::uuid and f.friend_id=s.author_id)))
      and exists(select 1 from media_assets a where a.parent_id=s.id and a.owner_id=s.author_id
        and a.storage_key=s.storage_key and a.state='attached' and a.purpose='story' and a.type='image')`;
  }
  private response(s: Story) {
    return {
      id: s.id,
      author: s.author,
      caption: s.caption,
      audience: s.audience,
      createdAt: new Date(s.createdAt).toISOString(),
      expiresAt: new Date(s.expiresAt).toISOString(),
      mediaUrl: s.mediaUrl,
      viewed: s.viewed,
    };
  }
  private async lock(tx: DatabaseTransaction, viewer: string, id: string) {
    const [initial] = await tx.execute<{ authorId: string }>(
      sql`select author_id as "authorId" from stories where id=${id}::uuid`,
    );
    if (!initial) throw new NotFoundException();
    const pair = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          inArray(users.id, [viewer, initial.authorId]),
          isNull(users.deletedAt),
        ),
      )
      .orderBy(asc(users.id))
      .for('no key update');
    if (pair.length !== new Set([viewer, initial.authorId]).size)
      throw new NotFoundException();
    const [story] = await tx.execute<Story>(
      sql`select ${this.columns(viewer)} from stories s join users u on u.id=s.author_id where s.id=${id}::uuid and ${this.allowed(viewer)} for update of s`,
    );
    if (!story) throw new NotFoundException('Story không còn khả dụng.');
    return story;
  }
  async create(viewer: string, dto: CreateStoryDto) {
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([
          dto.assetId.toLowerCase(),
          dto.caption ?? '',
          dto.audience,
        ]),
      )
      .digest('hex');
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${dto.requestId.toLowerCase()},7154))`,
      );
      const [owner] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, viewer), isNull(users.deletedAt)))
        .for('no key update');
      if (!owner) throw new NotFoundException();
      const [old] = await tx.execute<
        Pick<Story, 'id' | 'authorId' | 'createFingerprint'>
      >(
        sql`select id, author_id as "authorId", create_fingerprint as "createFingerprint"
          from stories where id=${dto.requestId}::uuid`,
      );
      if (old) {
        if (old.authorId !== viewer || old.createFingerprint !== fingerprint)
          throw new ConflictException('Mã đăng story đã dùng.');
        return this.response(await this.lock(tx, viewer, old.id));
      }
      const asset = await this.media.claim(
        tx,
        viewer,
        dto.assetId.toLowerCase(),
        'story',
        dto.requestId.toLowerCase(),
      );
      if (asset.type !== 'image')
        throw new BadRequestException('Story yêu cầu ảnh.');
      const mediaUrl = `/media/assets/${asset.id}/content`;
      await tx.execute(
        sql`insert into stories(id,author_id,type,media_url,storage_key,caption,privacy,created_at,expires_at,create_fingerprint)
          select ${dto.requestId}::uuid,${viewer}::uuid,'image',${mediaUrl},${asset.storageKey},
            ${dto.caption || null},${dto.audience}::privacy,t.created,t.created+interval '24 hours',${fingerprint}
          from (select clock_timestamp() as created) t`,
      );
      return this.response(await this.lock(tx, viewer, dto.requestId));
    });
  }
  async get(viewer: string, id: string) {
    return this.drizzle.db.transaction(async (tx) =>
      this.response(await this.lock(tx, viewer, id)),
    );
  }
  async list(viewer: string, { limit, cursor }: StoryPageDto) {
    if (cursor) {
      const [anchor] = await this.drizzle.db.execute(
        sql`select 1 from stories s join users u on u.id=s.author_id where s.id=${cursor}::uuid and ${this.allowed(viewer)}`,
      );
      if (!anchor) throw new BadRequestException('Mốc story không hợp lệ.');
    }
    const rows = await this.drizzle.db.execute<Story>(
      sql`select ${this.columns(viewer)} from stories s join users u on u.id=s.author_id
        where ${this.allowed(viewer)}
        ${cursor ? sql`and (s.created_at,s.id)<(select created_at,id from stories where id=${cursor}::uuid)` : sql``}
        order by s.created_at desc,s.id desc limit ${limit + 1}`,
    );
    const page = rows.slice(0, limit);
    return {
      items: page.map((s) => this.response(s)),
      hasMore: rows.length > limit,
      nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
  }
  async view(viewer: string, id: string, dto: DisplayStoryDto) {
    if (dto.displayed !== true)
      throw new BadRequestException('Chỉ ghi nhận ảnh đã hiển thị.');
    return this.drizzle.db.transaction(async (tx) => {
      const story = await this.lock(tx, viewer, id);
      if (story.authorId !== viewer) {
        const inserted = await tx.execute(
          sql`insert into story_views(story_id,viewer_id,viewed_at)
            select ${id}::uuid,${viewer}::uuid,clock_timestamp()
            where exists(select 1 from stories where id=${id}::uuid and deleted_at is null and expires_at>clock_timestamp())
            on conflict do nothing returning story_id`,
        );
        if (inserted.length)
          await tx.execute(
            sql`update stories set view_count=view_count+1 where id=${id}::uuid`,
          );
      }
      const [active] = await tx.execute(
        sql`select 1 from stories where id=${id}::uuid and deleted_at is null and expires_at>clock_timestamp()`,
      );
      if (!active) throw new NotFoundException('Story đã hết hạn.');
      return { viewed: true };
    });
  }
  async viewers(viewer: string, id: string, { limit, cursor }: StoryPageDto) {
    return this.drizzle.db.transaction(async (tx) => {
      const story = await this.lock(tx, viewer, id);
      if (story.authorId !== viewer) throw new NotFoundException();
      if (cursor) {
        const [anchor] = await tx.execute(
          sql`select 1 from story_views where story_id=${id}::uuid and viewer_id=${cursor}::uuid`,
        );
        if (!anchor) throw new BadRequestException();
      }
      const rows = await tx.execute<{
        id: string;
        username: string;
        fullName: string;
        avatarUrl: string | null;
        viewedAt: string;
      }>(
        sql`select u.id,u.username,u.full_name as "fullName",u.avatar_url as "avatarUrl",v.viewed_at as "viewedAt"
          from story_views v join users u on u.id=v.viewer_id
          where v.story_id=${id}::uuid and u.deleted_at is null
          ${cursor ? sql`and (v.viewed_at,v.viewer_id)<(select viewed_at,viewer_id from story_views where story_id=${id}::uuid and viewer_id=${cursor}::uuid)` : sql``}
          order by v.viewed_at desc,v.viewer_id desc limit ${limit + 1}`,
      );
      const [count] = await tx.execute<{ total: number }>(
        sql`select count(*)::int as total from story_views v join users u on u.id=v.viewer_id where v.story_id=${id}::uuid and u.deleted_at is null`,
      );
      const page = rows.slice(0, limit);
      return {
        items: page.map((row) => ({
          ...row,
          viewedAt: new Date(row.viewedAt).toISOString(),
        })),
        total: count.total,
        hasMore: rows.length > limit,
        nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }
  async remove(viewer: string, id: string) {
    return this.drizzle.db.transaction(async (tx) => {
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, viewer))
        .for('no key update');
      const [row] = await tx.execute<{
        deletedAt: string | null;
      }>(
        sql`select deleted_at as "deletedAt" from stories where id=${id}::uuid and author_id=${viewer}::uuid for update`,
      );
      if (!row) throw new NotFoundException();
      if (!row.deletedAt) {
        await tx.execute(
          sql`update stories set deleted_at=clock_timestamp() where id=${id}::uuid`,
        );
        const assets = await tx.execute<{ id: string }>(
          sql`select id from media_assets where parent_id=${id}::uuid
            and owner_id=${viewer}::uuid and purpose='story'`,
        );
        await this.media.detach(
          tx,
          assets.map((asset) => asset.id),
        );
      }
      return { id, deleted: true };
    });
  }
}
