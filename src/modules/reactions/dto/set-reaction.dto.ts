import { IsIn, ValidateIf } from 'class-validator';
import type { PostReaction } from '../../posts/types/post.types';

export class SetReactionDto {
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsIn(['like', 'love'])
  type?: PostReaction;
}
