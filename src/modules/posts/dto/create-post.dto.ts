import { Transform } from 'class-transformer';
import {
  IsString,
  MaxLength,
  ValidateIf,
  IsIn,
  IsOptional,
  IsUUID,
  IsArray,
  ArrayMaxSize,
  ArrayUnique,
} from 'class-validator';

export class CreatePostDto {
  @IsOptional() @IsUUID('4') requestId?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  assetIds?: string[];

  @IsOptional()
  @IsIn(['public', 'friends', 'only_me'])
  privacy?: 'public' | 'friends' | 'only_me';

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsString()
  @MaxLength(5000)
  content?: string;
}
