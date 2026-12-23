import { RecommendedFeedService } from './recommended-feed.service';
import {
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth-session.service';
import { FeedQueryDto } from './dto/feed-query.dto';
import { FeedService } from './feed.service';

@Controller('feed')
@UseGuards(JwtAuthGuard)
export class FeedController {
  constructor(
    private readonly feed: FeedService,
    private readonly recommended: RecommendedFeedService,
  ) {}

  @Get('recommended')
  ranked(
    @CurrentUser() user: AccessTokenPayload,
    @Query() query: FeedQueryDto,
  ) {
    return this.recommended.list(user.sub, query);
  }
  @Get('following')
  following(
    @CurrentUser() user: AccessTokenPayload,
    @Query() query: FeedQueryDto,
  ) {
    return this.feed.getFeed(user.sub, query, 'following_latest');
  }
  @Get('recommended/:sessionId/updates')
  updates(
    @CurrentUser() user: AccessTokenPayload,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ) {
    return this.recommended.updates(user.sub, sessionId);
  }

  @Put('hidden/:postId')
  hide(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) id: string,
  ) {
    return this.recommended.hide(user.sub, id);
  }
  @Delete('hidden/:postId')
  undo(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) id: string,
  ) {
    return this.recommended.undo(user.sub, id);
  }
  @Get()
  list(@CurrentUser() user: AccessTokenPayload, @Query() query: FeedQueryDto) {
    return this.feed.getFeed(user.sub, query);
  }
}
