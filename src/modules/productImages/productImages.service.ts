import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/sequelize';
import { StorageError, type StorageDisk } from '@nestjs/storage';
import { QueryTypes } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import { PHOTO_DISK } from '../../config/storage.config.js';
import type { AuthUser } from '../auth/auth.contract.js';
import type {
  ProductImageDiscardRequest,
  ProductImageDiscardResponse,
  ProductImageUploadLink,
  ProductImageUploadRequest,
  ProductImageUploadResponse,
} from './productImages.contract.js';
import {
  IMAGE_CONTENT_TYPE,
  IMAGE_KINDS,
  type ImageKind,
  isOwnImageKey,
  newImageKey,
  legacyPath,
  storageKey,
  UPLOAD_LINK_TTL,
} from './productImages.entity.js';

/** Both ways a stored path can name the same file: as given, and its old-layout form. */
function pathSpellings(path: string): string[] {
  const legacy = legacyPath(storageKey(path));
  return legacy === null ? [path] : [path, legacy];
}

@Injectable()
export class ProductImagesService {
  private readonly logger = new Logger(ProductImagesService.name);
  private readonly publicBase: string | null;

  constructor(
    @Inject(PHOTO_DISK) private readonly disk: StorageDisk | null,
    @InjectConnection() private readonly sequelize: Sequelize,
    config: ConfigService,
  ) {
    const base = config.get<string>('R2_PUBLIC_URL')?.trim() ?? '';
    this.publicBase = base === '' ? null : base.replace(/\/+$/, '');
  }

  /** The public link of a stored path, or null (no photo, or no `R2_PUBLIC_URL`). */
  imageUrl(path: string | null): string | null {
    if (path === null || this.publicBase === null) return null;
    const key = storageKey(path).split('/').map(encodeURIComponent).join('/');
    return `${this.publicBase}/${key}`;
  }

  /**
   * Two upload links, one per photo, in the caller's own folder. Each accepts exactly one
   * `PUT` of a JPEG of the declared size before it expires (R2 refuses anything else with 403).
   */
  async createUploads(
    params: ProductImageUploadRequest,
    user: AuthUser,
  ): Promise<ProductImageUploadResponse> {
    const disk = this.requireDisk();
    const sizes: Record<ImageKind, number> = {
      display: params.displaySize,
      original: params.originalSize,
    };

    const [display, original] = await Promise.all(
      IMAGE_KINDS.map(async (kind): Promise<ProductImageUploadLink> => {
        const path = newImageKey(user.id, kind);
        const signed = await this.storage(() =>
          disk.signedUpload(path, {
            contentType: IMAGE_CONTENT_TYPE,
            contentLength: sizes[kind],
            expiresIn: UPLOAD_LINK_TTL,
          }),
        );
        return {
          path,
          url: signed.url,
          method: signed.method,
          headers: signed.headers,
          expiresAt: signed.expiresAt,
        };
      }),
    );

    this.logger.log('Photo upload links issued', { userId: user.id });
    return { display, original };
  }

  /**
   * Whether a product may be saved with `path`: a path the product already has is kept as it
   * is; a new one must be the caller's own upload of that kind. No network call, so it can run
   * while the product row is locked.
   */
  assertAllowed(
    user: AuthUser,
    kind: ImageKind,
    path: string | null | undefined,
    currentPath: string | null | undefined = null,
  ): void {
    if (path === null || path === undefined || path === currentPath) return;
    if (isOwnImageKey(user.id, kind, path)) return;
    throw new UnprocessableEntityException({
      code: 'image_path_invalid',
      message: `The ${kind} photo must be one you uploaded with POST /products/images/uploads`,
      errors: [],
    });
  }

  /**
   * That a new photo really is on R2. Call before the write transaction (it is a network call);
   * a path the product already has (`currentPath`) is not checked.
   */
  async assertUploaded(
    user: AuthUser,
    kind: ImageKind,
    path: string | null | undefined,
    currentPath: string | null | undefined = null,
  ): Promise<void> {
    if (path === null || path === undefined || path === currentPath) return;
    this.assertAllowed(user, kind, path);

    const disk = this.requireDisk();
    if (!(await this.storage(() => disk.exists(storageKey(path))))) {
      throw new UnprocessableEntityException({
        code: 'image_not_uploaded',
        message: `The ${kind} photo has not been uploaded yet`,
        errors: [],
      });
    }
  }

  /**
   * After a product stopped using some photos (changed or deleted): removes the files no
   * product uses any more. Never fails the request; a file left behind is only logged.
   */
  async removeUnused(paths: (string | null | undefined)[]): Promise<void> {
    const candidates = [
      ...new Set(paths.filter((path): path is string => !!path)),
    ];
    if (candidates.length === 0 || this.disk === null) return;

    try {
      const unused = await this.unusedPaths(candidates);
      if (unused.length > 0) await this.disk.delete(unused.map(storageKey));
    } catch (error) {
      this.logger.warn('Old product photos were not removed', {
        count: candidates.length,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  }

  /** Removes the caller's own uploads that no product uses (a save that failed or was cancelled). */
  async discard(
    params: ProductImageDiscardRequest,
    user: AuthUser,
  ): Promise<ProductImageDiscardResponse> {
    const disk = this.requireDisk();
    const own = [...new Set(params.paths)].filter((path) =>
      IMAGE_KINDS.some((kind) => isOwnImageKey(user.id, kind, path)),
    );
    if (own.length === 0) return { removed: 0 };

    const unused = await this.unusedPaths(own);
    if (unused.length > 0) {
      await this.storage(() => disk.delete(unused.map(storageKey)));
    }
    return { removed: unused.length };
  }

  /**
   * The paths among `paths` whose R2 file no product (active or archived) points to. Compared
   * by R2 key, because an old-layout path and its `r2/` form name the same file.
   */
  private async unusedPaths(paths: string[]): Promise<string[]> {
    const spellings = [...new Set(paths.flatMap(pathSpellings))];
    const rows = await this.sequelize.query<{ path: string }>(
      `select image_path as path from public.products where image_path in (:spellings)
       union
       select original_image_path from public.products where original_image_path in (:spellings)`,
      { type: QueryTypes.SELECT, replacements: { spellings } },
    );
    const used = new Set(rows.map((row) => storageKey(row.path)));
    return paths.filter((path) => !used.has(storageKey(path)));
  }

  private requireDisk(): StorageDisk {
    if (this.disk === null) {
      throw new ServiceUnavailableException({
        code: 'photo_storage_off',
        message: 'Photo storage is not configured on this server',
      });
    }
    return this.disk;
  }

  /** R2 errors (down, bad key, refused) become a 503 instead of an unexplained 500. */
  private async storage<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof StorageError)) throw error;
      // The name only: messages can carry the endpoint (account id).
      this.logger.error('Photo storage request failed', { error: error.name });
      throw new ServiceUnavailableException({
        code: 'photo_storage_unavailable',
        message: 'Photo storage is not reachable, try again',
      });
    }
  }
}
