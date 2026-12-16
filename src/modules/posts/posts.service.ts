import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CursorPaginationDto } from '../../common/dto/cursor-pagination.dto';
import type { Page } from '../../common/types/page';
import type { DatabaseTransaction } from '../../database/types/transaction';
import { MediaService } from '../media/media.service';
import type { CreatePostDto } from './dto/create-post.dto';
import { MAX_LOOKUP_IDS } from './dto/lookup-posts.dto';
import type {
  DeletedPostResponseDto,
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
    if (!content && !files.length) {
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
        dto.privacy ?? 'public',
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

  async getVisiblePost(
    viewerId: string,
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

  async updateOwnPost(userId: string, postId: string, dto: CreatePostDto) {
    if (dto.content === undefined && dto.privacy === undefined) {
      throw new BadRequestException('Chưa có thay đổi nào.');
    }
    const post = await this.repository.updateOwnPost(userId, postId, dto);
    return this.toPostResponse(post, userId);
  }

  async deleteOwnPost(
    userId: string,
    postId: string,
  ): Promise<DeletedPostResponseDto> {
    if (!(await this.repository.softDeleteOwnPost(userId, postId))) {
      throw new NotFoundException('Không tìm thấy bài viết.');
    }
    return { id: postId, deleted: true };
  }

  async listVisibleByIds(
    viewerId: string,
    ids: string[],
  ): Promise<PostResponseDto[]> {
    if (!ids.length) return [];
    if (ids.length > MAX_LOOKUP_IDS) {
      throw new BadRequestException('Quá nhiều bài viết trong một yêu cầu.');
    }
    const ordered = [...new Set(ids.map((id) => id.toLowerCase()))];
    const rows = await this.repository.listVisibleByIds(viewerId, ordered);
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ordered.flatMap((id) => {
      const row = byId.get(id);
      return row ? [this.toPostResponse(row, viewerId)] : [];
    });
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
    viewerId: string,
  ): PostResponseDto {
    const isOwner = record.author.id === viewerId.toLowerCase();
    return {
      id: record.id,
      author: record.author,
      content: record.content,
      media: record.media,
      privacy: record.privacy,
      reactionCount: record.reactionCount,
      currentUserReaction: record.currentUserReaction ?? null,
      commentCount: record.commentCount,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
      permissions: { canEdit: isOwner, canDelete: isOwner },
    };
  }
}
