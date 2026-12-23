import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import type { CursorPaginationDto } from '../../common/dto/cursor-pagination.dto';
import type { Page } from '../../common/types/page';
import type { UserSummary } from '../../common/types/user-summary';
import { DrizzleService } from '../../database/drizzle.service';
import { follows, userBlocks, users } from '../../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { readFriendCursor, toFriendPage } from './friend-list-pagination';
import { FriendsRepository } from './repositories/friends.repository';

@Injectable()
export class BlocksService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly friends: FriendsRepository,
    private readonly notifications: NotificationsService,
  ) {}

  async set(
    viewer: string,
    target: string,
    blocked: boolean,
  ): Promise<{ userId: string; blocked: boolean }> {
    const blockerId = viewer.toLowerCase();
    const blockedId = target.toLowerCase();
    if (blockerId === blockedId) {
      throw new BadRequestException('Không thể tự chặn mình.');
    }
    const changed = await this.drizzle.db.transaction(async (tx) => {
      if (!(await this.friends.lockActivePair(tx, blockerId, blockedId))) {
        throw new NotFoundException('Không tìm thấy người dùng.');
      }
      if (!blocked) {
        const removed = await tx
          .delete(userBlocks)
          .where(
            and(
              eq(userBlocks.blockerId, blockerId),
              eq(userBlocks.blockedId, blockedId),
            ),
          )
          .returning({ id: userBlocks.blockedId });
        return removed.length > 0;
      }
      const added = await tx
        .insert(userBlocks)
        .values({ blockerId, blockedId })
        .onConflictDoNothing()
        .returning({ id: userBlocks.blockedId });
      if (!added.length) return false;
      await this.friends.deleteFriendshipPair(tx, blockerId, blockedId);
      await this.friends.cancelPairRequests(tx, blockerId, blockedId);
      await tx
        .delete(follows)
        .where(
          or(
            and(
              eq(follows.followerId, blockerId),
              eq(follows.followingId, blockedId),
            ),
            and(
              eq(follows.followerId, blockedId),
              eq(follows.followingId, blockerId),
            ),
          ),
        );
      return true;
    });
    if (changed)
      this.notifications.relationshipsChanged([blockerId, blockedId]);
    return { userId: blockedId, blocked };
  }

  async list(
    viewer: string,
    { limit, cursor }: CursorPaginationDto,
  ): Promise<Page<UserSummary>> {
    const after = readFriendCursor(cursor, viewer, 'blocked');
    const rows = await this.drizzle.db
      .select({
        user: {
          id: users.id,
          username: users.username,
          fullName: users.fullName,
          avatarUrl: users.avatarUrl,
        },
        sortId: userBlocks.blockedId,
        sortAt: sql<string>`to_char(${userBlocks.createdAt} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(userBlocks)
      .innerJoin(users, eq(users.id, userBlocks.blockedId))
      .where(
        and(
          eq(userBlocks.blockerId, viewer),
          isNull(users.deletedAt),
          after
            ? sql`(${userBlocks.createdAt}, ${userBlocks.blockedId}) < (${after.sortAt}::timestamptz, ${after.sortId}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(userBlocks.createdAt), desc(userBlocks.blockedId))
      .limit(limit + 1);
    return toFriendPage(rows, limit, viewer, 'blocked', (row) => row.user);
  }
}
