import { Module } from '@nestjs/common';
import { BlocksController } from './blocks.controller';
import { BlocksService } from './blocks.service';
import { FriendsController } from './friends.controller';
import { FriendsService } from './friends.service';
import { FollowsController } from './follows.controller';
import { FollowsService } from './follows.service';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { FriendsRepository } from './repositories/friends.repository';

@Module({
  imports: [AuthModule, NotificationsModule],
  controllers: [FriendsController, FollowsController, BlocksController],
  providers: [FriendsService, FriendsRepository, FollowsService, BlocksService],
  exports: [FriendsService, FollowsService],
})
export class FriendsModule {}
