import { Transform } from 'class-transformer';
import {
  Equals,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { CursorPaginationDto } from '../../common/dto/cursor-pagination.dto';
export class CreateStoryDto {
  @IsUUID('4') requestId!: string;
  @IsUUID() assetId!: string;
  @IsIn(['friends', 'only_me']) audience!: 'friends' | 'only_me';
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(500)
  caption?: string;
}
export class StoryPageDto extends CursorPaginationDto {
  @IsOptional() @IsUUID() declare cursor?: string;
}
export class DisplayStoryDto {
  @Equals(true) displayed!: true;
}
