import { Module } from '@nestjs/common';
import {
  ProfileController,
  PublicProfileController,
} from './profile.controller';
import { ProfileService } from './profile.service';
import { AuthModule } from '../auth/auth.module';
import { FriendsModule } from '../friends/friends.module';
import { MediaModule } from '../media/media.module';

@Module({
  imports: [AuthModule, FriendsModule, MediaModule],
  controllers: [ProfileController, PublicProfileController],
  providers: [ProfileService],
})
export class ProfileModule {}
