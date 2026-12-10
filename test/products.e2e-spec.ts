import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/sequelize';
import { ThrottlerGuard } from '@nestjs/throttler';
import bcrypt from 'bcryptjs';
import { QueryTypes } from 'sequelize';
import type { Sequelize } from 'sequelize-typescript';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  PERMISSION,
  type PermissionKey,
} from '../src/modules/auth/permission.constant.js';

// Reads the products restored from the backup and compares with direct SQL. Asserts on counts and
// shapes only, never prints product data. Three throwaway employees are created and removed.
describe('Products (e2e)', () => {
  let app: INestApplication<App>;
  let sequelize: Sequelize;
  const created: { userId: string; loadoutId: string }[] = [];

  const select = async <T>(
    query: string,
    replacements: Record<string, unknown> = {},
  ) => sequelize.query<T>(query, { type: QueryTypes.SELECT, replacements });

  async function employeeToken(keys: PermissionKey[]): Promise<string> {
    const userId = randomUUID();
    const email = `e2e-${userId}@example.test`;
    const password = randomBytes(12).toString('base64url');
    const [loadout] = await select<{ id: string }>(
      `insert into public.loadouts (name, description) values (:name, 'e2e test') returning id`,
      { name: `e2e-${userId}` },
    );
    created.push({ userId, loadoutId: loadout.id });
    for (const key of keys) {
      await sequelize.query(
        'insert into public.loadout_permissions (loadout_id, permission_key) values (:id, :key)',
        { replacements: { id: loadout.id, key } },
      );
    }
    await sequelize.query(
      `insert into auth.users (id, email, encrypted_password, created_at, updated_at)
       values (:userId, :email, :hash, now(), now())`,
      { replacements: { userId, email, hash: await bcrypt.hash(password, 4) } },
    );
    await sequelize.query(
      `insert into public.user_profiles (user_id, access_type, loadout_id, email)
       values (:userId, 'employee', :loadoutId, :email)`,
      { replacements: { userId, loadoutId: loadout.id, email } },
    );
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password })
      .expect(200);
    return response.body.payload.accessToken;
  }

  let viewer: string;
  let costViewer: string;
  let stranger: string;

  const get = (path: string, token?: string) => {
    const call = request(app.getHttpServer()).get(path);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };
  const count = async (
    where: string,
    replacements: Record<string, unknown> = {},
  ) =>
    (
      await select<{ n: number }>(
        `select count(*)::int as n from public.products where ${where}`,
        replacements,
      )
    )[0].n;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    sequelize = app.get<Sequelize>(getConnectionToken());

    viewer = await employeeToken([PERMISSION.PRODUCTS_VIEW]);
    costViewer = await employeeToken([
      PERMISSION.PRODUCTS_VIEW,
      PERMISSION.PRODUCTS_VIEW_COST,
    ]);
    stranger = await employeeToken([PERMISSION.SALES_CREATE]);
  });

  afterAll(async () => {
    if (sequelize) {
      for (const { userId, loadoutId } of created) {
        await sequelize.query(
          'delete from auth.refresh_tokens where user_id = :userId',
          { replacements: { userId } },
        );
        await sequelize.query(
          'delete from public.user_profiles where user_id = :userId',
          { replacements: { userId } },
        );
        await sequelize.query(
          'delete from public.loadouts where id = :loadoutId',
          { replacements: { loadoutId } },
        );
        await sequelize.query('delete from auth.users where id = :userId', {
          replacements: { userId },
        });
      }
    }
    await app?.close();
  });

  it('needs sign-in and products.view', async () => {
    await get('/products').expect(401);
    const denied = await get('/products', stranger).expect(403);
    expect(denied.body.code).toBe('forbidden');
  });

  it('lists the first page of active products, without costs for a plain viewer', async () => {
    const { payload } = (await get('/products', viewer).expect(200)).body;

    expect(payload.count).toBe(await count('is_active'));
    expect(payload.prev).toBeNull();
    expect(payload.results.length).toBe(Math.min(25, payload.count));
    expect(payload.next).toBe(payload.count > 25 ? 25 : null);
    for (const product of payload.results) {
      expect(product.buyPrice).toBeNull();
      expect(product.isActive).toBe(true);
      expect(typeof product.sellPrice).toBe('number');
    }
  });

  it('shows costs to a caller with products.view_cost', async () => {
    const { payload } = (await get('/products?limit=5', costViewer).expect(200))
      .body;
    for (const product of payload.results)
      expect(typeof product.buyPrice).toBe('number');
  });

  it('pages without overlap', async () => {
    const first = (
      await get('/products?limit=3&sort=newest', viewer).expect(200)
    ).body.payload;
    if (first.next === null) return; // fewer than 4 products: nothing to page
    const second = (
      await get(
        `/products?limit=3&sort=newest&offset=${first.next}`,
        viewer,
      ).expect(200)
    ).body.payload;

    const ids = new Set(first.results.map((p: { id: string }) => p.id));
    for (const product of second.results)
      expect(ids.has(product.id)).toBe(false);
    expect(second.prev).toBe(0);
  });

  it('filters by status and stock like the old catalog', async () => {
    const archived = (
      await get('/products?status=archived', viewer).expect(200)
    ).body.payload;
    expect(archived.count).toBe(await count('not is_active'));

    const low = (await get('/products?stock=low&limit=100', viewer).expect(200))
      .body.payload;
    expect(low.count).toBe(await count('is_active and stock <= minimum_stock'));
    for (const product of low.results)
      expect(product.stock).toBeLessThanOrEqual(product.minimumStock);

    const out = (await get('/products?stock=out', viewer).expect(200)).body
      .payload;
    expect(out.count).toBe(await count('is_active and stock = 0'));
  });

  it('searches names word by word, case-insensitively', async () => {
    const [sample] = await select<{ word: string }>(
      `select split_part(name, ' ', 1) as word from public.products
        where is_active and length(split_part(name, ' ', 1)) >= 3 limit 1`,
    );
    expect(sample).toBeDefined(); // the restored backup has active products

    const word = sample.word.toUpperCase();
    const { payload } = (
      await get(
        `/products?search=${encodeURIComponent(word)}&limit=100`,
        viewer,
      ).expect(200)
    ).body;
    expect(payload.count).toBeGreaterThan(0);
    for (const product of payload.results) {
      expect(product.name.toLowerCase()).toContain(sample.word.toLowerCase());
    }
  });

  it('treats % and _ in a search as plain characters', async () => {
    const { payload } = (
      await get('/products?search=%25%25%25', viewer).expect(200)
    ).body;
    expect(payload.count).toBe(
      await count(`is_active and name like '%\\%\\%\\%%'`),
    );
  });

  it('summarises totals like get_inventory_summary', async () => {
    const { payload } = (await get('/products/summary', viewer).expect(200))
      .body;
    expect(payload).toEqual({
      total: await count('is_active'),
      lowStock: await count('is_active and stock <= minimum_stock'),
    });
  });

  it('returns one product, or product_not_found', async () => {
    const [any] = await select<{ id: string }>(
      'select id from public.products limit 1',
    );
    expect(any).toBeDefined();
    const { payload } = (
      await get(`/products/${any.id}`, costViewer).expect(200)
    ).body;
    expect(payload.id).toBe(any.id);

    const missing = await get(`/products/${randomUUID()}`, viewer).expect(404);
    expect(missing.body.code).toBe('product_not_found');
  });

  it('rejects bad query values with 422', async () => {
    await get('/products/not-a-uuid', viewer).expect(422);
    await get('/products?limit=500', viewer).expect(422);
    await get('/products?offset=1e300', viewer).expect(422);
    await get('/products?offset=-1', viewer).expect(422);
    await get('/products?sort=price', viewer).expect(422);
    await get('/products?status=deleted', viewer).expect(422);
  });
});
