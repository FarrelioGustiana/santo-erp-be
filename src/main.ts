import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule, ObserveInstrument } from './app.module.js';
import { applyBodyLimits } from './config/http.config.js';
import { setupSwagger } from './config/swagger.config.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
  });
  const config = app.get(ConfigService);
  applyBodyLimits(app);

  // Behind Caddy the socket address is the proxy's: trust exactly that many hops, so `req.ip`
  // (rate limits, logs) is the caller's real address and cannot be forged by an extra header.
  const proxyHops = Number(config.get<string>('TRUST_PROXY') || 0);
  if (proxyHops > 0) app.set('trust proxy', proxyHops);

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
