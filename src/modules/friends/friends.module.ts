import { Module } from '@nestjs/common';
import { FriendsController } from './friends.controller';
import { FriendsService } from './friends.service';
import { FollowsController } from './follows.controller';
import { FollowsService } from './follows.service';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { FriendsRepository } from './repositories/friends.repository';

@Module({
  imports: [AuthModule, NotificationsModule],
  controllers: [FriendsController, FollowsController],
  providers: [FriendsService, FriendsRepository, FollowsService],
  exports: [FriendsService, FollowsService],
})
export class FriendsModule {}
