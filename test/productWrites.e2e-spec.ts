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

// Product writes through the existing SQL functions (strategy A), on the restored database.
// Everything written here is tied to throwaway users: products they created, the activity-log
// rows and stock movements the triggers wrote. afterAll removes all of it.
describe('Product writes (e2e)', () => {
  let app: INestApplication<App>;
  let sequelize: Sequelize;
  const users: { userId: string; loadoutId: string }[] = [];
  const tag = randomUUID().slice(0, 8);

  const select = <T>(
    query: string,
    replacements: Record<string, unknown> = {},
  ) => sequelize.query<T>(query, { type: QueryTypes.SELECT, replacements });
  const run = (query: string, replacements: Record<string, unknown> = {}) =>
    sequelize.query(query, { replacements });

  async function employee(
    keys: PermissionKey[],
  ): Promise<{ token: string; userId: string }> {
    const userId = randomUUID();
    const email = `e2e-${userId}@example.test`;
    const password = randomBytes(12).toString('base64url');
    const [loadout] = await select<{ id: string }>(
      `insert into public.loadouts (name, description) values (:name, 'e2e test') returning id`,
      { name: `e2e-${userId}` },
    );
    users.push({ userId, loadoutId: loadout.id });
    for (const key of keys) {
      await run(
        'insert into public.loadout_permissions (loadout_id, permission_key) values (:id, :key)',
        {
          id: loadout.id,
          key,
        },
      );
    }
    await run(
      `insert into auth.users (id, email, encrypted_password, created_at, updated_at)
       values (:userId, :email, :hash, now(), now())`,
      { userId, email, hash: await bcrypt.hash(password, 4) },
    );
    await run(
      `insert into public.user_profiles (user_id, access_type, loadout_id, email)
       values (:userId, 'employee', :loadoutId, :email)`,
      { userId, loadoutId: loadout.id, email },
    );
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password })
      .expect(200);
    return { token: response.body.payload.accessToken, userId };
  }

  let manager: { token: string; userId: string };
  let limited: { token: string; userId: string };
  let viewer: { token: string; userId: string };

  const send = (
    method: 'post' | 'put' | 'delete',
    path: string,
    token: string,
    body?: object,
  ) => {
    const call = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
    return body ? call.send(body) : call;
  };
  const product = (overrides: Record<string, unknown> = {}) => ({
    name: `e2e-${tag}-${randomUUID().slice(0, 8)} Produk`,
    rackNumber: ' a-3 ',
    buyPrice: 15000,
    sellPrice: 20000,
    workshopPrice: 18000,
    wholesalePrice: 17000,
    wholesaleMinimumQuantity: 10,
    stock: 5,
    minimumStock: 2,
    ...overrides,
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    sequelize = app.get<Sequelize>(getConnectionToken());

    manager = await employee([
      PERMISSION.PRODUCTS_VIEW,
      PERMISSION.PRODUCTS_VIEW_COST,
      PERMISSION.PRODUCTS_MANAGE,
      PERMISSION.PRODUCTS_MANAGE_COST,
      PERMISSION.PRODUCTS_MANAGE_SELL_PRICE,
    ]);
    limited = await employee([
      PERMISSION.PRODUCTS_VIEW,
      PERMISSION.PRODUCTS_MANAGE,
    ]);
    viewer = await employee([PERMISSION.PRODUCTS_VIEW]);
  });

  afterAll(async () => {
    if (sequelize) {
      const ids = users.map((u) => u.userId);
      if (ids.length > 0) {
        await run(
          'delete from public.product_activity_log where actor_id in (:ids)',
          { ids },
        );
        await run(
          'delete from public.stock_movements where created_by in (:ids)',
          { ids },
        );
        await run('delete from public.products where created_by in (:ids)', {
          ids,
        });
        await run('delete from auth.refresh_tokens where user_id in (:ids)', {
          ids,
        });
        await run('delete from public.user_profiles where user_id in (:ids)', {
          ids,
        });
        await run('delete from public.loadouts where id in (:loadoutIds)', {
          loadoutIds: users.map((u) => u.loadoutId),
        });
        await run('delete from auth.users where id in (:ids)', { ids });
      }
    }
    await app?.close();
  });

  it('needs products.manage', async () => {
    const response = await send(
      'post',
      '/products',
      viewer.token,
      product(),
    ).expect(403);
    expect(response.body.code).toBe('forbidden');
  });

  it('creates a product as the signed-in user, with opening stock and an audit entry', async () => {
    const body = product();
    const response = await send(
      'post',
      '/products',
      manager.token,
      body,
    ).expect(201);
    const created = response.body.payload;

    expect(created).toMatchObject({
      name: body.name.toUpperCase(), // the normalize_product_name trigger stores names upper-case
      rackNumber: 'A-3', // normalised by create_product
      buyPrice: 15000,
      sellPrice: 20000,
      stock: 5,
      isActive: true,
    });

    const [log] = await select<{ actor_id: string; action: string }>(
      'select actor_id, action from public.product_activity_log where product_id = :id',
      { id: created.id },
    );
    expect(log).toEqual({ actor_id: manager.userId, action: 'created' });

    const [movement] = await select<{
      quantity_change: number;
      created_by: string;
    }>(
      'select quantity_change, created_by from public.stock_movements where product_id = :id',
      { id: created.id },
    );
    expect(movement).toEqual({
      quantity_change: 5,
      created_by: manager.userId,
    });
  });

  it('refuses a second active product with the same name', async () => {
    const body = product();
    await send('post', '/products', manager.token, body).expect(201);
    const response = await send('post', '/products', manager.token, {
      ...body,
      name: `  ${body.name.toUpperCase()}  `,
    }).expect(409);
    expect(response.body.code).toBe('product_name_taken');
  });

  it('validates input in the API and in the database', async () => {
    await send(
      'post',
      '/products',
      manager.token,
      product({ sellPrice: -1 }),
    ).expect(422);
    await send(
      'post',
      '/products',
      manager.token,
      product({ stock: 1.5 }),
    ).expect(422);

    // Passes the DTO but not create_product, which trims first: its own message comes back.
    const response = await send(
      'post',
      '/products',
      manager.token,
      product({ name: '   ' }),
    ).expect(422);
    expect(response.body).toMatchObject({ code: 'validation_error' });
    expect(response.body.message).toMatch(/^Nama barang/);
  });

  it('enforces the price rights through the database trigger', async () => {
    const priced = await send(
      'post',
      '/products',
      limited.token,
      product({ buyPrice: undefined }),
    ).expect(403);
    expect(priced.body.code).toBe('forbidden');

    await send(
      'post',
      '/products',
      limited.token,
      product({
        buyPrice: undefined,
        sellPrice: 0,
        workshopPrice: 0,
        wholesalePrice: 0,
      }),
    ).expect(201);
  });

  it('keeps the stored cost when an editor without cost rights leaves it out', async () => {
    const body = product();
    const { id } = (
      await send('post', '/products', manager.token, body).expect(201)
    ).body.payload;

    const { buyPrice, ...withoutCost } = body;
    const response = await send('put', `/products/${id}`, limited.token, {
      ...withoutCost,
      stock: 9,
    }).expect(200);
    expect(response.body.payload.stock).toBe(9);
    expect(response.body.payload.buyPrice).toBeNull(); // limited cannot see costs

    const [row] = await select<{ buy_price: string }>(
      'select buy_price from public.products where id = :id',
      { id },
    );
    expect(Number(row.buy_price)).toBe(buyPrice);

    const adjustments = await select<{ quantity_change: number }>(
      `select quantity_change from public.stock_movements where product_id = :id and movement_type = 'adjustment'`,
      { id },
    );
    expect(adjustments).toEqual([{ quantity_change: 4 }]);

    const priceChange = await send('put', `/products/${id}`, limited.token, {
      ...withoutCost,
      sellPrice: 99999,
    }).expect(403);
    expect(priceChange.body.code).toBe('forbidden');
  });

  it('answers product_not_found for an unknown id', async () => {
    const missing = randomUUID();
    const update = await send(
      'put',
      `/products/${missing}`,
      manager.token,
      product(),
    ).expect(404);
    expect(update.body.code).toBe('product_not_found');
    await send('post', `/products/${missing}/archive`, manager.token).expect(
      404,
    );
    await send('delete', `/products/${missing}`, manager.token).expect(404);
  });

  it('archives, restores and only deletes archived products', async () => {
    const { id } = (
      await send('post', '/products', manager.token, product()).expect(201)
    ).body.payload;

    const active = await send(
      'delete',
      `/products/${id}`,
      manager.token,
    ).expect(409);
    expect(active.body.code).toBe('product_not_archived');

    expect(
      (await send('post', `/products/${id}/archive`, manager.token).expect(200))
        .body.payload.isActive,
    ).toBe(false);
    expect(
      (await send('post', `/products/${id}/restore`, manager.token).expect(200))
        .body.payload.isActive,
    ).toBe(true);
    await send('post', `/products/${id}/archive`, manager.token).expect(200);

    const deleted = await send(
      'delete',
      `/products/${id}`,
      manager.token,
    ).expect(200);
    expect(deleted.body.payload).toEqual({ isSuccess: true });
    await request(app.getHttpServer())
      .get(`/products/${id}`)
      .set('Authorization', `Bearer ${manager.token}`)
      .expect(404);
  });

  it('refuses to restore a product whose name is now used by an active one', async () => {
    const body = product();
    const first = (
      await send('post', '/products', manager.token, body).expect(201)
    ).body.payload;
    await send('post', `/products/${first.id}/archive`, manager.token).expect(
      200,
    );
    await send('post', '/products', manager.token, body).expect(201);

    const response = await send(
      'post',
      `/products/${first.id}/restore`,
      manager.token,
    ).expect(409);
    expect(response.body.code).toBe('product_name_taken');
  });
});
