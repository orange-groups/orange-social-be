import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth-session.service';
import { ChatService } from './chat.service';
import { ChatGateway } from './chat.gateway';
import {
  ChatMessagesQueryDto,
  ChatPageDto,
  ReadChatDto,
  SendMessageDto,
} from './chat.dto';
@Controller('chat')
@UseGuards(JwtAuthGuard)
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly gateway: ChatGateway,
  ) {}
  @Get('conversations') list(
    @CurrentUser() user: AccessTokenPayload,
    @Query() query: ChatPageDto,
  ) {
    return this.chat.list(user.sub, query);
  }
  @Get('with/:userId') open(
    @CurrentUser() user: AccessTokenPayload,
    @Param('userId', ParseUUIDPipe) id: string,
  ) {
    return this.chat.open(user.sub, id);
  }
  @Post('messages') async send(
    @CurrentUser() user: AccessTokenPayload,
    @Body() dto: SendMessageDto,
  ) {
    const message = await this.chat.send(user.sub, dto);
    this.gateway.changed([user.sub, dto.receiverId.toLowerCase()]);
    return message;
  }
  @Get('conversations/:id/messages') messages(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ChatMessagesQueryDto,
  ) {
    return this.chat.messages(user.sub, id, query);
  }
  @Post('conversations/:id/read') async read(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReadChatDto,
  ) {
    const result = await this.chat.read(user.sub, id, dto.messageId);
    this.gateway.changed(await this.chat.participants(user.sub, id));
    return result;
  }
}
