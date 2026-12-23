/* eslint @typescript-eslint/no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] -- Skeleton signatures intentionally retain unused parameters. */
import { randomUUID } from 'node:crypto';
import { ManagedMediaService } from '../media/managed-media.service';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  NotImplementedException,
} from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DrizzleService } from '../../database/drizzle.service';
import { notBlocked } from '../../database/not-blocked';
import { users } from '../../database/schema';
import { FriendsService } from '../friends/friends.service';
import { FollowsService, type FollowSummary } from '../friends/follows.service';
import { MediaService } from '../media/media.service';
import type {
  AvatarResponseDto,
  CoverResponseDto,
  MyProfileResponseDto,
  ProfileResponseDto,
} from './dto/profile-response.dto';
import type { UpdateProfileDto } from './dto/update-profile.dto';

const PUBLIC_PROFILE_COLUMNS = {
  id: users.id,
  username: users.username,
  fullName: users.fullName,
  avatarUrl: users.avatarUrl,
  coverUrl: users.coverUrl,
  bio: users.bio,
  createdAt: users.createdAt,
};

const MY_PROFILE_COLUMNS = {
  ...PUBLIC_PROFILE_COLUMNS,
  dateOfBirth: users.dateOfBirth,
};

type ProfileRow = Pick<
  typeof users.$inferSelect,
  keyof typeof MY_PROFILE_COLUMNS
>;

function activeProfile(userId: string) {
  return and(eq(users.id, userId), isNull(users.deletedAt));
}

function toMyProfile(
  row: ProfileRow,
  friendCount: number,
  summary: FollowSummary,
): MyProfileResponseDto {
  return {
    ...row,
    ...summary,
    dateOfBirth: row.dateOfBirth?.toISOString().slice(0, 10) ?? null,
    createdAt: row.createdAt.toISOString(),
    friendCount,
    relationship: { status: 'self', requestId: null },
  };
}

@Injectable()
export class ProfileService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly friends: FriendsService,
    private readonly follows: FollowsService,
    private readonly media: MediaService,
    private readonly managed: ManagedMediaService,
  ) {}

  async getMyProfile(userId: string): Promise<MyProfileResponseDto> {
    const [row] = await this.drizzle.db
      .select(MY_PROFILE_COLUMNS)
      .from(users)
      .where(activeProfile(userId))
      .limit(1);
    if (!row) throw new NotFoundException('Không tìm thấy hồ sơ.');
    const [count, summary] = await Promise.all([
      this.friends.countFriends(userId),
      this.follows.summary(userId, userId),
    ]);
    return toMyProfile(row, count, summary);
  }

  async getProfile(
    viewerId: string | null,
    userId: string,
  ): Promise<ProfileResponseDto> {
    const [row] = await this.drizzle.db
      .select(PUBLIC_PROFILE_COLUMNS)
      .from(users)
      .where(
        and(
          activeProfile(userId),
          viewerId ? notBlocked(viewerId, users.id) : undefined,
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Không tìm thấy hồ sơ.');

    const [friendCount, relationship, summary] = await Promise.all([
      this.friends.countFriends(row.id),
      viewerId === null
        ? { status: 'none' as const, requestId: null }
        : this.friends.getRelationship(viewerId, row.id),
      this.follows.summary(viewerId, row.id),
    ]);
    return {
      id: row.id,
      username: row.username,
      fullName: row.fullName,
      avatarUrl: row.avatarUrl,
      coverUrl: row.coverUrl,
      bio: row.bio,
      createdAt: row.createdAt.toISOString(),
      friendCount,
      relationship,
      ...summary,
    };
  }

  async updateProfile(
    userId: string,
    dto: UpdateProfileDto,
  ): Promise<MyProfileResponseDto> {
    const { fullName, bio, dateOfBirth } = dto;
    if (
      fullName === undefined &&
      bio === undefined &&
      dateOfBirth === undefined
    ) {
      throw new BadRequestException(
        'Cần ít nhất một trường để cập nhật hồ sơ.',
      );
    }

    const trimmedName = fullName?.trim();
    if (trimmedName === '') {
      throw new BadRequestException('Họ tên không được để trống.');
    }

    const now = new Date();
    if (
      dateOfBirth &&
      (dateOfBirth.startsWith('0000-') ||
        dateOfBirth > now.toISOString().slice(0, 10))
    ) {
      throw new BadRequestException('Ngày sinh không hợp lệ.');
    }

    return this.drizzle.db.transaction(async (tx) => {
      const [row] = await tx
        .update(users)
        .set({
          ...(trimmedName !== undefined && { fullName: trimmedName }),
          ...(bio !== undefined && { bio: bio?.trim() || null }),
          ...(dateOfBirth !== undefined && {
            dateOfBirth: dateOfBirth
              ? new Date(`${dateOfBirth}T00:00:00.000Z`)
              : null,
          }),
          updatedAt: now,
        })
        .where(activeProfile(userId))
        .returning(MY_PROFILE_COLUMNS);
      if (!row) throw new NotFoundException('Không tìm thấy hồ sơ.');
      return toMyProfile(
        row,
        await this.friends.countFriends(userId, tx),
        await this.follows.summary(userId, userId, tx),
      );
    });
  }

  attachAsset(userId: string, assetId: string, purpose: 'avatar' | 'cover') {
    return this.managed.replaceProfile(userId, assetId, purpose);
  }

  async updateAvatar(
    userId: string,
    image: Buffer | undefined,
  ): Promise<AvatarResponseDto> {
    const id = randomUUID();
    await this.managed.upload(userId, id, 'avatar', image);
    return (await this.managed.replaceProfile(
      userId,
      id,
      'avatar',
    )) as AvatarResponseDto;
  }

  async updateCover(
    userId: string,
    image: Buffer | undefined,
  ): Promise<CoverResponseDto> {
    const id = randomUUID();
    await this.managed.upload(userId, id, 'cover', image);
    return (await this.managed.replaceProfile(
      userId,
      id,
      'cover',
    )) as CoverResponseDto;
  }
  async removeCover(userId: string): Promise<CoverResponseDto> {
    return (await this.managed.removeProfile(
      userId,
      'cover',
    )) as CoverResponseDto;
  }

  completeAvatarUpload(
    _userId: string,
    _uploadId: string,
  ): Promise<AvatarResponseDto> {
    throw new NotImplementedException('Avatar completion is not implemented.');
  }

  async removeAvatar(userId: string): Promise<AvatarResponseDto> {
    return (await this.managed.removeProfile(
      userId,
      'avatar',
    )) as AvatarResponseDto;
  }
}
