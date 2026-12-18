import { Module } from '@nestjs/common';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { AuthModule } from '../auth/auth.module';
import { CloudinaryService } from './cloudinary.service';
import { MediaCleanupService } from './media-cleanup.service';
import { MediaUploadRepository } from './repositories/media-upload.repository';
import { ManagedMediaController } from './managed-media.controller';
import { ManagedMediaService } from './managed-media.service';

@Module({
  imports: [AuthModule],
  controllers: [MediaController, ManagedMediaController],
  providers: [
    MediaService,
    ManagedMediaService,
    CloudinaryService,
    MediaCleanupService,
    MediaUploadRepository,
  ],
  exports: [MediaService, ManagedMediaService],
})
export class MediaModule {}
