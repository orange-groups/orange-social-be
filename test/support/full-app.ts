import cookieParser from 'cookie-parser';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { App } from 'supertest/types';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { DrizzleService } from '../../src/database/drizzle.service';
import { configureHttpApi } from '../../src/common/configure-http-api';
import { CloudinaryService } from '../../src/modules/media/cloudinary.service';
import type { FullDatabase } from './full-postgres';

export const FIXTURE_PASSWORD = 'Local-only-123!';
export const LOCAL_CONFIG: Record<string, string> = {
  NODE_ENV: 'test',
  FRONTEND_URL: 'http://localhost:4318',
  JWT_ACCESS_SECRET: 'full-qa-local-access-secret',
  JWT_REFRESH_SECRET: 'full-qa-local-refresh-secret',
};

/** Real auth, repositories and domain services. Only cloud storage is replaced. */
export async function createFullApp(
  database: FullDatabase,
  options: { cloud?: object } = {},
) {
  const previous = process.cwd();
  let appModule: typeof import('../../src/app.module');
  // AppModule config is evaluated from an env-free directory, then fully overridden.
  try {
    process.chdir(tmpdir());
    const load = createRequire(__filename);
    appModule = load(
      '../../src/app.module',
    ) as typeof import('../../src/app.module');
  } finally {
    process.chdir(previous);
  }
  const config = {
    get: (key: string) => LOCAL_CONFIG[key],
    getOrThrow: (key: string) => {
      if (!(key in LOCAL_CONFIG))
        throw new Error(`Missing isolated config: ${key}`);
      return LOCAL_CONFIG[key];
    },
  };
  const cloud = new Proxy(
    {},
    {
      get: (_target, method) => {
        // Nest probes lifecycle/then properties; these are not provider API calls.
        if (
          typeof method !== 'string' ||
          [
            'then',
            'onModuleInit',
            'onModuleDestroy',
            'onApplicationBootstrap',
            'beforeApplicationShutdown',
            'onApplicationShutdown',
          ].includes(method)
        )
          return undefined;
        return () => {
          throw new Error(
            `Cloudinary ${method} disabled by isolated test harness`,
          );
        };
      },
    },
  );
  const module = await Test.createTestingModule({
    imports: [appModule.AppModule],
  })
    .overrideProvider(ConfigService)
    .useValue(config)
    .overrideProvider(DrizzleService)
    .useValue(database.provider)
    .overrideProvider(CloudinaryService)
    .useValue(options.cloud ?? cloud)
    .compile();
  const app: INestApplication<App> = module.createNestApplication();
  app.use(cookieParser());
  configureHttpApi(app);
  app.enableCors({
    origin: LOCAL_CONFIG.FRONTEND_URL,
    credentials: true,
    exposedHeaders: ['Retry-After'],
  });
  await app.init();
  return { app, module };
}
