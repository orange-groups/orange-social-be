import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { CursorPaginationDto } from '../../common/dto/cursor-pagination.dto';
export class ListSavedDto extends CursorPaginationDto {
  @IsOptional() @IsUUID() declare cursor?: string;
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  q?: string;
  @IsOptional()
  @IsIn(['media', 'text'])
  filter?: 'media' | 'text';
}
