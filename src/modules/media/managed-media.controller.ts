import {
  Body,
  BadRequestException,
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
import { IsIn, IsUUID, IsInt, Min, Max } from 'class-validator';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth-session.service';
import { ManagedMediaService } from './managed-media.service';
export class UploadAssetDto {
  @IsUUID('4') requestId!: string;
  @IsIn(['post', 'story']) purpose!: 'post' | 'story';
}
export class PrepareAssetDto {
  @IsUUID('4') requestId!: string;
  @IsIn(['post', 'story', 'avatar', 'cover']) purpose!:
    'post' | 'story' | 'avatar' | 'cover';
  @IsIn(['image', 'video']) type!: 'image' | 'video';
  @IsInt() @Min(1) @Max(20 * 1024 * 1024) bytes!: number;
}
export class CompleteAssetDto {}
function streamAsset(
  response: Response,
  result: { bytes: Buffer; contentType: string },
) {
  response.setHeader('Cache-Control', 'private, no-store');
  response.setHeader('Vary', 'Authorization');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  return new StreamableFile(result.bytes, {
    type: result.contentType,
    length: result.bytes.length,
    disposition: 'inline',
  });
}

@Controller('media/public/assets')
export class PublicMediaController {
  constructor(private readonly media: ManagedMediaService) {}

  @Get(':id/content')
  async content(
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return streamAsset(response, await this.media.publicPostContent(id));
  }
}

@Controller('media/assets')
@UseGuards(JwtAuthGuard)
export class ManagedMediaController {
  constructor(private readonly media: ManagedMediaService) {}
  @Post('prepare')
  prepare(
    @CurrentUser() user: AccessTokenPayload,
    @Body() dto: PrepareAssetDto,
  ) {
    return this.media.prepare(user.sub, dto);
  }
  @Post(':id/complete')
  complete(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteAssetDto,
  ) {
    if (!dto || Object.keys(dto).length) throw new BadRequestException();
    return this.media.complete(user.sub, id);
  }
  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 20 * 1024 * 1024, files: 1, fields: 2, parts: 3 },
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
    @Query('preview') preview: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.media.content(user.sub, id, preview === '1');
    return streamAsset(response, result);
  }
}
