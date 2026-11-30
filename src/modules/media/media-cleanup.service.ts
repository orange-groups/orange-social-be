import { Injectable } from '@nestjs/common';
import { ManagedMediaService } from './managed-media.service';
@Injectable()
export class MediaCleanupService {
  constructor(private readonly media: ManagedMediaService) {}
  async cleanupBatch(limit: number) {
    return this.media.cleanup(limit);
  }
}
