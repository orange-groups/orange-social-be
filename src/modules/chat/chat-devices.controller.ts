import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth-session.service';
import {
  ChatDevicesService,
  DeviceChallengeDto,
  DeviceDecisionDto,
} from './chat-devices.service';
import { ChatGateway } from './chat.gateway';

@ApiTags('Chat devices')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('chat')
export class ChatDevicesController {
  constructor(
    private readonly devices: ChatDevicesService,
    private readonly gateway: ChatGateway,
  ) {}
  @Get('devices')
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.devices.list(user);
  }
  @Post('devices')
  challenge(
    @CurrentUser() user: AccessTokenPayload,
    @Body() dto: DeviceChallengeDto,
  ) {
    return this.devices.challenge(user, dto);
  }
  @Post('device-requests/:id/decision')
  async decide(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeviceDecisionDto,
  ) {
    const result = await this.devices.decide(user, id, dto);
    this.gateway.changed([user.sub]);
    return result;
  }
}
