import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { createHttpRequestLogger } from './common/middleware/http-request-logger';
import { configureHttpApi } from './common/configure-http-api';
import { configureSwagger } from './common/configure-swagger';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  configureHttpApi(app);
  app.use(createHttpRequestLogger());
  app.use(cookieParser());

  const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:5173';
  app.enableCors({
    origin: new URL(frontendUrl).origin,
    credentials: true,
    exposedHeaders: ['Retry-After'],
  });

  const swaggerPath = configureSwagger(app);
  const port = process.env.PORT ?? 3000;
  await app.listen(port);

  if (swaggerPath) {
    Logger.log(
      `Swagger UI available at http://localhost:${port}/${swaggerPath}`,
      'Bootstrap',
    );
  }
}
void bootstrap();
