import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth-session.service';
import { MAX_POST_FILES, MAX_POST_MEDIA_BYTES } from '../media/media.service';
import { UpdatePostDto } from './dto/update-post.dto';
import { CreatePostDto } from './dto/create-post.dto';
import {
  ListOwnPostsDto,
  ListPostsDto,
  ListPublicPostsDto,
} from './dto/list-posts.dto';
import { LookupPostsDto } from './dto/lookup-posts.dto';
import { CheckFeedPostsDto, CheckPublicPostsDto } from './dto/check-posts.dto';
import { PostsService } from './posts.service';

@Controller('public/posts')
export class PublicPostsController {
  constructor(private readonly posts: PostsService) {}

  @Post('changes')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  changes(@Body() dto: CheckPublicPostsDto) {
    return this.posts.checkFeedPosts(null, dto.items);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Query() query: ListPublicPostsDto) {
    return this.posts.listPublicPosts(query);
  }

  @Get(':postId')
  @Header('Cache-Control', 'no-store')
  getById(@Param('postId', ParseUUIDPipe) postId: string) {
    return this.posts.getVisiblePost(null, postId);
  }
}

@Controller('posts')
@UseGuards(JwtAuthGuard)
export class PostsController {
  constructor(private readonly posts: PostsService) {}

  @Post()
  @UseInterceptors(
    FilesInterceptor('files', MAX_POST_FILES, {
      limits: {
        fileSize: MAX_POST_MEDIA_BYTES + 1,
        files: MAX_POST_FILES,
        fields: 5,
        fieldSize: 24 * 1024,
        parts: MAX_POST_FILES + 6,
      },
    }),
  )
  create(
    @CurrentUser() user: AccessTokenPayload,
    @Body() dto: CreatePostDto,
    @UploadedFiles() files?: { buffer: Buffer }[],
  ) {
    return this.posts.createPost(
      user.sub,
      dto,
      files?.map(({ buffer }) => buffer) ?? [],
    );
  }

  @Post('lookup')
  @HttpCode(200)
  lookup(@CurrentUser() user: AccessTokenPayload, @Body() dto: LookupPostsDto) {
    return this.posts.listVisibleByIds(
      user.sub,
      dto.ids.map((id) => id.toLowerCase()),
      dto.friendsOnly === true,
    );
  }

  @Post('changes')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  changes(
    @CurrentUser() user: AccessTokenPayload,
    @Body() dto: CheckFeedPostsDto,
  ) {
    return this.posts.checkFeedPosts(user.sub, dto.items, dto.feed);
  }

  @Get('me')
  listMine(
    @CurrentUser() user: AccessTokenPayload,
    @Query() query: ListOwnPostsDto,
  ) {
    return this.posts.listOwnPosts(user.sub, query);
  }

  @Get()
  listByAuthor(
    @CurrentUser() user: AccessTokenPayload,
    @Query() query: ListPostsDto,
  ) {
    return this.posts.listPublicByAuthor(query.authorId, query, user.sub);
  }

  @Get(':postId')
  getOne(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.posts.getVisiblePost(user.sub, postId);
  }

  @Patch(':postId')
  update(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: UpdatePostDto,
  ) {
    return this.posts.updatePost(user.sub, postId, dto);
  }

  @Delete(':postId')
  remove(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.posts.deleteOwnPost(user.sub, postId);
  }
}
