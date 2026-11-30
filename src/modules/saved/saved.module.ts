import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PostsModule } from '../posts/posts.module';
import { SavedController } from './saved.controller';
import { SavedService } from './saved.service';
@Module({
  imports: [AuthModule, PostsModule],
  controllers: [SavedController],
  providers: [SavedService],
})
export class SavedModule {}
