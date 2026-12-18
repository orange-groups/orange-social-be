import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ManagedMediaService } from './modules/media/managed-media.service';

async function cleanupStories() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['warn', 'error'],
  });
  try {
    const result = await app.get(ManagedMediaService).cleanup(20);
    process.stdout.write(`${JSON.stringify(result)}\n`);
    if (result.failed) process.exitCode = 1;
  } finally {
    await app.close();
  }
}

void cleanupStories().catch(() => {
  process.stderr.write(
    'Story cleanup failed. Check database and media configuration.\n',
  );
  process.exitCode = 1;
});
