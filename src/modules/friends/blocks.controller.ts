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
import { BlocksService } from './blocks.service';

@Controller('blocks')
@UseGuards(JwtAuthGuard)
export class BlocksController {
  constructor(private readonly blocks: BlocksService) {}

  @Get()
  list(
    @CurrentUser() user: AccessTokenPayload,
    @Query() query: CursorPaginationDto,
  ) {
    return this.blocks.list(user.sub, query);
  }

  @Put(':userId')
  @UseGuards(new WriteRateGuard(20))
  block(
    @CurrentUser() user: AccessTokenPayload,
    @Param('userId', ParseUUIDPipe) target: string,
  ) {
    return this.blocks.set(user.sub, target, true);
  }

  @Delete(':userId')
  unblock(
    @CurrentUser() user: AccessTokenPayload,
    @Param('userId', ParseUUIDPipe) target: string,
  ) {
    return this.blocks.set(user.sub, target, false);
  }
}
