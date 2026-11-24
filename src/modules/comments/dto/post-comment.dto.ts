import { Transform } from 'class-transformer';
import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { CursorPaginationDto } from '../../../common/dto/cursor-pagination.dto';
import type { UserSummary } from '../../../common/types/user-summary';

export class CreatePostCommentDto {
  @IsUUID('4')
  requestId!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  content!: string;
}

export class ListPostCommentsDto extends CursorPaginationDto {
  @IsUUID()
  declare cursor?: string;
}

export interface PostCommentResponse {
  id: string;
  author: UserSummary;
  content: string;
  createdAt: string;
}
