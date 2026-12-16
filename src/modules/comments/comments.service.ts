import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Page } from '../../common/types/page';
import { DrizzleService } from '../../database/drizzle.service';
import { comments, posts, users } from '../../database/schema';
import type { DatabaseTransaction } from '../../database/types/transaction';
import { NotificationsService } from '../notifications/notifications.service';
import { PostsService } from '../posts/posts.service';
import type {
  CreatePostCommentDto,
  ListPostCommentsDto,
  PostCommentResponse,
} from './dto/post-comment.dto';

const AUTHOR = {
  id: users.id,
  username: users.username,
  fullName: users.fullName,
  avatarUrl: users.avatarUrl,
};
const COMMENT = {
  id: comments.id,
  content: comments.content,
  createdAt: comments.createdAt,
  updatedAt: comments.updatedAt,
  parentId: comments.parentId,
};

const reply = alias(comments, 'reply');
const replyAuthor = alias(users, 'reply_author');
const replyCount = sql<number>`(
  select count(*)::int from ${comments} as "reply"
  join ${users} as "reply_author" on ${replyAuthor.id} = ${reply.authorId}
  where ${reply.parentId} = ${comments.id} and ${reply.postId} = ${comments.postId}
    and ${reply.deletedAt} is null and ${replyAuthor.deletedAt} is null
)`;

