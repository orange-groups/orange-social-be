import {
  Body,
  Patch,
  Delete,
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
import { CommentsService } from './comments.service';
import {
  CreatePostCommentDto,
  UpdatePostCommentDto,
  ListPostCommentsDto,
} from './dto/post-comment.dto';

@Controller('posts/:postId/comments')
@UseGuards(JwtAuthGuard)
export class CommentsController {
  constructor(private readonly comments: CommentsService) {}

  @Get()
  list(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Query() query: ListPostCommentsDto,
  ) {
    return this.comments.list(user.sub, postId, query);
  }

  @Get(':commentId/replies')
  replies(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Param('commentId', ParseUUIDPipe) id: string,
    @Query() query: ListPostCommentsDto,
  ) {
    return this.comments.list(user.sub, postId, query, id);
  }
  @Patch(':commentId')
  update(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Param('commentId', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePostCommentDto,
  ) {
    return this.comments.update(user.sub, postId, id, dto);
  }
  @Delete(':commentId')
  remove(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Param('commentId', ParseUUIDPipe) id: string,
  ) {
    return this.comments.remove(user.sub, postId, id);
  }

  @Post()
  create(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: CreatePostCommentDto,
  ) {
    return this.comments.create(user.sub, postId, dto);
  }
}
