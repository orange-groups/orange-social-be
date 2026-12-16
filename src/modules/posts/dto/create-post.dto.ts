import { Transform } from 'class-transformer';
import { IsIn, IsString, MaxLength, ValidateIf } from 'class-validator';
import type { PostPrivacy } from '../types/post.types';

export class CreatePostDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsString()
  @MaxLength(5000)
  content?: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsIn(['public', 'friends', 'only_me'])
  privacy?: PostPrivacy;
}
