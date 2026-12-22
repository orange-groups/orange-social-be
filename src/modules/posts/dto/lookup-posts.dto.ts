import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsOptional,
  IsUUID,
} from 'class-validator';

export const MAX_LOOKUP_IDS = 50;

export class LookupPostsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_LOOKUP_IDS)
  @IsUUID('all', { each: true })
  ids!: string[];

  @IsOptional()
  @IsBoolean()
  friendsOnly?: boolean;
}
