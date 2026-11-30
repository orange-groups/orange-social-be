import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { CursorPaginationDto } from '../../common/dto/cursor-pagination.dto';
export class SendMessageDto {
  @IsUUID() receiverId!: string;
  @IsUUID('4') requestId!: string;
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  content!: string;
}
export class ReadChatDto {
  @IsUUID() messageId!: string;
}
export class ChatPageDto extends CursorPaginationDto {
  @IsOptional() @IsUUID() declare cursor?: string;
}
export class ChatMessagesQueryDto extends ChatPageDto {
  @IsOptional() @IsUUID() after?: string;
}
export class TypingDto {
  @IsUUID() receiverId!: string;
  @IsBoolean() isTyping!: boolean;
}
export class PresenceDto {
  @IsUUID() userId!: string;
}
