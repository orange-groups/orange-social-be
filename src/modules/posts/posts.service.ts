import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CursorPaginationDto } from '../../common/dto/cursor-pagination.dto';
import type { Page } from '../../common/types/page';
import type { DatabaseTransaction } from '../../database/types/transaction';
import { MediaService } from '../media/media.service';
import type { UpdatePostDto } from './dto/update-post.dto';
import type { CreatePostDto } from './dto/create-post.dto';
import type { CheckFeedPostsDto } from './dto/check-posts.dto';
import type { ListPublicPostsDto } from './dto/list-posts.dto';
import type {
  DeletedPostResponseDto,
  PostChangesDto,
  PostResponseDto,
} from './dto/post-response.dto';
import { PostsRepository } from './repositories/posts.repository';
import type {
  FriendsFeedPage,
  FriendsFeedPageInput,
  PostRecord,
} from './types/post.types';

@Injectable()
export class PostsService {
  constructor(
    private readonly repository: PostsRepository,
    private readonly media: MediaService,
  ) {}

  async createPost(
    userId: string,
    dto: CreatePostDto,
    files: Buffer[],
  ): Promise<PostResponseDto> {
    const content = dto.content?.trim() || null;
    if (!content && !files.length && !dto.assetIds?.length) {
      throw new BadRequestException(
        'Vui lòng nhập nội dung hoặc đính kèm tệp.',
      );
    }
    const media = await this.media.uploadPostMedia(userId, files);
    return this.toPostResponse(
      await this.repository.insertPost(
        userId,
        content,
        media,
        dto.privacy,
        dto.assetIds,
        dto.requestId,
        createHash('sha256')
          .update(
            JSON.stringify([
              content,
              dto.privacy ?? 'public',
              dto.assetIds ?? [],
              files.map((f) => createHash('sha256').update(f).digest('hex')),
            ]),
          )
          .digest('hex'),
      ),
      userId,
    );
  }

  async listOwnPosts(
    userId: string,
    query: CursorPaginationDto,
  ): Promise<Page<PostResponseDto>> {
    const page = await this.repository.listOwnPosts(userId, query);
    return {
      ...page,
      items: page.items.map((post) => this.toPostResponse(post, userId)),
    };
  }

  async listPublicPosts(
    query: ListPublicPostsDto,
  ): Promise<Page<PostResponseDto>> {
    const page = await this.repository.listPublicPosts(query, query.authorId);
    return {
      ...page,
      items: page.items.map((post) => this.toPostResponse(post, null)),
    };
  }

  async getVisiblePost(
    viewerId: string | null,
    postId: string,
  ): Promise<PostResponseDto> {
    const post = await this.repository.findVisiblePost(viewerId, postId);
    if (!post) throw new NotFoundException('Không tìm thấy bài viết.');
    return this.toPostResponse(post, viewerId);
  }

  async lockVisiblePost(
    tx: DatabaseTransaction,
    viewerId: string,
    postId: string,
    lock: 'update' | 'share' = 'update',
  ) {
    const post = await this.repository.lockVisiblePost(
      tx,
      viewerId,
      postId,
      lock,
    );
    if (!post) throw new NotFoundException('Không tìm thấy bài viết.');
    return post;
  }

  async listPublicByAuthor(
    authorId: string,
    query: CursorPaginationDto,
    viewerId: string,
  ): Promise<Page<PostResponseDto>> {
    const page = await this.repository.listPublicByAuthor(
      authorId,
      query,
      viewerId,
    );
    return {
      ...page,
      items: page.items.map((post) => this.toPostResponse(post, viewerId)),
    };
  }

  async updatePost(userId: string, postId: string, dto: UpdatePostDto) {
    await this.repository.updateOwnPost(userId, postId, dto);
    return this.getVisiblePost(userId, postId);
  }

  async deleteOwnPost(
    userId: string,
    postId: string,
  ): Promise<DeletedPostResponseDto> {
    if (!(await this.repository.softDeleteOwnPost(userId, postId)))
      throw new NotFoundException('Không tìm thấy bài viết.');
    return { id: postId, deleted: true };
  }

  async listVisibleByIds(
    viewerId: string,
    ids: string[],
    friendsOnly = false,
  ): Promise<PostResponseDto[]> {
    const posts = await this.repository.listVisibleByIds(
      viewerId,
      ids,
      undefined,
      friendsOnly,
    );
    return posts.map((post) => this.toPostResponse(post, viewerId));
  }

  async checkFeedPosts(
    viewerId: string | null,
    items: CheckFeedPostsDto['items'],
    feed?: CheckFeedPostsDto['feed'],
  ): Promise<PostChangesDto> {
    const known = new Map(
      items.map(({ id, revision }) => [id.toLowerCase(), revision]),
    );
    const { unchanged, updated } = await this.repository.checkFeedPosts(
      viewerId,
      known,
      feed,
    );
    return {
      unchanged,
      updated: updated.map((post) => this.toPostResponse(post, viewerId)),
    };
  }

  async listFollowingFeed(
    viewerId: string,
    query: FriendsFeedPageInput,
  ): Promise<FriendsFeedPage<PostResponseDto>> {
    const page = await this.repository.listFollowingFeed(viewerId, query);
    return {
      items: page.items.map((post) => this.toPostResponse(post, viewerId)),
      next: page.next,
    };
  }

  async listFriendsFeed(
    viewerId: string,
    query: FriendsFeedPageInput,
  ): Promise<FriendsFeedPage<PostResponseDto>> {
    const page = await this.repository.listFriendsFeed(viewerId, query);
    return {
      items: page.items.map((post) => this.toPostResponse(post, viewerId)),
      next: page.next,
    };
  }

  private toPostResponse(
    record: PostRecord,
    viewerId: string | null,
  ): PostResponseDto {
    const media =
      record.privacy === 'public'
        ? record.media
        : record.media.filter((m) => m.url.startsWith('/media/assets/'));
    return {
      id: record.id,
      revision: record.revision ?? 1,
      author: record.author,
      content: record.content,
      media:
        viewerId === null
          ? media.map((item) =>
              item.url.startsWith('/media/assets/')
                ? { ...item, url: `/media/public/assets/${item.id}/content` }
                : item,
            )
          : media,
      privacy: record.privacy,
      reactionCount: record.reactionCount,
      currentUserReaction: record.currentUserReaction ?? null,
      commentCount: record.commentCount,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
      permissions: {
        canEdit: record.author.id === viewerId,
        canDelete: record.author.id === viewerId,
      },
    };
  }
}
