/* eslint @typescript-eslint/no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] -- Skeleton signatures intentionally retain unused parameters. */
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  NotImplementedException,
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
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { CursorPaginationDto } from '../../../common/dto/cursor-pagination.dto';
import type { Page } from '../../../common/types/page';
import { DrizzleService } from '../../../database/drizzle.service';
import {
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
  PostPrivacy,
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
>;
type PostWithAuthor = {
  post: typeof posts.$inferSelect;
  author: PostRecord['author'];
  currentUserReaction: PostReaction | null;
};

@Injectable()
export class PostsRepository {
  constructor(private readonly drizzle: DrizzleService) {}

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

  private buildVisibilityPredicate(viewerId: string) {
    return and(
      isNull(posts.groupId),
      isNull(posts.deletedAt),
      isNull(users.deletedAt),
      or(
        eq(posts.authorId, viewerId),
        eq(posts.privacy, 'public'),
        and(eq(posts.privacy, 'friends'), this.friendshipPredicate(viewerId)),
      ),
    );
  }

  private viewerReaction(viewerId: string) {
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
    privacy: PostPrivacy,
  ): Promise<PostRecord> {
    return this.drizzle.db.transaction(async (tx) => {
      const [author] = await tx
        .select(AUTHOR_COLUMNS)
        .from(users)
        .where(and(eq(users.id, authorId), isNull(users.deletedAt)))
        .for('share');
      if (!author) throw new NotFoundException('Không tìm thấy tác giả.');

      const [post] = await tx
        .insert(posts)
        .values({ authorId, content, privacy })
        .returning();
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
    return this.listAuthorPosts(userId, query, 'own', userId);
  }

  async listPublicByAuthor(
    authorId: string,
    query: CursorPaginationDto,
    viewerId: string,
  ): Promise<Page<PostRecord>> {
    const [author] = await this.drizzle.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, authorId), isNull(users.deletedAt)))
      .limit(1);
    if (!author) throw new NotFoundException('Không tìm thấy tác giả.');

    return this.listAuthorPosts(authorId, query, 'public', viewerId);
  }

  private async listAuthorPosts(
    authorId: string,
    { limit, cursor }: CursorPaginationDto,
    scope: 'own' | 'public',
    viewerId: string,
  ): Promise<Page<PostRecord>> {
    const anchor = alias(posts, 'anchor');
    const anchorFilter = cursor
      ? and(
          eq(anchor.id, cursor),
          eq(anchor.authorId, authorId),
          isNull(anchor.groupId),
          scope === 'public' ? eq(anchor.privacy, 'public') : undefined,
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
          eq(posts.authorId, authorId),
          isNull(posts.groupId),
          isNull(posts.deletedAt),
          isNull(users.deletedAt),
          scope === 'public' ? eq(posts.privacy, 'public') : undefined,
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

  private async attachMedia(
    page: PostWithAuthor[],
    db: DrizzleService['db'] | DatabaseTransaction = this.drizzle.db,
  ): Promise<PostRecord[]> {
    const attachments = page.length
      ? await db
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
    viewerId: string,
    postId: string,
    db: DrizzleService['db'] | DatabaseTransaction = this.drizzle.db,
  ): Promise<PostRecord | undefined> {
    const rows = await db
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
    const [post] = await this.attachMedia(rows, db);
    return post;
  }

  private ownedPersonalPost(userId: string, postId: string) {
    return and(
      eq(posts.id, postId),
      eq(posts.authorId, userId),
      isNull(posts.groupId),
      exists(
        this.drizzle.db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, userId), isNull(users.deletedAt))),
      ),
    );
  }

  async updateOwnPost(
    userId: string,
    postId: string,
    { content, privacy }: { content?: string; privacy?: PostPrivacy },
  ): Promise<PostRecord> {
    return this.drizzle.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(posts)
        .set({
          content: content === '' ? null : content,
          privacy,
          updatedAt: sql`now()`,
        })
        .where(
          and(this.ownedPersonalPost(userId, postId), isNull(posts.deletedAt)),
        )
        .returning({ id: posts.id });
      if (!updated) throw new NotFoundException('Không tìm thấy bài viết.');
      const post = await this.findVisiblePost(userId, postId, tx);
      if (!post) throw new NotFoundException('Không tìm thấy bài viết.');
      if (!post.content && !post.media.length) {
        throw new BadRequestException('Bài viết phải có nội dung hoặc tệp.');
      }
      return post;
    });
  }

  async softDeleteOwnPost(userId: string, postId: string): Promise<boolean> {
    const [removed] = await this.drizzle.db
      .update(posts)
      .set({ deletedAt: sql`coalesce(${posts.deletedAt}, now())` })
      .where(this.ownedPersonalPost(userId, postId))
      .returning({ id: posts.id });
    return Boolean(removed);
  }

  listVisibleByIds(_viewerId: string, _ids: string[]): Promise<PostRecord[]> {
    throw new NotImplementedException(
      'Visible post batch query is not implemented.',
    );
  }

  async listFriendsFeed(
    viewerId: string,
    { limit, after }: FriendsFeedPageInput,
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
          this.friendshipPredicate(viewerId),
          isNull(posts.groupId),
          isNull(posts.deletedAt),
          isNull(users.deletedAt),
          inArray(posts.privacy, ['public', 'friends']),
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
