import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { checkWriteRate } from '../../common/utils/write-rate';
import { DrizzleService } from '../../database/drizzle.service';
import { notBlocked } from '../../database/not-blocked';
import { comments, posts, users } from '../../database/schema';
import type { DatabaseTransaction } from '../../database/types/transaction';
import { NotificationsService } from '../notifications/notifications.service';
import { PostsService } from '../posts/posts.service';
import type {
  CreatePostCommentDto,
  ListPostCommentsDto,
  UpdatePostCommentDto,
} from './dto/post-comment.dto';

const AUTHOR = {
  id: users.id,
  username: users.username,
  fullName: users.fullName,
  avatarUrl: users.avatarUrl,
};
type CommentRow = typeof comments.$inferSelect;
@Injectable()
export class CommentsService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly postsService: PostsService,
    private readonly notifications: NotificationsService,
  ) {}

  private async responses(
    tx: DatabaseTransaction,
    rows: CommentRow[],
    viewer: string,
    postOwner: string,
  ) {
    if (!rows.length) return [];
    const targetIds = [
      ...new Set(rows.flatMap((row) => (row.replyToId ? [row.replyToId] : []))),
    ];
    const targets = targetIds.length
      ? await tx
          .select()
          .from(comments)
          .where(
            and(inArray(comments.id, targetIds), isNull(comments.deletedAt)),
          )
      : [];
    const authorIds = [
      ...new Set([
        ...rows.map((row) => row.authorId),
        ...targets.map((row) => row.authorId),
      ]),
    ];
    const authors = await tx
      .select(AUTHOR)
      .from(users)
      .where(
        and(
          inArray(users.id, authorIds),
          isNull(users.deletedAt),
          notBlocked(viewer, users.id),
        ),
      );
    const authorMap = new Map(authors.map((author) => [author.id, author]));
    const targetMap = new Map(
      targets.map((target) => [
        target.id,
        authorMap.get(target.authorId) ?? null,
      ]),
    );
    const counts = await tx
      .select({ id: comments.parentId, value: sql<number>`count(*)::int` })
      .from(comments)
      .where(
        and(
          inArray(
            comments.parentId,
            rows.map((row) => row.id),
          ),
          isNull(comments.deletedAt),
          notBlocked(viewer, comments.authorId),
        ),
      )
      .groupBy(comments.parentId);
    const countMap = new Map(counts.map((count) => [count.id, count.value]));
    return rows.map((row) => {
      const author = authorMap.get(row.authorId);
      const deleted = !!row.deletedAt || !author;
      return {
        id: row.id,
        author: deleted ? null : author,
        content: deleted ? null : row.content,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        revision: row.revision,
        parentId: row.parentId,
        replyToId: row.replyToId,
        replyTo: row.replyToId ? (targetMap.get(row.replyToId) ?? null) : null,
        deleted,
        replyCount: countMap.get(row.id) ?? 0,
        permissions: {
          canEdit: !deleted && row.authorId === viewer,
          canDelete:
            !deleted && (row.authorId === viewer || postOwner === viewer),
        },
      };
    });
  }
  private async response(
    tx: DatabaseTransaction,
    row: CommentRow,
    viewer: string,
    postOwner: string,
  ) {
    return (await this.responses(tx, [row], viewer, postOwner))[0];
  }

  async list(
    userId: string,
    postId: string,
    query: ListPostCommentsDto,
    rootId?: string,
  ) {
    return this.drizzle.db.transaction(async (tx) => {
      const post = await this.postsService.lockVisiblePost(
        tx,
        userId,
        postId,
        'share',
      );
      if (rootId) {
        const [root] = await tx
          .select()
          .from(comments)
          .where(
            and(
              eq(comments.id, rootId),
              eq(comments.postId, postId),
              isNull(comments.parentId),
              notBlocked(userId, comments.authorId),
            ),
          );
        if (!root) throw new NotFoundException('Không tìm thấy thread.');
      }
      const anchor = alias(comments, 'anchor');
      if (query.cursor) {
        const [valid] = await tx
          .select({ id: comments.id })
          .from(comments)
          .where(
            and(
              eq(comments.id, query.cursor),
              eq(comments.postId, postId),
              rootId
                ? eq(comments.parentId, rootId)
                : isNull(comments.parentId),
            ),
          );
        if (!valid) throw new ConflictException('Cursor không thuộc thread.');
      }
      const rows = await tx
        .select()
        .from(comments)
        .where(
          and(
            eq(comments.postId, postId),
            notBlocked(userId, comments.authorId),
            rootId ? eq(comments.parentId, rootId) : isNull(comments.parentId),
            rootId
              ? isNull(comments.deletedAt)
              : or(
                  isNull(comments.deletedAt),
                  sql`exists (select 1 from comments child where child.parent_id = ${comments.id} and child.deleted_at is null and ${notBlocked(userId, sql`child.author_id`)})`,
                ),
            query.cursor
              ? sql`(${comments.createdAt},${comments.id}) ${rootId ? sql`>` : sql`<`} (select ${anchor.createdAt},${anchor.id} from ${comments} as ${sql.identifier('anchor')} where ${anchor.id}=${query.cursor})`
              : undefined,
          ),
        )
        .orderBy(
          rootId ? asc(comments.createdAt) : desc(comments.createdAt),
          rootId ? asc(comments.id) : desc(comments.id),
        )
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      return {
        items: await this.responses(tx, page, userId, post.authorId),
        hasMore: rows.length > query.limit,
        nextCursor:
          rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  async create(userId: string, postId: string, dto: CreatePostCommentDto) {
    const result = await this.drizzle.db.transaction(async (tx) => {
      const post = await this.postsService.lockVisiblePost(tx, userId, postId);
      const [existing] = await tx
        .select()
        .from(comments)
        .where(eq(comments.id, dto.requestId));
      if (existing) {
        if (
          existing.authorId !== userId ||
          existing.postId !== postId ||
          existing.content !== dto.content ||
          (existing.replyToId ?? null) !== (dto.replyToId ?? null) ||
          existing.deletedAt
        )
          throw new ConflictException('Mã yêu cầu đã được dùng.');
        return {
          comment: await this.response(tx, existing, userId, post.authorId),
          commentCount: post.commentCount,
          notifications: [],
        };
      }
      let root: CommentRow | undefined;
      let target: CommentRow | undefined;
      if (dto.replyToId) {
        [target] = await tx
          .select()
          .from(comments)
          .where(
            and(
              eq(comments.id, dto.replyToId),
              eq(comments.postId, postId),
              isNull(comments.deletedAt),
              notBlocked(userId, comments.authorId),
            ),
          );
        if (!target)
          throw new ConflictException('Bình luận đích không còn khả dụng.');
        if (target.parentId)
          [root] = await tx
            .select()
            .from(comments)
            .where(
              and(
                eq(comments.id, target.parentId),
                eq(comments.postId, postId),
                isNull(comments.deletedAt),
                notBlocked(userId, comments.authorId),
              ),
            );
        else root = target;
        if (!root || root.parentId)
          throw new ConflictException('Thread không còn nhận trả lời.');
      }
      await checkWriteRate(tx, 'comment', userId, dto.content);
      const [inserted] = await tx
        .insert(comments)
        .values({
          id: dto.requestId,
          postId,
          authorId: userId,
          content: dto.content,
          parentId: root?.id ?? null,
          rootId: root?.id ?? null,
          depth: root ? 1 : 0,
          replyToId: target?.id ?? null,
        })
        .onConflictDoNothing()
        .returning();
      if (!inserted) throw new ConflictException('Mã yêu cầu đã được dùng.');
      const [updated] = await tx
        .update(posts)
        .set({ commentCount: sql`${posts.commentCount}+1` })
        .where(eq(posts.id, postId))
        .returning({ commentCount: posts.commentCount });
      const recipients = [
        ...new Set([post.authorId, ...(target ? [target.authorId] : [])]),
      ].filter((id) => id !== userId);
      const notifications = [] as {
        recipient: string;
        notification: Awaited<
          ReturnType<
            NotificationsService['createPostNotificationInTransaction']
          >
        >;
      }[];
      for (const recipient of recipients)
        notifications.push({
          recipient,
          notification:
            await this.notifications.createPostNotificationInTransaction(tx, {
              postId,
              authorId: recipient,
              actorId: userId,
              actionId: inserted.id,
              type: 'post_commented',
            }),
        });
      return {
        comment: await this.response(tx, inserted, userId, post.authorId),
        commentCount: updated.commentCount,
        notifications,
      };
    });
    for (const item of result.notifications)
      this.notifications.publishCreated(item.recipient, item.notification);
    return { comment: result.comment, commentCount: result.commentCount };
  }

  async update(
    userId: string,
    postId: string,
    id: string,
    dto: UpdatePostCommentDto,
  ) {
    return this.drizzle.db.transaction(async (tx) => {
      const post = await this.postsService.lockVisiblePost(tx, userId, postId);
      const [row] = await tx
        .select()
        .from(comments)
        .where(
          and(
            eq(comments.id, id),
            eq(comments.postId, postId),
            eq(comments.authorId, userId),
            isNull(comments.deletedAt),
          ),
        )
        .for('update');
      if (!row) throw new NotFoundException('Không tìm thấy bình luận.');
      if (row.revision !== dto.revision)
        throw new ConflictException('Bình luận đã thay đổi.');
      const [updated] = await tx
        .update(comments)
        .set({
          content: dto.content,
          revision: row.revision + 1,
          updatedAt: new Date(),
        })
        .where(eq(comments.id, id))
        .returning();
      return {
        comment: await this.response(tx, updated, userId, post.authorId),
        commentCount: post.commentCount,
      };
    });
  }
  async remove(userId: string, postId: string, id: string) {
    return this.drizzle.db.transaction(async (tx) => {
      const post = await this.postsService.lockVisiblePost(tx, userId, postId);
      const [row] = await tx
        .select()
        .from(comments)
        .where(and(eq(comments.id, id), eq(comments.postId, postId)))
        .for('update');
      if (!row || (row.authorId !== userId && post.authorId !== userId))
        throw new NotFoundException('Không tìm thấy bình luận.');
      let commentCount = post.commentCount;
      if (!row.deletedAt) {
        await tx
          .update(comments)
          .set({
            content: '',
            deletedAt: new Date(),
            updatedAt: new Date(),
            revision: row.revision + 1,
          })
          .where(eq(comments.id, id));
        const [updated] = await tx
          .update(posts)
          .set({ commentCount: sql`greatest(0,${posts.commentCount}-1)` })
          .where(eq(posts.id, postId))
          .returning({ commentCount: posts.commentCount });
        commentCount = updated.commentCount;
      }
      return { id, deleted: true, commentCount };
    });
  }
}
