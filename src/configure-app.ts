import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { envs } from './config/envs';
import { enrichOpenApi } from './openapi';

export function configureApp(app: INestApplication) {
  app.enableCors({
    origin: envs.corsOrigins,
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type'],
  });
  app.enableShutdownHooks();
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Detección de fraude financiero')
      .setVersion('1.0.0')
      .setDescription(
        'Contrato Next.js → NestJS. Guía completa: docs/api.md. Fechas America/Bogota; montos COP. Bearer obligatorio salvo auth/register, auth/login y health.',
      )
      .addBearerAuth()
      .build(),
  );
  enrichOpenApi(document);
  SwaggerModule.setup('docs', app, document);
  return document;
}
