import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { MediaCleanupService } from './modules/media/media-cleanup.service';
import { RecommendedFeedService } from './modules/feed/recommended-feed.service';

async function cleanup() {
  const limit = Number(process.argv[2] ?? 20);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new Error('Usage: node dist/cleanup.js [limit 1..100]');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['warn', 'error'],
  });
  try {
    const media = await app.get(MediaCleanupService).cleanupBatch(limit);
    const sessions = await app
      .get(RecommendedFeedService)
      .cleanupSessions(limit);
    process.stdout.write(`${JSON.stringify({ media, sessions })}\n`);
  } finally {
    await app.close();
  }
}
void cleanup().catch(() => {
  process.stderr.write(
    'Cleanup failed; retry after checking database/provider configuration.\n',
  );
  process.exitCode = 1;
});
