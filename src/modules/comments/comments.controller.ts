import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
  EditPostCommentDto,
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

  @Post()
  create(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: CreatePostCommentDto,
  ) {
    return this.comments.create(user.sub, postId, dto);
  }

  @Patch(':commentId')
  edit(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Body() dto: EditPostCommentDto,
  ) {
    return this.comments.edit(user.sub, postId, commentId, dto.content);
  }

  @Delete(':commentId')
  remove(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
  ) {
    return this.comments.remove(user.sub, postId, commentId);
  }
}
