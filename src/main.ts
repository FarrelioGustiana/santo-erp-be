import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule, ObserveInstrument } from './app.module.js';
import { setupSwagger } from './config/swagger.config.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });
  const config = app.get(ConfigService);

  // Browser origins allowed to call the API, comma-separated. Unset = no CORS.
  const origins = (config.get<string>('CORS_ORIGINS') ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (origins.length > 0) {
    app.enableCors({ origin: origins });
  }

  // Swagger UI is mounted only when a path is configured.
  const docsPath = config.get<string>('SWAGGER_DOCS_PATH')?.trim();
  if (docsPath) {
    setupSwagger(app, docsPath);
  }

  await app.listen(config.get<string>('PORT') ?? 3000);
}
await bootstrap();
