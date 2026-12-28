// Which product photos are not on R2 yet, and copying them. No credentials or network setup here
// (see copy-photos.mjs), so it can be run against an in-memory disk.

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const LEGACY_KEY = new RegExp(`^(${UUID})/(display|original)/([^/]+)$`, 'i');

/** Same mapping as `storageKey` in src/modules/productImages/productImages.entity.ts. */
export function r2Key(path) {
  return path.replace(LEGACY_KEY, '$1/r2/$2/$3');
}

/** The paths whose R2 file is not there, one per R2 key. */
export async function findMissing(disk, paths) {
  const onR2 = new Set();
  for await (const entry of disk.listAll()) onR2.add(entry.key);
  const wanted = new Map(paths.map((path) => [r2Key(path), path]));
  return {
    wanted: wanted.size,
    missing: [...wanted].filter(([key]) => !onR2.has(key)).map(([, p]) => p),
  };
}

/**
 * Copies each path with `fetchPhoto(path)`, which answers the bytes, or null when the file is
 * not in Supabase either. Writes only the keys it is given and deletes nothing.
 */
export async function copyPhotos(disk, paths, fetchPhoto, options = {}) {
  const { concurrency = 6, onProgress = () => {} } = options;
  const result = { copied: 0, notFound: [], failed: [] };
  let next = 0;
  let done = 0;

  async function worker() {
    while (next < paths.length) {
      const path = paths[next++];
      try {
        const body = await fetchPhoto(path);
        if (body === null) result.notFound.push(path);
        else {
          await disk.put(r2Key(path), body, { contentType: 'image/jpeg' });
          result.copied++;
        }
      } catch (error) {
        result.failed.push({ path, reason: error.message });
      }
      onProgress(++done, paths.length);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  return result;
}
