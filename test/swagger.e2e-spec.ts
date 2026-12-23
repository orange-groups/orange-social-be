import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureHttpApi } from '../src/common/configure-http-api';
import { configureSwagger } from '../src/common/configure-swagger';
import { DrizzleService } from '../src/database/drizzle.service';

interface OpenApiDocumentBody {
  openapi?: string;
  success?: boolean;
  info?: {
    title?: string;
    version?: string;
  };
  components?: {
    securitySchemes?: Record<string, unknown>;
  };
  paths?: Record<string, unknown>;
}

describe('Swagger UI & OpenAPI JSON (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DrizzleService)
      .useValue({ db: {} })
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    configureHttpApi(app);
  });

  afterEach(async () => {
    await app.close();
  });

  it('serves Swagger UI and OpenAPI JSON in development', async () => {
    const swaggerPath = configureSwagger(app, { NODE_ENV: 'development' });
    await app.init();

    expect(swaggerPath).toBe('docs');

    const uiResponse = await request(app.getHttpServer())
      .get('/docs/')
      .expect(200);
    expect(uiResponse.headers['content-type']).toMatch(/text\/html/);
    expect(uiResponse.text).toContain('Swagger UI');

    const jsonResponse = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200);
    const body = jsonResponse.body as OpenApiDocumentBody;

    expect(body.success).toBeUndefined();
    expect(body.openapi).toBeTruthy();
    expect(body.info?.title).toBe('Orange Social API');
    expect(body.components?.securitySchemes?.bearer).toBeDefined();
    expect(body.paths?.['/health']).toBeDefined();
    expect(body.paths?.['/auth/regis']).toBeDefined();
  });

  it('disables Swagger by default in production', async () => {
    const swaggerPath = configureSwagger(app, { NODE_ENV: 'production' });
    await app.init();

    expect(swaggerPath).toBeNull();
    await request(app.getHttpServer()).get('/docs/').expect(404);
  });

  it('enables Swagger in production when SWAGGER_ENABLED=true', async () => {
    const swaggerPath = configureSwagger(app, {
      NODE_ENV: 'production',
      SWAGGER_ENABLED: 'true',
    });
    await app.init();

    expect(swaggerPath).toBe('docs');
    await request(app.getHttpServer()).get('/docs-json').expect(200);
  });
});
