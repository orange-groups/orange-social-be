import type { UserSummary } from '../../../common/types/user-summary';

export type PostPrivacy = 'public' | 'friends' | 'only_me';
export const POST_REACTIONS = [
  'love',
  'like',
  'haha',
  'wow',
  'sad',
  'angry',
] as const;
export type PostReaction = (typeof POST_REACTIONS)[number];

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
