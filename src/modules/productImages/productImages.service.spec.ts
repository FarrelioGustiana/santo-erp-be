import type { ConfigService } from '@nestjs/config';
import { InMemoryDisk, StorageServiceError } from '@nestjs/storage';
import type { Sequelize } from 'sequelize-typescript';
import type { AuthUser } from '../auth/auth.contract.js';
import { ProductImagesService } from './productImages.service.js';

const userId = '0b7c2a5e-1f3d-4c8b-9a6e-2d4f6a8c0e1b';
const file = '5f1e3c7a-9b2d-4e6f-8a0c-1b3d5f7a9c2e.jpg';
const user = { id: userId } as AuthUser;

function service(options: {
  disk?: InMemoryDisk | null;
  publicUrl?: string;
  usedPaths?: string[];
}) {
  const sequelize = {
    query: vi.fn(async () =>
      (options.usedPaths ?? []).map((path) => ({ path })),
    ),
  } as unknown as Sequelize;
  const config = { get: () => options.publicUrl } as unknown as ConfigService;
  return new ProductImagesService(options.disk ?? null, sequelize, config);
}

describe('ProductImagesService', () => {
  it('builds public links on the R2 copy, with or without a trailing slash', () => {
    const images = service({ publicUrl: 'https://img.example.com/' });
    expect(images.imageUrl(`${userId}/display/${file}`)).toBe(
      `https://img.example.com/${userId}/r2/display/${file}`,
    );
    expect(images.imageUrl(`${userId}/r2/original/a b.jpg`)).toBe(
      `https://img.example.com/${userId}/r2/original/a%20b.jpg`,
    );
    expect(images.imageUrl(null)).toBeNull();
    expect(service({}).imageUrl(`${userId}/display/${file}`)).toBeNull();
  });

  it('answers 503 photo_storage_off without R2, but keeps saving products that keep their photo', async () => {
    const images = service({});
    await expect(
      images.createUploads({ displaySize: 1, originalSize: 1 }, user),
    ).rejects.toMatchObject({
      status: 503,
      response: { code: 'photo_storage_off' },
    });
    await expect(
      images.assertUploaded(user, 'display', `${userId}/r2/display/${file}`),
    ).rejects.toMatchObject({ status: 503 });

    const kept = `${userId}/display/${file}`;
    await expect(
      images.assertUploaded(user, 'display', kept, kept),
    ).resolves.toBeUndefined();
    await expect(
      images.assertUploaded(user, 'display', undefined),
    ).resolves.toBeUndefined();
    await expect(images.removeUnused([kept])).resolves.toBeUndefined();
  });

  it('turns an R2 failure into 503 photo_storage_unavailable', async () => {
    const disk = new InMemoryDisk();
    vi.spyOn(disk, 'exists').mockRejectedValue(
      new StorageServiceError('down' as never),
    );
    const images = service({ disk });
    await expect(
      images.assertUploaded(user, 'display', `${userId}/r2/display/${file}`),
    ).rejects.toMatchObject({
      status: 503,
      response: { code: 'photo_storage_unavailable' },
    });
  });

  it('removes only photos no product uses, and never fails the request', async () => {
    const disk = new InMemoryDisk();
    const used = `${userId}/r2/display/${file}`;
    const unused = `${userId}/display/${file}`;
    await disk.put(used, Buffer.from('a'));
    await disk.put(
      `${userId}/r2/display/${file}`.replace('display', 'original'),
      Buffer.from('b'),
    );
    await disk.put(
      `${userId}/r2/display/${file}`.replace(file, `x-${file}`),
      Buffer.from('c'),
    );

    const legacyCopy = `${userId}/r2/display/x-${file}`;
    const images = service({ disk, usedPaths: [used] });
    await images.removeUnused([
      used,
      `${userId}/display/x-${file}`,
      null,
      undefined,
    ]);
    expect(disk.keys()).toContain(used);
    expect(disk.keys()).not.toContain(legacyCopy);

    vi.spyOn(disk, 'delete').mockRejectedValue(new Error('down'));
    await expect(images.removeUnused([unused])).resolves.toBeUndefined();
  });

  it('keeps a file that a product points to under its old-layout path', async () => {
    const disk = new InMemoryDisk();
    const key = `${userId}/r2/display/${file}`;
    await disk.put(key, Buffer.from('a'));
    // Another product still stores the Supabase spelling of the same file.
    const images = service({ disk, usedPaths: [`${userId}/display/${file}`] });
    await images.removeUnused([key]);
    expect(disk.keys()).toContain(key);
  });

  it('refuses a new path that is not your own upload, without asking R2', () => {
    const images = service({ disk: new InMemoryDisk() });
    expect(() =>
      images.assertAllowed(user, 'display', `${userId}/display/${file}`),
    ).toThrow(expect.objectContaining({ status: 422 }) as never);
    expect(() =>
      images.assertAllowed(user, 'display', `${userId}/display/${file}`, `${userId}/display/${file}`),
    ).not.toThrow();
  });
});
