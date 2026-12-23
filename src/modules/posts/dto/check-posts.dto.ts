import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_LOOKUP_IDS } from './lookup-posts.dto';

class CachedPostDto {
  @IsUUID()
  id!: string;

  @IsInt()
  @Min(1)
  revision!: number;
}

export class CheckPublicPostsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_LOOKUP_IDS)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => CachedPostDto)
  items!: CachedPostDto[];
}

export class CheckFeedPostsDto extends CheckPublicPostsDto {
  @IsIn(['recommended', 'friends', 'following'])
  feed!: 'recommended' | 'friends' | 'following';
}
