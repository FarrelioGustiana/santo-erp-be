import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/sequelize';
import { InMemoryDisk } from '@nestjs/storage';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Sequelize } from 'sequelize-typescript';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PHOTO_DISK } from '../src/config/storage.config.js';
import { PERMISSION } from '../src/modules/auth/permission.constant.js';
import { createEmployee, removeTestUsers, type TestUser } from './testUsers.js';

// Product photos. R2 is replaced by an in-memory disk, so nothing reaches a real bucket. The
// products are the test users' own and removeTestUsers() deletes them.
describe('Product photos (e2e)', { timeout: 30_000 }, () => {
  let app: INestApplication<App>;
  let sequelize: Sequelize;
  const disk = new InMemoryDisk({
    signedUrls: {
      baseUrl: 'http://localhost/e2e-uploads',
      keys: ['e2e-signing-key-0123456789abcdef0123'],
    },
  });
  const users: TestUser[] = [];
  let manager: TestUser;
  let other: TestUser;
  let viewer: TestUser;

  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    token?: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())[method](path);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return body ? req.send(body) : req;
  };

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

  /** Asks for a link pair and "uploads" both files, as the browser would. */
  async function uploadPair(user: TestUser, upload = true) {
    const response = await call(
      'post',
      '/products/images/uploads',
      user.token,
      {
        displaySize: jpeg.length,
        originalSize: jpeg.length,
      },
    ).expect(201);
    const { display, original } = response.body.payload;
    if (upload) {
      await disk.put(display.path, jpeg);
      await disk.put(original.path, jpeg);
    }
    return {
      display: display.path as string,
      original: original.path as string,
    };
  }

  const product = (
    name: string,
    images: { display?: string; original?: string },
  ) => ({
    name,
    imagePath: images.display,
    originalImagePath: images.original,
    sellPrice: 0,
    workshopPrice: 0,
    wholesalePrice: 0,
    wholesaleMinimumQuantity: 1,
    stock: 0,
    minimumStock: 0,
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(PHOTO_DISK)
      .useValue(disk)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    sequelize = app.get<Sequelize>(getConnectionToken());

    const keys = [PERMISSION.PRODUCTS_VIEW, PERMISSION.PRODUCTS_MANAGE];
    manager = await createEmployee(app, sequelize, keys);
    other = await createEmployee(app, sequelize, keys);
    viewer = await createEmployee(app, sequelize, [PERMISSION.PRODUCTS_VIEW]);
    users.push(manager, other, viewer);
  });

  afterAll(async () => {
    if (sequelize) await removeTestUsers(sequelize, users);
    await app?.close();
  });

  it('gives upload links only to product managers, for sane sizes', async () => {
    await call('post', '/products/images/uploads', undefined, {
      displaySize: 1,
      originalSize: 1,
    }).expect(401);
    await call('post', '/products/images/uploads', viewer.token, {
      displaySize: 1,
      originalSize: 1,
    }).expect(403);
    await call('post', '/products/images/uploads', manager.token, {
      displaySize: 512 * 1024 + 1,
      originalSize: 1,
    }).expect(422);
    await call('post', '/products/images/uploads', manager.token, {
      displaySize: 0,
      originalSize: 1,
    }).expect(422);

    const response = await call(
      'post',
      '/products/images/uploads',
      manager.token,
      {
        displaySize: 1000,
        originalSize: 2000,
      },
    ).expect(201);
    const { display, original } = response.body.payload;
    expect(display.path).toMatch(
      new RegExp(`^${manager.userId}/r2/display/[0-9a-f-]{36}\\.jpg$`),
    );
    expect(original.path).toMatch(
      new RegExp(`^${manager.userId}/r2/original/[0-9a-f-]{36}\\.jpg$`),
    );
    expect(display.method).toBe('PUT');
    expect(display.url).toContain('http://localhost/e2e-uploads');
    expect(new Date(display.expiresAt).getTime()).toBeGreaterThan(Date.now());
    // Signed for that type and size only.
    const claims = disk.verifySignedUrl(original.url, 'PUT');
    expect(claims).toMatchObject({
      contentType: 'image/jpeg',
      contentLength: 2000,
    });
  });

  it('saves only your own uploaded photos, and removes replaced and deleted ones', async () => {
    const name = `e2e-photo-${manager.userId.slice(0, 8)}`;

    // Links issued but nothing uploaded yet.
    const notUploaded = await uploadPair(manager, false);
    const missing = await call(
      'post',
      '/products',
      manager.token,
      product(name, notUploaded),
    ).expect(422);
    expect(missing.body.code).toBe('image_not_uploaded');

    // Someone else's upload, a path outside the r2 layout, the wrong kind.
    const othersPair = await uploadPair(other);
    for (const images of [
      { display: othersPair.display },
      { display: `${manager.userId}/display/x.jpg` },
      { original: (await uploadPair(manager)).display },
    ]) {
      const refused = await call(
        'post',
        '/products',
        manager.token,
        product(name, images),
      ).expect(422);
      expect(refused.body.code).toBe('image_path_invalid');
    }

    const first = await uploadPair(manager);
    const created = await call(
      'post',
      '/products',
      manager.token,
      product(name, first),
    ).expect(201);
    const productId = created.body.payload.id;
    expect(created.body.payload).toMatchObject({
      imagePath: first.display,
      originalImagePath: first.original,
    });
    const url = created.body.payload.imageUrl;
    expect(url === null || url.endsWith(first.display)).toBe(true);

    // Another manager edits the product and keeps its photos: allowed, files stay.
    await call(
      'put',
      `/products/${productId}`,
      other.token,
      product(name, first),
    ).expect(200);
    expect(disk.keys()).toEqual(
      expect.arrayContaining([first.display, first.original]),
    );

    // New pair: the old files go.
    const second = await uploadPair(manager);
    await call(
      'put',
      `/products/${productId}`,
      manager.token,
      product(name, second),
    ).expect(200);
    expect(disk.keys()).not.toContain(first.display);
    expect(disk.keys()).not.toContain(first.original);

    // Photo removed (left out): its file goes too.
    await call(
      'put',
      `/products/${productId}`,
      manager.token,
      product(name, {}),
    ).expect(200);
    expect(disk.keys()).not.toContain(second.display);
    expect(disk.keys()).not.toContain(second.original);

    // Delete (after archiving) removes the photos it had.
    const third = await uploadPair(manager);
    await call(
      'put',
      `/products/${productId}`,
      manager.token,
      product(name, third),
    ).expect(200);
    await call('post', `/products/${productId}/archive`, manager.token).expect(
      200,
    );
    await call('delete', `/products/${productId}`, manager.token).expect(200);
    expect(disk.keys()).not.toContain(third.display);
    expect(disk.keys()).not.toContain(third.original);
  });

  it('discards only your own unsaved uploads', async () => {
    const mine = await uploadPair(other);
    const theirs = await uploadPair(manager);

    const skipped = await call(
      'post',
      '/products/images/discard',
      other.token,
      {
        paths: [theirs.display, `${other.userId}/r2/display/../x.jpg`],
      },
    ).expect(200);
    expect(skipped.body.payload.removed).toBe(0);
    expect(disk.keys()).toContain(theirs.display);

    // A saved photo stays even when its uploader asks.
    const name = `e2e-photo-${other.userId.slice(0, 8)}`;
    const saved = await uploadPair(other);
    await call('post', '/products', other.token, product(name, saved)).expect(
      201,
    );
    const kept = await call('post', '/products/images/discard', other.token, {
      paths: [saved.display],
    }).expect(200);
    expect(kept.body.payload.removed).toBe(0);

    const removed = await call(
      'post',
      '/products/images/discard',
      other.token,
      {
        paths: [mine.display, mine.original],
      },
    ).expect(200);
    expect(removed.body.payload.removed).toBe(2);
    expect(disk.keys()).not.toContain(mine.display);
    await call('post', '/products/images/discard', viewer.token, {
      paths: [mine.display],
    }).expect(403);
  });
});
