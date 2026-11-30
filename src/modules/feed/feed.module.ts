import { RecommendationRanker } from './recommendation-ranker';
import { RecommendedFeedService } from './recommended-feed.service';
import { DatabaseModule } from '../../database/database.module';
import { Module } from '@nestjs/common';
import { FeedController } from './feed.controller';
import { FeedService } from './feed.service';
import { AuthModule } from '../auth/auth.module';
import { PostsModule } from '../posts/posts.module';

@Module({
  imports: [AuthModule, PostsModule, DatabaseModule],
  controllers: [FeedController],
  providers: [FeedService, RecommendedFeedService, RecommendationRanker],
})
export class FeedModule {}
