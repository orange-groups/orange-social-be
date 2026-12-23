import { ManagedMediaService } from '../../media/managed-media.service';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { UpdatePostDto } from '../dto/update-post.dto';
import type { CheckFeedPostsDto } from '../dto/check-posts.dto';
import type { CursorPaginationDto } from '../../../common/dto/cursor-pagination.dto';
import type { Page } from '../../../common/types/page';
import { checkWriteRate } from '../../../common/utils/write-rate';
import { DrizzleService } from '../../../database/drizzle.service';
import { notBlocked } from '../../../database/not-blocked';
import {
  follows,
  friendships,
  postMedia,
  postReactions,
  posts,
  users,
} from '../../../database/schema';
import type { DatabaseTransaction } from '../../../database/types/transaction';
import type {
  FriendsFeedPage,
  FriendsFeedPageInput,
  PostAttachment,
  PostReaction,
  PostRecord,
} from '../types/post.types';

const AUTHOR_COLUMNS = {
  id: users.id,
  username: users.username,
  fullName: users.fullName,
  avatarUrl: users.avatarUrl,
};

const MEDIA_COLUMNS = {
  id: postMedia.id,
  type: postMedia.type,
  url: postMedia.url,
};

type NewPostMedia = Pick<
  typeof postMedia.$inferInsert,
  'type' | 'url' | 'storageKey'
> & { id?: string };
type PostWithAuthor = {
  post: typeof posts.$inferSelect;
  author: PostRecord['author'];
  currentUserReaction: PostReaction | null;
};

