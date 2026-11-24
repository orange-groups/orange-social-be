import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Page } from '../../common/types/page';
import { DrizzleService } from '../../database/drizzle.service';
import { comments, posts, users } from '../../database/schema';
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
};

@Injectable()
export class CommentsService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly postsService: PostsService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(
    userId: string,
    postId: string,
    { limit, cursor }: ListPostCommentsDto,
  ): Promise<Page<PostCommentResponse>> {
    return this.drizzle.db.transaction(async (tx) => {
      await this.postsService.lockVisiblePost(tx, userId, postId, 'share');
      const anchor = alias(comments, 'anchor');
      const rows = await tx
        .select({ ...COMMENT, author: AUTHOR })
        .from(comments)
        .innerJoin(users, eq(comments.authorId, users.id))
        .where(
          and(
            eq(comments.postId, postId),
            isNull(comments.parentId),
            isNull(comments.deletedAt),
            isNull(users.deletedAt),
            cursor
              ? sql`(${comments.createdAt}, ${comments.id}) < (
            select ${anchor.createdAt}, ${anchor.id} from ${comments} as ${sql.identifier('anchor')}
            where ${anchor.id} = ${cursor} and ${anchor.postId} = ${postId} and ${anchor.parentId} is null
          )`
              : undefined,
          ),
        )
        .orderBy(desc(comments.createdAt), desc(comments.id))
        .limit(limit + 1);
      const items = rows.slice(0, limit).map((comment) => ({
        ...comment,
        createdAt: comment.createdAt.toISOString(),
      }));
      const hasMore = rows.length > limit;
      return {
        items,
        hasMore,
        nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
      };
    });
  }

  async create(
    userId: string,
    postId: string,
    { requestId, content }: CreatePostCommentDto,
  ) {
    const result = await this.drizzle.db.transaction(async (tx) => {
      const post = await this.postsService.lockVisiblePost(tx, userId, postId);
      const [author] = await tx
        .select(AUTHOR)
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deletedAt)));
      if (!author) throw new NotFoundException('Không tìm thấy người dùng.');

      const [inserted] = await tx
        .insert(comments)
        .values({ id: requestId, postId: post.id, authorId: userId, content })
        .onConflictDoNothing({ target: comments.id })
        .returning(COMMENT);
      if (!inserted) {
        const [existing] = await tx
          .select(COMMENT)
          .from(comments)
          .where(
            and(
              eq(comments.id, requestId),
              eq(comments.authorId, userId),
              eq(comments.postId, post.id),
              eq(comments.content, content),
              isNull(comments.deletedAt),
              isNull(comments.parentId),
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
        comment: { ...inserted, author },
        commentCount: updated.commentCount,
        notification,
      };
    });
    this.notifications.publishCreated(
      result.post.authorId,
      result.notification,
    );
    return {
      comment: {
        ...result.comment,
        createdAt: result.comment.createdAt.toISOString(),
      },
      commentCount: result.commentCount,
    };
  }
}
