import { Injectable } from '@nestjs/common';
import type { Page } from '../../common/types/page';
import type { PostResponseDto } from '../posts/dto/post-response.dto';
import { PostsService } from '../posts/posts.service';
import type { FeedQueryDto } from './dto/feed-query.dto';
import type { FeedCursor } from './types/feed.types';
import { decodeFeedCursor, encodeFeedCursor } from './utils/feed-cursor';

@Injectable()
export class FeedService {
  constructor(private readonly posts: PostsService) {}

  async getFeed(
    viewerId: string,
    { limit, cursor }: FeedQueryDto,
    mode: FeedCursor['mode'] = 'friends_latest',
  ): Promise<Page<PostResponseDto>> {
    const after =
      cursor === undefined
        ? undefined
        : decodeFeedCursor(cursor, viewerId, mode).after;
    const { items, next } =
      mode === 'following_latest'
        ? await this.posts.listFollowingFeed(viewerId, { limit, after })
        : await this.posts.listFriendsFeed(viewerId, { limit, after });
    return {
      items,
      hasMore: next !== null,
      nextCursor: next
        ? encodeFeedCursor({
            version: 1,
            kind: 'feed',
            mode,
            viewerId,
            after: next,
          })
        : null,
    };
  }
}