@Injectable()
export class PostsRepository {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly managed: ManagedMediaService,
  ) {}

  private friendshipPredicate(viewerId: string) {
    return exists(
      this.drizzle.db
        .select({ id: friendships.friendId })
        .from(friendships)
        .where(
          and(
            eq(friendships.userId, viewerId),
            eq(friendships.friendId, posts.authorId),
          ),
        ),
    );
  }

  buildVisibilityPredicate(viewerId: string | null) {
    return and(
      isNull(posts.groupId),
      isNull(posts.deletedAt),
      isNull(users.deletedAt),
      viewerId ? notBlocked(viewerId, posts.authorId) : undefined,
      viewerId === null
        ? eq(posts.privacy, 'public')
        : or(
            eq(posts.authorId, viewerId),
            eq(posts.privacy, 'public'),
            and(
              eq(posts.privacy, 'friends'),
              this.friendshipPredicate(viewerId),
            ),
          ),
    );
  }

  private viewerReaction(viewerId: string | null) {
    if (viewerId === null) return sql`false`;
    return and(
      eq(postReactions.postId, posts.id),
      eq(postReactions.userId, viewerId),
    );
  }

  async lockVisiblePost(
    tx: DatabaseTransaction,
    viewerId: string,
    postId: string,
    lock: 'update' | 'share',
  ) {
    const [initial] = await tx
      .select({ authorId: posts.authorId })
      .from(posts)
      .where(eq(posts.id, postId));
    if (!initial) return undefined;
    // Same ordered row locks as FriendsRepository.lockPair, BEFORE post locks.
    const pair = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          inArray(users.id, [viewerId, initial.authorId]),
          isNull(users.deletedAt),
        ),
      )
      .orderBy(asc(users.id))
      .for('no key update');
    if (
      pair.length !== new Set([viewerId.toLowerCase(), initial.authorId]).size
    )
      return undefined;
    const [post] = await tx
      .select({
        id: posts.id,
        authorId: posts.authorId,
        reactionCount: posts.reactionCount,
        commentCount: posts.commentCount,
      })
      .from(posts)
      .innerJoin(users, eq(posts.authorId, users.id))
      .where(and(eq(posts.id, postId), this.buildVisibilityPredicate(viewerId)))
      .for(lock, { of: posts });
    return post;
  }

  async insertPost(
    authorId: string,
    content: string | null,
    files: NewPostMedia[],
    privacy: 'public' | 'friends' | 'only_me' = 'public',
    assetIds: string[] = [],
    requestId?: string,
    fingerprint?: string,
  ): Promise<PostRecord> {
    return this.drizzle.db.transaction(async (tx) => {
      const [author] = await tx
        .select(AUTHOR_COLUMNS)
        .from(users)
        .where(and(eq(users.id, authorId), isNull(users.deletedAt)))
        .for('no key update');
      if (!author) throw new NotFoundException('Không tìm thấy tác giả.');

      if (requestId) {
        const [existing] = await tx
          .select()
          .from(posts)
          .where(eq(posts.id, requestId));
        if (existing) {
          if (
            existing.authorId !== authorId ||
            existing.createFingerprint !== fingerprint ||
            existing.deletedAt
          )
            throw new ConflictException('Mã đăng bài đã được dùng.');
          const media = await tx
            .select(MEDIA_COLUMNS)
            .from(postMedia)
            .where(eq(postMedia.postId, existing.id))
            .orderBy(asc(postMedia.position));
          return { ...existing, author, media };
        }
      }
      await checkWriteRate(tx, 'post', authorId, content);
      const [post] = await tx
        .insert(posts)
        .values({
          id: requestId,
          authorId,
          content,
          privacy,
          createFingerprint: fingerprint,
        })
        .returning();
      const ids = [
        ...files.flatMap((file) => (file.id ? [file.id] : [])),
        ...assetIds,
      ].map((id) => id.toLowerCase());
      if (new Set(ids).size !== ids.length)
        throw new BadRequestException('Asset bị lặp.');
      const claimed = new Map<
        string,
        Awaited<ReturnType<ManagedMediaService['claim']>>
      >();
      // Acquire asset locks in global ID order, but preserve the requested display order.
      for (const id of [...ids].sort())
        claimed.set(
          id,
          await this.managed.claim(tx, authorId, id, 'post', post.id),
        );
      const fromAsset = (id: string): NewPostMedia => {
        const asset = claimed.get(id.toLowerCase());
        if (!asset) throw new BadRequestException('Asset không khả dụng.');
        return {
          id: asset.id,
          type: asset.type,
          url: `/media/assets/${asset.id}/content`,
          storageKey: asset.storageKey,
        };
      };
      files = [
        ...files.map((file) => (file.id ? fromAsset(file.id) : file)),
        ...assetIds.map(fromAsset),
      ];
      if (
        files.length > 5 ||
        files.filter((f) => f.type === 'image').length > 4 ||
        files.filter((f) => f.type === 'video').length > 1
      )
        throw new BadRequestException('Tối đa 4 ảnh + 1 video.');
      const assets = files.length
        ? await tx
            .select({
              bytes: sql<number>`sum(${sql.identifier('bytes')})::int`,
            })
            .from(sql`media_assets`)
            .where(
              inArray(
                sql`id`,
                files.flatMap((f) => (f.id ? [f.id] : [])),
              ),
            )
        : [];
      if ((assets[0]?.bytes ?? 0) > 20 * 1024 * 1024)
        throw new BadRequestException('Tổng media tối đa 20 MiB.');
      const media = files.length
        ? await tx
            .insert(postMedia)
            .values(
              files.map((file, position) => ({
                ...file,
                postId: post.id,
                position,
              })),
            )
            .returning({ ...MEDIA_COLUMNS, position: postMedia.position })
        : [];
      return {
        ...post,
        author,
        media: media
          .sort((a, b) => a.position - b.position)
          .map(({ id, type, url }) => ({ id, type, url })),
      };
    });
  }

  listOwnPosts(
    userId: string,
    query: CursorPaginationDto,
  ): Promise<Page<PostRecord>> {
    return this.listLatestPosts(userId, query, userId);
  }

  async listPublicByAuthor(
    authorId: string,
    query: CursorPaginationDto,
    viewerId: string,
  ): Promise<Page<PostRecord>> {
    const [author] = await this.drizzle.db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, authorId),
          isNull(users.deletedAt),
          notBlocked(viewerId, users.id),
        ),
      )
      .limit(1);
    if (!author) throw new NotFoundException('Không tìm thấy tác giả.');

    return this.listLatestPosts(viewerId, query, authorId);
  }

  listPublicPosts(query: CursorPaginationDto, authorId?: string) {
    return this.listLatestPosts(null, query, authorId);
  }

  private async listLatestPosts(
    viewerId: string | null,
    { limit, cursor }: CursorPaginationDto,
    authorId?: string,
  ): Promise<Page<PostRecord>> {
    const anchor = alias(posts, 'anchor');
    const anchorFilter = cursor
      ? and(
          eq(anchor.id, cursor),
          authorId ? eq(anchor.authorId, authorId) : undefined,
          isNull(anchor.groupId),
          viewerId === null
            ? and(eq(anchor.privacy, 'public'), isNull(anchor.deletedAt))
            : undefined,
        )
      : undefined;
    const rows = await this.drizzle.db
      .select({
        post: posts,
        author: AUTHOR_COLUMNS,
        currentUserReaction: postReactions.type,
      })
      .from(posts)
      .innerJoin(users, eq(posts.authorId, users.id))
      .leftJoin(postReactions, this.viewerReaction(viewerId))
      .where(
        and(
          authorId ? eq(posts.authorId, authorId) : undefined,
          this.buildVisibilityPredicate(viewerId),
          anchorFilter
            ? sql`(${posts.createdAt}, ${posts.id}) < (
                select ${anchor.createdAt}, ${anchor.id} from ${posts} as ${sql.identifier('anchor')}
                where ${anchorFilter}
              )`
            : undefined,
        ),
      )
      .orderBy(desc(posts.createdAt), desc(posts.id))
      .limit(limit + 1);

    const page = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    return {
      items: await this.attachMedia(page),
      hasMore,
      nextCursor: hasMore ? (page.at(-1)?.post.id ?? null) : null,
    };
  }

  private async attachMedia(page: PostWithAuthor[]): Promise<PostRecord[]> {
    const attachments = page.length
      ? await this.drizzle.db
          .select({ ...MEDIA_COLUMNS, postId: postMedia.postId })
          .from(postMedia)
          .where(
            inArray(
              postMedia.postId,
              page.map(({ post }) => post.id),
            ),
          )
          .orderBy(asc(postMedia.position))
      : [];
    const byPost = new Map<string, PostAttachment[]>();
    for (const { postId, ...media } of attachments) {
      const items = byPost.get(postId) ?? [];
      items.push(media);
      byPost.set(postId, items);
    }
    return page.map(({ post, author, currentUserReaction }) => ({
      ...post,
      author,
      currentUserReaction,
      media: byPost.get(post.id) ?? [],
    }));
  }

  async findVisiblePost(
    viewerId: string | null,
    postId: string,
  ): Promise<PostRecord | undefined> {
    const rows = await this.drizzle.db
      .select({
        post: posts,
        author: AUTHOR_COLUMNS,
        currentUserReaction: postReactions.type,
      })
      .from(posts)
      .innerJoin(users, eq(posts.authorId, users.id))
      .leftJoin(postReactions, this.viewerReaction(viewerId))
      .where(
        and(eq(posts.id, postId), this.buildVisibilityPredicate(viewerId)),
      );
    const [post] = await this.attachMedia(rows);
    return post;
  }

  async updateOwnPost(userId: string, postId: string, dto: UpdatePostDto) {
    await this.drizzle.db.transaction(async (tx) => {
      const post = await this.lockVisiblePost(tx, userId, postId, 'update');
      if (!post || post.authorId !== userId.toLowerCase())
        throw new NotFoundException('Không tìm thấy bài viết.');
      const [current] = await tx
        .select()
        .from(posts)
        .where(eq(posts.id, postId));
      if (current.revision !== dto.revision)
        throw new ConflictException('Bài viết đã thay đổi. Vui lòng tải lại.');
      if (
        dto.content === undefined &&
        dto.privacy === undefined &&
        dto.mediaIds === undefined &&
        dto.assetIds === undefined &&
        dto.mediaOrder === undefined
      )
        throw new BadRequestException('Không có thay đổi.');
      const media = await tx
        .select()
        .from(postMedia)
        .where(eq(postMedia.postId, postId));
      const retained =
        dto.mediaIds === undefined
          ? media
          : media.filter((m) => dto.mediaIds?.includes(m.id));
      if (dto.mediaIds?.some((id) => !media.some((m) => m.id === id)))
        throw new BadRequestException('Media không thuộc bài.');
      const additions = [] as typeof media;
      for (const id of [...(dto.assetIds ?? [])].sort()) {
        const asset = await this.managed.claim(tx, userId, id, 'post', postId);
        if (media.some((m) => m.id === id))
          throw new BadRequestException('Asset đã gắn.');
        additions.push({
          id,
          type: asset.type,
          url: `/media/assets/${id}/content`,
          storageKey: asset.storageKey,
          postId,
          position: 0,
          createdAt: new Date(),
        });
      }
      if (
        additions.length &&
        retained.some((m) => !m.url.startsWith('/media/assets/'))
      )
        throw new ConflictException(
          'Không xác minh được dung lượng media cũ. Vui lòng tải lại media qua luồng quản lý.',
        );
      const desired = [...retained, ...additions];
      const order = dto.mediaOrder ?? [
        ...(dto.mediaIds ?? retained.map((m) => m.id)),
        ...(dto.assetIds ?? []),
      ];
      if (
        order.length !== desired.length ||
        new Set(order).size !== order.length ||
        order.some((id) => !desired.some((m) => m.id === id))
      )
        throw new BadRequestException('Thứ tự media không hợp lệ.');
      const final = order.map(
        (id) => desired.find((m) => m.id === id) as (typeof media)[number],
      );
      if (
        final.length > 5 ||
        final.filter((m) => m.type === 'image').length > 4 ||
        final.filter((m) => m.type === 'video').length > 1
      )
        throw new BadRequestException('Tối đa 4 ảnh và 1 video.');
      const bytes = await tx.execute<{ bytes: number }>(
        sql`select coalesce(sum(bytes),0)::int as bytes from media_assets where ${inArray(
          sql`id`,
          final.map((m) => m.id),
        )}`,
      );
      if (bytes[0].bytes > 20 * 1024 * 1024)
        throw new BadRequestException('Tổng media tối đa 20 MiB.');
      const content =
        dto.content === undefined
          ? current.content
          : dto.content.trim() || null;
      if (!content && !final.length)
        throw new BadRequestException('Bài viết phải có nội dung hoặc media.');
      if (
        (dto.privacy ?? current.privacy) !== 'public' &&
        final.some((m) => !m.url.startsWith('/media/assets/'))
      )
        throw new ConflictException(
          'Media public cũ cần tải lại qua luồng bảo vệ.',
        );
      if (
        dto.mediaIds !== undefined ||
        dto.assetIds !== undefined ||
        dto.mediaOrder !== undefined
      ) {
        await tx.delete(postMedia).where(eq(postMedia.postId, postId));
        if (final.length)
          await tx
            .insert(postMedia)
            .values(final.map((m, position) => ({ ...m, position })));
        await this.managed.detach(
          tx,
          media
            .filter((m) => !retained.some((r) => r.id === m.id))
            .map((m) => m.id),
        );
      }
      await tx
        .update(posts)
        .set({
          content,
          privacy: dto.privacy ?? current.privacy,
          revision: current.revision + 1,
          updatedAt: new Date(),
        })
        .where(eq(posts.id, postId));
    });
  }

  async softDeleteOwnPost(userId: string, postId: string): Promise<boolean> {
    return this.drizzle.db.transaction(async (tx) => {
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId))
        .for('no key update');
      const [post] = await tx
        .select()
        .from(posts)
        .where(
          and(
            eq(posts.id, postId),
            eq(posts.authorId, userId),
            isNull(posts.groupId),
          ),
        )
        .for('update');
      if (!post) return false;
      if (!post.deletedAt) {
        const media = await tx
          .delete(postMedia)
          .where(eq(postMedia.postId, postId))
          .returning({ id: postMedia.id });
        await this.managed.detach(
          tx,
          media.map((m) => m.id),
        );
        await tx
          .update(posts)
          .set({
            deletedAt: new Date(),
            revision: post.revision + 1,
            updatedAt: new Date(),
          })
          .where(eq(posts.id, postId));
      }
      return true;
    });
  }

  private feedPredicate(
    viewerId: string | null,
    feed?: CheckFeedPostsDto['feed'],
  ) {
    if (viewerId === null) return undefined;
    if (feed === 'friends') return this.friendshipPredicate(viewerId);
    if (feed === 'following') {
      return and(
        this.followingPredicate(viewerId),
        eq(posts.privacy, 'public'),
      );
    }
    return sql`NOT EXISTS (SELECT 1 FROM feed_hidden_posts h
          WHERE h.user_id = ${viewerId}::uuid AND h.post_id = ${posts.id})`;
  }

  async checkFeedPosts(
    viewerId: string | null,
    known: ReadonlyMap<string, number>,
    feed?: CheckFeedPostsDto['feed'],
  ) {
    const scope = this.feedPredicate(viewerId, feed);
    const rows = await this.drizzle.db
      .select({
        id: posts.id,
        revision: posts.revision,
        reactionCount: posts.reactionCount,
        currentUserReaction: postReactions.type,
        commentCount: posts.commentCount,
      })
      .from(posts)
      .innerJoin(users, eq(users.id, posts.authorId))
      .leftJoin(postReactions, this.viewerReaction(viewerId))
      .where(
        and(
          inArray(posts.id, [...known.keys()]),
          this.buildVisibilityPredicate(viewerId),
          scope,
        ),
      );
    const unchanged = rows.filter((row) => known.get(row.id) === row.revision);
    const changed = rows.filter((row) => known.get(row.id) !== row.revision);
    // Recheck the same audience at hydration in case privacy changed between queries.
    const updated = await this.listVisibleByIds(
      viewerId,
      changed.map((row) => row.id),
      scope,
    );
    return { unchanged, updated };
  }

  async listVisibleByIds(
    viewerId: string | null,
    ids: string[],
    scope?: SQL,
    friendsOnly = false,
  ): Promise<PostRecord[]> {
    if (!ids.length) return [];
    const rows = await this.drizzle.db
      .select({
        post: posts,
        author: AUTHOR_COLUMNS,
        currentUserReaction: postReactions.type,
      })
      .from(posts)
      .innerJoin(users, eq(users.id, posts.authorId))
      .leftJoin(postReactions, this.viewerReaction(viewerId))
      .where(
        and(
          inArray(posts.id, [...new Set(ids)].slice(0, 500)),
          friendsOnly && viewerId
            ? this.friendshipPredicate(viewerId)
            : undefined,
          this.buildVisibilityPredicate(viewerId),
          scope,
        ),
      );
    const byId = new Map(
      (await this.attachMedia(rows)).map((post) => [post.id, post]),
    );
    return [...new Set(ids)].flatMap((id) =>
      byId.has(id) ? [byId.get(id) as PostRecord] : [],
    );
  }

  listFriendsFeed(viewerId: string, query: FriendsFeedPageInput) {
    return this.listLatestFeed(
      viewerId,
      query,
      this.friendshipPredicate(viewerId),
      inArray(posts.privacy, ['public', 'friends']),
    );
  }

  private followingPredicate(viewerId: string) {
    return exists(
      this.drizzle.db
        .select({ id: follows.followingId })
        .from(follows)
        .where(
          and(
            eq(follows.followerId, viewerId),
            eq(follows.followingId, posts.authorId),
          ),
        ),
    );
  }

  listFollowingFeed(viewerId: string, query: FriendsFeedPageInput) {
    return this.listLatestFeed(
      viewerId,
      query,
      this.followingPredicate(viewerId),
      eq(posts.privacy, 'public'),
    );
  }

  private async listLatestFeed(
    viewerId: string,
    { limit, after }: FriendsFeedPageInput,
    audience: SQL,
    privacy: SQL,
  ): Promise<FriendsFeedPage<PostRecord>> {
    const db = this.drizzle.db;
    const rows = await db
      .select({
        post: posts,
        author: AUTHOR_COLUMNS,
        currentUserReaction: postReactions.type,
        // Cursor must preserve PostgreSQL precision when posts share a millisecond.
        cursorTime: sql<string>`to_char(${posts.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(posts)
      .innerJoin(users, eq(posts.authorId, users.id))
      .leftJoin(postReactions, this.viewerReaction(viewerId))
      .where(
        and(
          audience,
          notBlocked(viewerId, posts.authorId),
          isNull(posts.groupId),
          isNull(posts.deletedAt),
          isNull(users.deletedAt),
          privacy,
          after
            ? sql`(${posts.createdAt}, ${posts.id}) < (${after.createdAt}::timestamptz, ${after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(posts.createdAt), desc(posts.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: await this.attachMedia(page),
      next:
        rows.length > limit && last
          ? { id: last.post.id, createdAt: last.cursorTime }
          : null,
    };
  }
}
