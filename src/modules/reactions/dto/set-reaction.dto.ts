import { IsIn, ValidateIf } from 'class-validator';
import {
  POST_REACTIONS,
  type PostReaction,
} from '../../posts/types/post.types';

export class SetReactionDto {
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsIn([...POST_REACTIONS])
  type?: PostReaction;
}
