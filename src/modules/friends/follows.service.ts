import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { CursorPaginationDto } from '../../common/dto/cursor-pagination.dto';
import type { Page } from '../../common/types/page';
import type { UserSummary } from '../../common/types/user-summary';
import { DrizzleService } from '../../database/drizzle.service';
import { follows, users } from '../../database/schema';
import type { DatabaseTransaction } from '../../database/types/transaction';
import { readFriendCursor, toFriendPage } from './friend-list-pagination';
import { FriendsRepository } from './repositories/friends.repository';

export type FollowSummary = {
  isFollowing: boolean;
  followerCount: number;
  followingCount: number;
};

@Injectable()
export class FollowsService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly friends: FriendsRepository,
  ) {}

  async summary(
    viewerId: string | null,
    target: string,
    db: DatabaseTransaction | typeof this.drizzle.db = this.drizzle.db,
  ): Promise<FollowSummary> {
    const [summary] = await db.execute<FollowSummary>(sql`
      SELECT EXISTS (
        SELECT 1 FROM follows WHERE follower_id = ${viewerId}::uuid
        AND following_id = ${target}::uuid
      ) AS "isFollowing",
      (SELECT count(*)::int FROM follows f JOIN users u ON u.id = f.follower_id
        WHERE f.following_id = ${target}::uuid AND u.deleted_at IS NULL) AS "followerCount",
      (SELECT count(*)::int FROM follows f JOIN users u ON u.id = f.following_id
        WHERE f.follower_id = ${target}::uuid AND u.deleted_at IS NULL) AS "followingCount"
    `);
    return summary;
  }

  async set(viewerId: string, target: string, follow: boolean) {
    if (viewerId.toLowerCase() === target.toLowerCase()) {
      throw new BadRequestException('Không thể tự theo dõi.');
    }
    return this.drizzle.db.transaction(async (tx) => {
      if (!(await this.friends.lockPair(tx, viewerId, target))) {
        throw new NotFoundException('Không tìm thấy người dùng.');
      }
      if (follow) {
        await tx
          .insert(follows)
          .values({ followerId: viewerId, followingId: target })
          .onConflictDoNothing();
      } else {
        await tx
          .delete(follows)
          .where(
            and(
              eq(follows.followerId, viewerId),
              eq(follows.followingId, target),
            ),
          );
      }
      return this.summary(viewerId, target, tx);
    });
  }

  async list(
    viewerId: string,
    { limit, cursor }: CursorPaginationDto,
  ): Promise<Page<UserSummary>> {
    const after = readFriendCursor(cursor, viewerId, 'following');
    const rows = await this.drizzle.db
      .select({
        user: {
          id: users.id,
          username: users.username,
          fullName: users.fullName,
          avatarUrl: users.avatarUrl,
        },
        sortId: follows.followingId,
        sortAt: sql<string>`to_char(${follows.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(follows)
      .innerJoin(users, eq(users.id, follows.followingId))
      .where(
        and(
          eq(follows.followerId, viewerId),
          isNull(users.deletedAt),
          after
            ? sql`(${follows.createdAt}, ${follows.followingId}) < (${after.sortAt}::timestamptz, ${after.sortId}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(follows.createdAt), desc(follows.followingId))
      .limit(limit + 1);
    return toFriendPage(rows, limit, viewerId, 'following', (row) => row.user);
  }
}