function serializeComment(row: {
  id: string;
  author: PostCommentResponse['author'];
  content: string;
  createdAt: Date;
  updatedAt: Date;
  parentId: string | null;
  replyCount: number;
  deleted: boolean;
}): PostCommentResponse {
  return {
    ...row,
    content: row.deleted ? '' : row.content,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class CommentsService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly postsService: PostsService,
    private readonly notifications: NotificationsService,
  ) {}

  private async requireRoot(
    tx: DatabaseTransaction,
    postId: string,
    parentId: string,
    allowDeleted: boolean,
  ) {
    const [root] = await tx
      .select({ id: comments.id })
      .from(comments)
      .innerJoin(users, eq(comments.authorId, users.id))
      .where(
        and(
          eq(comments.id, parentId),
          eq(comments.postId, postId),
          isNull(comments.parentId),
          isNull(users.deletedAt),
          allowDeleted ? undefined : isNull(comments.deletedAt),
        ),
      );
    if (!root) throw new NotFoundException('Không tìm thấy bình luận.');
  }

  async list(
    userId: string,
    postId: string,
    { limit, cursor, parentId }: ListPostCommentsDto,
  ): Promise<Page<PostCommentResponse> & { commentCount: number }> {
    return this.drizzle.db.transaction(async (tx) => {
      const post = await this.postsService.lockVisiblePost(
        tx,
        userId,
        postId,
        'share',
      );
      if (parentId) await this.requireRoot(tx, postId, parentId, true);
      const anchor = alias(comments, 'anchor');
      const sameThread = parentId
        ? eq(anchor.parentId, parentId)
        : isNull(anchor.parentId);
      const rows = await tx
        .select({
          ...COMMENT,
          author: AUTHOR,
          replyCount,
          deleted: sql<boolean>`${comments.deletedAt} is not null`,
        })
        .from(comments)
        .innerJoin(users, eq(comments.authorId, users.id))
        .where(
          and(
            eq(comments.postId, postId),
            parentId
              ? eq(comments.parentId, parentId)
              : isNull(comments.parentId),
            parentId
              ? isNull(comments.deletedAt)
              : or(isNull(comments.deletedAt), gt(replyCount, 0)),
            isNull(users.deletedAt),
            cursor
              ? sql`(${comments.createdAt}, ${comments.id}) < (
            select ${anchor.createdAt}, ${anchor.id} from ${comments} as ${sql.identifier('anchor')}
            where ${anchor.id} = ${cursor} and ${anchor.postId} = ${postId} and ${sameThread}
          )`
              : undefined,
          ),
        )
        .orderBy(desc(comments.createdAt), desc(comments.id))
        .limit(limit + 1);
      const items = rows.slice(0, limit).map(serializeComment);
      const hasMore = rows.length > limit;
      return {
        items,
        commentCount: post.commentCount,
        hasMore,
        nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
      };
    });
  }

  async create(
    userId: string,
    postId: string,
    { requestId, content, parentId }: CreatePostCommentDto,
  ) {
    const result = await this.drizzle.db.transaction(async (tx) => {
      const post = await this.postsService.lockVisiblePost(tx, userId, postId);
      if (parentId) await this.requireRoot(tx, post.id, parentId, false);
      const [author] = await tx
        .select(AUTHOR)
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deletedAt)));
      if (!author) throw new NotFoundException('Không tìm thấy người dùng.');

      const [inserted] = await tx
        .insert(comments)
        .values({
          id: requestId,
          postId: post.id,
          authorId: userId,
          content,
          parentId,
          rootId: parentId,
          depth: parentId ? 1 : 0,
        })
        .onConflictDoNothing({ target: comments.id })
        .returning(COMMENT);
      if (!inserted) {
        const [existing] = await tx
          .select({ ...COMMENT, replyCount })
          .from(comments)
          .where(
            and(
              eq(comments.id, requestId),
              eq(comments.authorId, userId),
              eq(comments.postId, post.id),
              eq(comments.content, content),
              isNull(comments.deletedAt),
              parentId
                ? eq(comments.parentId, parentId)
                : isNull(comments.parentId),
            ),
          );
        if (!existing)
          throw new ConflictException('Không thể sử dụng lại mã yêu cầu này.');
        return {
          post,
          comment: { ...existing, author },
          commentCount: post.commentCount,
          notification: null,
        };
      }

      const [updated] = await tx
        .update(posts)
        .set({ commentCount: sql`${posts.commentCount} + 1` })
        .where(eq(posts.id, post.id))
        .returning({ commentCount: posts.commentCount });
      const notification =
        await this.notifications.createPostNotificationInTransaction(tx, {
          postId: post.id,
          authorId: post.authorId,
          actorId: userId,
          actionId: inserted.id,
          type: 'post_commented',
        });
      return {
        post,
        comment: { ...inserted, author, replyCount: 0 },
        commentCount: updated.commentCount,
        notification,
      };
    });
    this.notifications.publishCreated(
      result.post.authorId,
      result.notification,
    );
    return {
      comment: serializeComment({ ...result.comment, deleted: false }),
      commentCount: result.commentCount,
    };
  }

  private ownComment(userId: string, postId: string, commentId: string) {
    return and(
      eq(comments.id, commentId),
      eq(comments.authorId, userId),
      eq(comments.postId, postId),
    );
  }

  async edit(
    userId: string,
    postId: string,
    commentId: string,
    content: string,
  ) {
    return this.drizzle.db.transaction(async (tx) => {
      await this.postsService.lockVisiblePost(tx, userId, postId);
      const [edited] = await tx
        .update(comments)
        .set({ content, updatedAt: sql`now()` })
        .where(
          and(
            this.ownComment(userId, postId, commentId),
            isNull(comments.deletedAt),
          ),
        )
        .returning({
          id: comments.id,
          content: comments.content,
          updatedAt: comments.updatedAt,
        });
      if (!edited) throw new NotFoundException('Không tìm thấy bình luận.');
      return { ...edited, updatedAt: edited.updatedAt.toISOString() };
    });
  }

  async remove(userId: string, postId: string, commentId: string) {
    return this.drizzle.db.transaction(async (tx) => {
      const post = await this.postsService.lockVisiblePost(tx, userId, postId);
      const own = this.ownComment(userId, postId, commentId);
      const [comment] = await tx
        .select({ id: comments.id, deletedAt: comments.deletedAt, replyCount })
        .from(comments)
        .where(own)
        .for('update', { of: comments });
      if (!comment) throw new NotFoundException('Không tìm thấy bình luận.');
      const result = {
        id: comment.id,
        deleted: true,
        replyCount: comment.replyCount,
      };
      if (comment.deletedAt)
        return { ...result, commentCount: post.commentCount };
      await tx
        .update(comments)
        .set({ deletedAt: sql`now()` })
        .where(own);
      const [updated] = await tx
        .update(posts)
        .set({ commentCount: sql`greatest(${posts.commentCount} - 1, 0)` })
        .where(eq(posts.id, post.id))
        .returning({ commentCount: posts.commentCount });
      return { ...result, commentCount: updated.commentCount };
    });
  }
}
