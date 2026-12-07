import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ErrorResponse } from '../common/common.contract.js';

type PackageInfo = { name: string; version: string; description: string };

/**
 * Mounts Swagger UI at `path` (JSON at `<path>-json`). Called from `main.ts`
 * only when `SWAGGER_DOCS_PATH` is set, so production can leave it off.
 */
export function setupSwagger(app: INestApplication, path: string): void {
  const pkg = readPackageInfo();

  const config = new DocumentBuilder()
    .setTitle(pkg.name)
    .setDescription(pkg.description)
    .setVersion(pkg.version)
    .addBearerAuth()
    .build();

  SwaggerModule.setup(path, app, () =>
    SwaggerModule.createDocument(app, config, { extraModels: [ErrorResponse] }),
  );
}

function readPackageInfo(): PackageInfo {
  const fallback: PackageInfo = {
    name: 'santo-erp-be',
    version: '0.0.0',
    description: 'SANTO ERP API',
  };

  try {
    // src/config and dist/config are both two levels below package.json.
    const file = join(import.meta.dirname, '..', '..', 'package.json');
    const pkg = JSON.parse(readFileSync(file, 'utf8')) as Partial<PackageInfo>;

    return {
      name: pkg.name || fallback.name,
      version: pkg.version || fallback.version,
      description: pkg.description || fallback.description,
    };
  } catch {
    return fallback;
  }
}
