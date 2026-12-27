import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuthModule } from '../auth/auth.module';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { ChatGateway } from './chat.gateway';
import { ChatDevicesController } from './chat-devices.controller';
import { ChatDevicesService } from './chat-devices.service';
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [ChatController, ChatDevicesController],
  providers: [ChatService, ChatGateway, ChatDevicesService],
})
export class ChatModule {}
