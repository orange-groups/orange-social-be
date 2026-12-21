import { Module } from '@nestjs/common';
import { PostsController, PublicPostsController } from './posts.controller';
import { PostsService } from './posts.service';
import { AuthModule } from '../auth/auth.module';
import { MediaModule } from '../media/media.module';
import { PostsRepository } from './repositories/posts.repository';

@Module({
  imports: [AuthModule, MediaModule],
  controllers: [PostsController, PublicPostsController],
  providers: [PostsService, PostsRepository],
  exports: [PostsService],
})
export class PostsModule {}
