import type { UserSummary } from '../../../common/types/user-summary';

export type PostPrivacy = 'public' | 'friends' | 'only_me';
export type PostReaction = 'like' | 'love';

export interface PostAttachment {
  id: string;
  type: 'image' | 'video';
  url: string;
}

export interface PostRecord {
  revision?: number;
  id: string;
  author: UserSummary;
  content: string | null;
  privacy: PostPrivacy;
  reactionCount: number;
  commentCount: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  media: PostAttachment[];
  currentUserReaction?: PostReaction | null;
}

export interface FriendsFeedPosition {
  createdAt: string;
  id: string;
}

export interface FriendsFeedPageInput {
  limit: number;
  after?: FriendsFeedPosition;
}

export interface FriendsFeedPage<T> {
  items: T[];
  next: FriendsFeedPosition | null;
}
