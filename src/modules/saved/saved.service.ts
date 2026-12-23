import { ConflictException, Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DrizzleService } from '../../database/drizzle.service';
import { notBlocked } from '../../database/not-blocked';
import { savedPosts } from '../../database/schema';
import { PostsService } from '../posts/posts.service';
import type { ListSavedDto } from './saved.dto';
@Injectable()
export class SavedService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly posts: PostsService,
  ) {}
  async state(userId: string, postId: string) {
    const [row] = await this.drizzle.db
      .select({ postId: savedPosts.postId })
      .from(savedPosts)
      .where(and(eq(savedPosts.userId, userId), eq(savedPosts.postId, postId)));
    return { postId, saved: !!row };
  }
  async save(userId: string, postId: string) {
    await this.drizzle.db.transaction(async (tx) => {
      await this.posts.lockVisiblePost(tx, userId, postId);
      await tx
        .insert(savedPosts)
        .values({ userId, postId })
        .onConflictDoNothing();
    });
    return { postId, saved: true };
  }
  async remove(userId: string, postId: string) {
    await this.drizzle.db
      .delete(savedPosts)
      .where(and(eq(savedPosts.userId, userId), eq(savedPosts.postId, postId)));
    return { postId, saved: false };
  }
  async list(userId: string, query: ListSavedDto) {
    const db = this.drizzle.db;
    const [anchor] = query.cursor
      ? await db
          .select()
          .from(savedPosts)
          .where(
            and(
              eq(savedPosts.userId, userId),
              eq(savedPosts.postId, query.cursor),
            ),
          )
      : [];
    if (query.cursor && !anchor)
      throw new ConflictException('Danh sách đã thay đổi. Vui lòng tải lại.');
    const rows = await db
      .select()
      .from(savedPosts)
      .where(
        and(
          eq(savedPosts.userId, userId),
          anchor
            ? sql`(${savedPosts.createdAt},${savedPosts.postId}) < (select created_at,post_id from saved_posts where user_id=${userId}::uuid and post_id=${query.cursor}::uuid)`
            : undefined,
          query.q || query.filter
            ? sql`exists (select 1 from posts p join users u on u.id=p.author_id
                where p.id=${savedPosts.postId} and p.deleted_at is null
                  and p.group_id is null and u.deleted_at is null
                  and ${notBlocked(userId, sql`p.author_id`)}
                  and (p.author_id=${userId}::uuid or p.privacy='public' or (p.privacy='friends'
                    and exists(select 1 from friendships f where f.user_id=${userId}::uuid and f.friend_id=p.author_id)))
                  ${query.q ? sql`and (strpos(lower(coalesce(p.content,'')),lower(${query.q}))>0 or strpos(lower(u.full_name),lower(${query.q}))>0 or strpos(lower(u.username),lower(${query.q}))>0)` : sql``}
                  ${query.filter ? sql`and exists(select 1 from post_media m where m.post_id=p.id and (p.privacy='public' or m.url like '/media/assets/%')) = ${query.filter === 'media'}` : sql``}
              )`
            : undefined,
        ),
      )
      .orderBy(desc(savedPosts.createdAt), desc(savedPosts.postId))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    const visible = new Map(
      (
        await this.posts.listVisibleByIds(
          userId,
          page.map((r) => r.postId),
        )
      ).map((p) => [p.id, p]),
    );
    return {
      items: page
        .filter((row) => (!query.q && !query.filter) || visible.has(row.postId))
        .map((row) => ({
          postId: row.postId,
          savedAt: row.createdAt.toISOString(),
          available: visible.has(row.postId),
          post: visible.get(row.postId) ?? null,
        })),
      hasMore: rows.length > query.limit,
      nextCursor:
        rows.length > query.limit ? (page.at(-1)?.postId ?? null) : null,
    };
  }
}
