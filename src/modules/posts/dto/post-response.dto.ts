import type { UserSummary } from '../../../common/types/user-summary';
import type {
  PostAttachment,
  PostPrivacy,
  PostReaction,
} from '../types/post.types';

export interface PostResponseDto {
  revision?: number;
  id: string;
  author: UserSummary;
  content: string | null;
  media: PostAttachment[];
  privacy: PostPrivacy;
  reactionCount: number;
  currentUserReaction: PostReaction | null;
  commentCount: number;
  createdAt: string;
  updatedAt: string;
  permissions: { canEdit: boolean; canDelete: boolean };
}

export interface DeletedPostResponseDto {
  id: string;
  deleted: true;
}

export interface PostChangesDto {
  unchanged: Pick<
    PostResponseDto,
    'id' | 'revision' | 'reactionCount' | 'currentUserReaction' | 'commentCount'
  >[];
  updated: PostResponseDto[];
}
