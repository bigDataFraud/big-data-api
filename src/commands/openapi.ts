import { NestFactory } from '@nestjs/core';
import { writeFileSync, mkdirSync } from 'node:fs';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

async function main() {
  const app = await NestFactory.create(AppModule, { logger: false });
  try {
    // No listen/init: no workers and no connection to the database or Python.
    const document = configureApp(app);
    mkdirSync('docs', { recursive: true });
    writeFileSync(
      'docs/openapi.json',
      JSON.stringify(document, null, 2) + '\n',
    );
  } finally {
    await app.close();
  }
}
void main();
