import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth-session.service';
import { ManagedMediaService } from './managed-media.service';
export class UploadAssetDto {
  @IsUUID('4') requestId!: string;
  @IsIn(['story']) purpose!: 'story';
}
class AssetContentQuery {
  @IsOptional()
  @IsIn(['0', '1'])
  preview?: string;
}
@Controller('media/assets')
@UseGuards(JwtAuthGuard)
export class ManagedMediaController {
  constructor(private readonly media: ManagedMediaService) {}
  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 5 * 1024 * 1024 + 1,
        files: 1,
        fields: 2,
        parts: 4,
        fieldSize: 128,
      },
    }),
  )
  upload(
    @CurrentUser() user: AccessTokenPayload,
    @Body() dto: UploadAssetDto,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.media.upload(
      user.sub,
      dto.requestId,
      dto.purpose,
      file?.buffer,
    );
  }
  @Delete(':id') cancel(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.media.cancel(user.sub, id);
  }
  @Get(':id/content') async content(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: AssetContentQuery,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Vary', 'Authorization');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const result = await this.media.content(
      user.sub,
      id,
      query.preview === '1',
    );
    return new StreamableFile(result.bytes, {
      type: result.contentType,
      length: result.bytes.length,
      disposition: 'inline',
    });
  }
}
