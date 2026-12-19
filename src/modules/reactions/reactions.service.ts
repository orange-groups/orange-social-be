import { Injectable } from '@nestjs/common';
import { and, eq, ne, sql } from 'drizzle-orm';
import { DrizzleService } from '../../database/drizzle.service';
import { postReactions, posts } from '../../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { PostsService } from '../posts/posts.service';
import type { PostReaction } from '../posts/types/post.types';

@Injectable()
export class ReactionsService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly postService: PostsService,
    private readonly notifications: NotificationsService,
  ) {}

  async set(userId: string, postId: string, type: PostReaction) {
    const { post, reactionCount, notification } =
      await this.drizzle.db.transaction(async (tx) => {
        const post = await this.postService.lockVisiblePost(tx, userId, postId);
        const [inserted] = await tx
          .insert(postReactions)
          .values({ postId: post.id, userId, type })
          .onConflictDoNothing({
            target: [postReactions.postId, postReactions.userId],
          })
          .returning({ postId: postReactions.postId });
        if (!inserted) {
          await tx
            .update(postReactions)
            .set({ type })
            .where(
              and(
                eq(postReactions.postId, post.id),
                eq(postReactions.userId, userId),
                ne(postReactions.type, type),
              ),
            );
          return {
            post,
            reactionCount: post.reactionCount,
            notification: null,
          };
        }

        const [updated] = await tx
          .update(posts)
          .set({ reactionCount: sql`${posts.reactionCount} + 1` })
          .where(eq(posts.id, post.id))
          .returning({ reactionCount: posts.reactionCount });
        const notification =
          await this.notifications.createPostNotificationInTransaction(tx, {
            postId: post.id,
            authorId: post.authorId,
            actorId: userId,
            actionId: `${post.id}:${userId.toLowerCase()}`,
            type: 'post_reacted',
          });
        return { post, reactionCount: updated.reactionCount, notification };
      });
    this.notifications.publishCreated(post.authorId, notification);
    return {
      postId: post.id,
      reactionCount,
      currentUserReaction: type,
    };
  }

  async remove(userId: string, postId: string) {
    return this.drizzle.db.transaction(async (tx) => {
      const post = await this.postService.lockVisiblePost(tx, userId, postId);
      const [removed] = await tx
        .delete(postReactions)
        .where(
          and(
            eq(postReactions.postId, post.id),
            eq(postReactions.userId, userId),
          ),
        )
        .returning({ postId: postReactions.postId });
      if (!removed)
        return {
          postId: post.id,
          reactionCount: post.reactionCount,
          currentUserReaction: null,
        };

      const [updated] = await tx
        .update(posts)
        .set({ reactionCount: sql`greatest(${posts.reactionCount} - 1, 0)` })
        .where(eq(posts.id, post.id))
        .returning({ reactionCount: posts.reactionCount });
      return {
        postId: post.id,
        reactionCount: updated.reactionCount,
        currentUserReaction: null,
      };
    });
  }
}
