import {
  Body,
  Controller,
  Delete,
  Param,
  ParseUUIDPipe,
  Put,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { WriteRateGuard } from '../../common/guards/write-rate.guard';
import type { AccessTokenPayload } from '../auth/auth-session.service';
import { ReactionsService } from './reactions.service';
import { SetReactionDto } from './dto/set-reaction.dto';

@Controller('posts/:postId/reaction')
@UseGuards(JwtAuthGuard)
export class ReactionsController {
  constructor(private readonly reactions: ReactionsService) {}

  @Put()
  @UseGuards(new WriteRateGuard(60))
  set(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() dto: SetReactionDto,
  ) {
    return this.reactions.set(user.sub, postId, dto.type ?? 'love');
  }

  @Delete()
  remove(
    @CurrentUser() user: AccessTokenPayload,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.reactions.remove(user.sub, postId);
  }
}
