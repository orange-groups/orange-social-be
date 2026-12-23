import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CursorPaginationDto } from '../../common/dto/cursor-pagination.dto';
import type { Page } from '../../common/types/page';
import { DrizzleService } from '../../database/drizzle.service';
import type { DatabaseTransaction } from '../../database/types/transaction';
import { NotificationsService } from '../notifications/notifications.service';
import type {
  AcceptedFriendRequestDto,
  CancelledFriendRequestDto,
  FriendItemDto,
  FriendRequestItemDto,
  FriendRequestResponseDto,
  RejectedFriendRequestDto,
  RemovedFriendDto,
} from './dto/friend-response.dto';
import type { ListFriendRequestsDto } from './dto/list-friend-requests.dto';
import { FriendsRepository } from './repositories/friends.repository';
import type { Relationship } from './types/friends.types';

const REJECTION_COOLDOWN_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class FriendsService {
  constructor(
    private readonly repository: FriendsRepository,
    private readonly drizzle: DrizzleService,
    private readonly notifications: NotificationsService,
  ) {}

  async sendRequest(
    senderId: string,
    receiverId: string,
  ): Promise<FriendRequestResponseDto> {
    if (senderId.toLowerCase() === receiverId.toLowerCase()) {
      throw new BadRequestException('Không thể gửi lời mời cho chính mình.');
    }

    const { request, notification } = await this.drizzle.db.transaction(
      async (tx) => {
        if (!(await this.repository.lockPair(tx, senderId, receiverId))) {
          throw new NotFoundException('Không tìm thấy người dùng.');
        }
        const { status } = await this.repository.getRelationship(
          senderId,
          receiverId,
          tx,
        );
        if (status === 'outgoing_request') {
          const pending = await this.repository.findPendingPair(
            tx,
            senderId,
            receiverId,
          );
          if (pending && pending.senderId === senderId.toLowerCase()) {
            return { request: pending, notification: null };
          }
        }
        if (status !== 'none') {
          throw new ConflictException(
            'Hai người đã là bạn hoặc đang có lời mời.',
          );
        }
        const rejected = await this.repository.findRejectedRequest(
          tx,
          senderId,
          receiverId,
        );
        if (
          rejected &&
          Date.now() < rejected.updatedAt.getTime() + REJECTION_COOLDOWN_MS
        ) {
          throw new ConflictException(
            'Vui lòng chờ 24 giờ sau khi lời mời bị từ chối.',
          );
        }
        const request = await this.repository.insertRequest(
          tx,
          senderId,
          receiverId,
        );
        if (!request) {
          throw new ConflictException('Lời mời kết bạn đã tồn tại.');
        }
        const notification = await this.notifications.createInTransaction(tx, {
          recipientId: request.receiverId,
          actorId: request.senderId,
          type: 'friend_request_received',
          content: 'Bạn có lời mời kết bạn mới.',
          target: { type: 'friend_request', id: request.id },
          deduplicationKey: request.id,
        });
        return { request, notification };
      },
    );
    if (notification)
      this.notifications.publishCreated(request.receiverId, notification);
    return {
      ...request,
      createdAt: request.createdAt.toISOString(),
      updatedAt: request.updatedAt.toISOString(),
    };
  }

  async listRequests(
    userId: string,
    query: ListFriendRequestsDto,
  ): Promise<Page<FriendRequestItemDto>> {
    const page = await this.repository.listPendingRequests(userId, query);
    return {
      ...page,
      items: page.items.map((item) => ({
        ...item,
        createdAt: item.createdAt.toISOString(),
      })),
    };
  }

  async acceptRequest(
    userId: string,
    requestId: string,
  ): Promise<AcceptedFriendRequestDto> {
    const { friend, notification } = await this.drizzle.db.transaction(
      async (tx) => {
        const senderId = await this.repository.findIncomingRequestSender(
          tx,
          requestId,
          userId,
        );
        if (
          !senderId ||
          !(await this.repository.lockPair(tx, userId, senderId))
        ) {
          throw new NotFoundException('Không tìm thấy lời mời kết bạn.');
        }
        const request = await this.repository.findRequestForUpdate(
          tx,
          requestId,
        );
        if (
          !request ||
          request.receiverId !== userId.toLowerCase() ||
          request.senderId !== senderId
        ) {
          throw new NotFoundException('Không tìm thấy lời mời kết bạn.');
        }
        const friend = await this.repository.findActiveUserSummary(
          tx,
          senderId,
        );
        if (!friend) throw new NotFoundException('Không tìm thấy người dùng.');

        if (request.status === 'accepted') {
          const relationship = await this.repository.getRelationship(
            userId,
            senderId,
            tx,
          );
          if (relationship.status === 'friends')
            return { friend, notification: null };
        }
        if (
          request.status !== 'pending' ||
          !(await this.repository.transitionRequest(
            tx,
            request.id,
            'pending',
            'accepted',
          ))
        ) {
          throw new ConflictException(
            'Lời mời không còn ở trạng thái đang chờ.',
          );
        }
        await this.repository.insertFriendshipPair(tx, userId, senderId);
        const notification = await this.notifications.createInTransaction(tx, {
          recipientId: senderId,
          actorId: userId,
          type: 'friend_request_accepted',
          content: 'Lời mời kết bạn của bạn đã được chấp nhận.',
          target: { type: 'user', id: userId },
          deduplicationKey: request.id,
        });
        return { friend, notification };
      },
    );
    if (notification)
      this.notifications.publishCreated(friend.id, notification);
    return { requestId, status: 'accepted', friend };
  }

  async rejectRequest(
    userId: string,
    requestId: string,
  ): Promise<RejectedFriendRequestDto> {
    await this.finishPendingRequest(userId, requestId, 'rejected');
    return { requestId, status: 'rejected' };
  }

  async cancelRequest(
    userId: string,
    requestId: string,
  ): Promise<CancelledFriendRequestDto> {
    await this.finishPendingRequest(userId, requestId, 'cancelled');
    return { requestId, status: 'cancelled' };
  }

  private async finishPendingRequest(
    userId: string,
    requestId: string,
    next: 'rejected' | 'cancelled',
  ): Promise<void> {
    const peer = await this.drizzle.db.transaction(async (tx) => {
      const actor = userId.toLowerCase();
      // Discover the pair without locking the request first. All mutations
      // acquire user locks before request locks, preventing lock-order cycles.
      const initial = await this.repository.findRequest(tx, requestId);
      const owner =
        next === 'rejected' ? initial?.receiverId : initial?.senderId;
      if (!initial || owner !== actor) {
        throw new NotFoundException('Không tìm thấy lời mời kết bạn.');
      }
      if (
        !(await this.repository.lockPair(
          tx,
          initial.senderId,
          initial.receiverId,
        ))
      ) {
        throw new NotFoundException('Không tìm thấy người dùng.');
      }
      const request = await this.repository.findRequestForUpdate(tx, requestId);
      if (
        !request ||
        request.senderId !== initial.senderId ||
        request.receiverId !== initial.receiverId
      ) {
        throw new NotFoundException('Không tìm thấy lời mời kết bạn.');
      }
      // Retrying does not extend the rejection cooldown by updating updatedAt.
      if (request.status === next) return;
      if (
        request.status !== 'pending' ||
        !(await this.repository.transitionRequest(
          tx,
          requestId,
          'pending',
          next,
        ))
      ) {
        throw new ConflictException('Lời mời không còn ở trạng thái đang chờ.');
      }
      return next === 'rejected' ? request.senderId : request.receiverId;
    });
    if (peer) this.notifications.publishRelationshipChange(peer);
  }

  async listFriends(
    userId: string,
    query: CursorPaginationDto,
  ): Promise<Page<FriendItemDto>> {
    const page = await this.repository.listFriends(userId, query);
    return {
      ...page,
      items: page.items.map((item) => ({
        ...item,
        friendsSince: item.friendsSince.toISOString(),
      })),
    };
  }

  async removeFriend(
    userId: string,
    targetId: string,
  ): Promise<RemovedFriendDto> {
    if (userId.toLowerCase() === targetId.toLowerCase()) {
      throw new BadRequestException('Không thể hủy kết bạn với chính mình.');
    }
    const removed = await this.drizzle.db.transaction(async (tx) => {
      if (!(await this.repository.lockPair(tx, userId, targetId))) {
        throw new NotFoundException('Không tìm thấy người dùng.');
      }
      const relationship = await this.repository.getRelationship(
        userId,
        targetId,
        tx,
      );
      if (
        relationship.status === 'incoming_request' ||
        relationship.status === 'outgoing_request'
      ) {
        throw new ConflictException('Hai người đang có lời mời kết bạn.');
      }
      // Delete both directions even when only one legacy row remains.
      await this.repository.deleteFriendshipPair(tx, userId, targetId);
      return relationship.status === 'friends';
    });
    if (removed) this.notifications.publishRelationshipChange(targetId);
    return { userId: targetId, relationship: 'none' };
  }

  getRelationship(viewerId: string, targetId: string): Promise<Relationship> {
    return this.repository.getRelationship(viewerId, targetId);
  }

  getRelationships(
    viewerId: string,
    targetIds: string[],
  ): Promise<Record<string, Relationship>> {
    return this.repository.getRelationships(viewerId, targetIds);
  }

  async areFriends(
    a: string,
    b: string,
    tx?: DatabaseTransaction,
  ): Promise<boolean> {
    return (
      (await this.repository.getRelationship(a, b, tx)).status === 'friends'
    );
  }

  countFriends(userId: string, tx?: DatabaseTransaction): Promise<number> {
    return this.repository.countFriends(userId, tx);
  }
}
