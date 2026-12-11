import { randomUUID } from 'node:crypto';

/**
 * Product photos on Cloudflare R2. Each product has two JPEGs, made in the browser: the
 * `display` copy (list and detail screens) and the `original` (download). The database stores
 * the object key, never a URL.
 */
export const IMAGE_KINDS = ['display', 'original'] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

export const IMAGE_CONTENT_TYPE = 'image/jpeg';

/** The browser shrinks photos to ≤300 KB (display) and ≤750 KB (original); these leave headroom. */
export const IMAGE_MAX_BYTES: Record<ImageKind, number> = {
  display: 512 * 1024,
  original: 1024 * 1024,
};

/** How long an upload link stays valid. Uploads start right after the link is handed out. */
export const UPLOAD_LINK_TTL = '10m';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** Keys written by the old app to Supabase Storage: `<userId>/<kind>/<file>`. */
const LEGACY_KEY = new RegExp(`^(${UUID})/(display|original)/([^/]+)$`, 'i');

/**
 * Where a stored path lives on R2. The November copy from Supabase put every old file under an
 * extra `r2/` segment (`<userId>/r2/<kind>/<file>`), and new uploads use that layout too, so the
 * database never needs rewriting: old paths are mapped here, new ones pass through unchanged.
 */
export function storageKey(path: string): string {
  return path.replace(LEGACY_KEY, '$1/r2/$2/$3');
}

const R2_KEY = new RegExp(`^(${UUID})/r2/(display|original)/([^/]+)$`, 'i');

/** The old-layout path that `storageKey` maps onto `key`, or null when there is none. */
export function legacyPath(key: string): string | null {
  return R2_KEY.test(key) ? key.replace(R2_KEY, '$1/$2/$3') : null;
}

/** A fresh key in the uploader's own folder. */
export function newImageKey(userId: string, kind: ImageKind): string {
  return `${userId.toLowerCase()}/r2/${kind}/${randomUUID()}.jpg`;
}

/** Whether `path` is a key `newImageKey(userId, kind)` could have made. */
export function isOwnImageKey(
  userId: string,
  kind: ImageKind,
  path: string,
): boolean {
  const pattern = new RegExp(`^${UUID}/r2/${kind}/${UUID}\\.jpg$`);
  return (
    pattern.test(path) && path.startsWith(`${userId.toLowerCase()}/r2/${kind}/`)
  );
}
