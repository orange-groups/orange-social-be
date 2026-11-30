import {
  IsInt,
  Min,
  IsOptional,
  IsArray,
  ArrayMaxSize,
  ArrayUnique,
  IsUUID,
} from 'class-validator';
import { CreatePostDto } from './create-post.dto';
export class UpdatePostDto extends CreatePostDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  mediaIds?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  mediaOrder?: string[];

  @IsInt()
  @Min(1)
  revision!: number;
}
