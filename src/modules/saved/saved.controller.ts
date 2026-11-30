import {
  Controller,
  Get,
  Put,
  Delete,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth-session.service';
import { SavedService } from './saved.service';
import { ListSavedDto } from './saved.dto';
@Controller('saved')
@UseGuards(JwtAuthGuard)
export class SavedController {
  constructor(private readonly saved: SavedService) {}
  @Get() list(
    @CurrentUser() user: AccessTokenPayload,
    @Query() query: ListSavedDto,
  ) {
    return this.saved.list(user.sub, query);
  }
  @Get(':postId') state(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) id: string,
  ) {
    return this.saved.state(user.sub, id);
  }
  @Put(':postId') save(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) id: string,
  ) {
    return this.saved.save(user.sub, id);
  }
  @Delete(':postId') remove(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) id: string,
  ) {
    return this.saved.remove(user.sub, id);
  }
}
