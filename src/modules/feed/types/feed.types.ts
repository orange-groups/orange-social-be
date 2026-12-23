import type { FriendsFeedPosition } from '../../posts/types/post.types';

export type FeedCursor = {
  version: 1;
  kind: 'feed';
  mode: 'friends_latest' | 'following_latest';
  viewerId: string;
  after: FriendsFeedPosition;
};
