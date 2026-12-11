import type { ConfigService } from '@nestjs/config';
import { S3Disk, type StorageDisk } from '@nestjs/storage';

/** Injection token of the product-photo disk, or `null` when R2 is not configured. */
export const PHOTO_DISK = Symbol('PHOTO_DISK');

/** The R2 variables that must be set together (the public URL is separate: it only builds links). */
export const R2_CONNECTION_KEYS = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET',
] as const;

/**
 * The Cloudflare R2 bucket holding product photos, through `@nestjs/storage` (signs S3 requests
 * itself, no AWS SDK). Without the R2 variables photo uploads answer 503, and products still work.
 * The API token needs Object Read & Write on the bucket; `exists()` also needs it to list.
 */
export function photoDisk(config: ConfigService): StorageDisk | null {
  const value = (key: string) => config.get<string>(key)?.trim() ?? '';
  if (R2_CONNECTION_KEYS.some((key) => value(key) === '')) return null;

  return new S3Disk({
    bucket: value('R2_BUCKET'),
    region: 'auto',
    endpoint: `https://${value('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: value('R2_ACCESS_KEY_ID'),
      secretAccessKey: value('R2_SECRET_ACCESS_KEY'),
    },
    timeout: '15s',
  });
}
