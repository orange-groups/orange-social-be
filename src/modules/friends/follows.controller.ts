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
import { CursorPaginationDto } from '../../common/dto/cursor-pagination.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { WriteRateGuard } from '../../common/guards/write-rate.guard';
import type { AccessTokenPayload } from '../auth/auth-session.service';
import { FollowsService } from './follows.service';

@Controller('follows')
@UseGuards(JwtAuthGuard)
export class FollowsController {
  constructor(private readonly follows: FollowsService) {}

  @Get()
  list(
    @CurrentUser() user: AccessTokenPayload,
    @Query() query: CursorPaginationDto,
  ) {
    return this.follows.list(user.sub, query);
  }

  @Put(':userId')
  @UseGuards(new WriteRateGuard(20))
  follow(
    @CurrentUser() user: AccessTokenPayload,
    @Param('userId', ParseUUIDPipe) target: string,
  ) {
    return this.follows.set(user.sub, target, true);
  }

  @Delete(':userId')
  unfollow(
    @CurrentUser() user: AccessTokenPayload,
    @Param('userId', ParseUUIDPipe) target: string,
  ) {
    return this.follows.set(user.sub, target, false);
  }
}
