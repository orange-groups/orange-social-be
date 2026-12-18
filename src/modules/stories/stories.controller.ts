import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth-session.service';
import { CreateStoryDto, DisplayStoryDto, StoryPageDto } from './stories.dto';
import { StoriesService } from './stories.service';
@Controller('stories')
@UseGuards(JwtAuthGuard)
export class StoriesController {
  constructor(private readonly stories: StoriesService) {}
  @Post() create(
    @CurrentUser() u: AccessTokenPayload,
    @Body() dto: CreateStoryDto,
  ) {
    return this.stories.create(u.sub, dto);
  }
  @Header('Cache-Control', 'private, no-store')
  @Get()
  list(@CurrentUser() u: AccessTokenPayload, @Query() query: StoryPageDto) {
    return this.stories.list(u.sub, query);
  }
  @Header('Cache-Control', 'private, no-store')
  @Get(':id')
  get(
    @CurrentUser() u: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.stories.get(u.sub, id);
  }
  @Post(':id/views') view(
    @CurrentUser() u: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DisplayStoryDto,
  ) {
    return this.stories.view(u.sub, id, dto);
  }
  @Header('Cache-Control', 'private, no-store')
  @Get(':id/views')
  viewers(
    @CurrentUser() u: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: StoryPageDto,
  ) {
    return this.stories.viewers(u.sub, id, query);
  }
  @Delete(':id') remove(
    @CurrentUser() u: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.stories.remove(u.sub, id);
  }
}
