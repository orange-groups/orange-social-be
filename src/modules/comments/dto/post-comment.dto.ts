import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { CursorPaginationDto } from '../../../common/dto/cursor-pagination.dto';
import type { UserSummary } from '../../../common/types/user-summary';

export class EditPostCommentDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  content!: string;
}

export class CreatePostCommentDto extends EditPostCommentDto {
  @IsUUID('4')
  requestId!: string;

  @IsOptional()
  @IsUUID()
  parentId?: string;
}

export class ListPostCommentsDto extends CursorPaginationDto {
  @IsUUID()
  declare cursor?: string;

  @IsOptional()
  @IsUUID()
  parentId?: string;
}

export interface PostCommentResponse {
  id: string;
  author: UserSummary;
  content: string;
  createdAt: string;
  updatedAt: string;
  parentId: string | null;
  replyCount: number;
  deleted: boolean;
}
