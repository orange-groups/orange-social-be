import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export const DEFAULT_SWAGGER_PATH = 'docs';

export function isSwaggerEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.SWAGGER_ENABLED === 'true') {
    return true;
  }
  if (env.SWAGGER_ENABLED === 'false') {
    return false;
  }
  return env.NODE_ENV !== 'production';
}

export function configureSwagger(
  app: INestApplication,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (!isSwaggerEnabled(env)) {
    return null;
  }

  const swaggerPath =
    (env.SWAGGER_PATH?.trim() || DEFAULT_SWAGGER_PATH).replace(
      /^\/+|\/+$/g,
      '',
    ) || DEFAULT_SWAGGER_PATH;

  const config = new DocumentBuilder()
    .setTitle('Orange Social API')
    .setDescription('Orange Social Backend REST API documentation')
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        in: 'header',
      },
      'bearer',
    )
    .addCookieAuth('refresh_token', {
      type: 'apiKey',
      in: 'cookie',
      name: 'refresh_token',
    })
    .addSecurityRequirements('bearer')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup(swaggerPath, app, document, {
    jsonDocumentUrl: `${swaggerPath}-json`,
    swaggerOptions: {
      persistAuthorization: true,
      tagsSorter: 'alpha',
      operationsSorter: 'method',
    },
  });

  return swaggerPath;
}
