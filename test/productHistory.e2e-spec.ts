import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/sequelize';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Sequelize } from 'sequelize-typescript';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PERMISSION } from '../src/modules/auth/permission.constant.js';
import { createEmployee, removeTestUsers, type TestUser } from './testUsers.js';

// Stock movements and activity of one product created here by a throwaway user (removed after).
describe('Product history (e2e)', () => {
  let app: INestApplication<App>;
  let sequelize: Sequelize;
  const users: TestUser[] = [];
  let manager: TestUser;
  let staff: TestUser;
  let productId: string;

  const call = (
    method: 'get' | 'post' | 'put',
    path: string,
    user?: TestUser,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())[method](path);
    if (user) req.set('Authorization', `Bearer ${user.token}`);
    return body ? req.send(body) : req;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    sequelize = app.get<Sequelize>(getConnectionToken());

    manager = await createEmployee(app, sequelize, [
      PERMISSION.PRODUCTS_VIEW,
      PERMISSION.PRODUCTS_MANAGE,
      PERMISSION.PRODUCTS_MANAGE_COST,
      PERMISSION.PRODUCTS_MANAGE_SELL_PRICE,
      PERMISSION.STOCK_VIEW_HISTORY,
      PERMISSION.ACTIVITY_VIEW,
    ]);
    users.push(manager);
    staff = await createEmployee(app, sequelize, [PERMISSION.PRODUCTS_VIEW]);
    users.push(staff);

    const body = {
      name: `e2e-${randomUUID().slice(0, 8)} Histori`,
      buyPrice: 1000,
      sellPrice: 2000,
      workshopPrice: 1800,
      wholesalePrice: 1700,
      wholesaleMinimumQuantity: 5,
      stock: 10,
      minimumStock: 1,
    };
    productId = (await call('post', '/products', manager, body).expect(201))
      .body.payload.id;
    await call('put', `/products/${productId}`, manager, {
      ...body,
      stock: 7,
    }).expect(200);
    await call('post', `/products/${productId}/archive`, manager).expect(200);
  });

  afterAll(async () => {
    if (sequelize) await removeTestUsers(sequelize, users);
    await app?.close();
  });

  it('lists stock movements newest first', async () => {
    const { payload } = (
      await call(
        'get',
        `/products/${productId}/stock-movements`,
        manager,
      ).expect(200)
    ).body;

    expect(payload).toMatchObject({ count: 2, prev: null, next: null });
    expect(
      payload.results.map((m: { quantityChange: number }) => m.quantityChange),
    ).toEqual([-3, 10]);
    expect(payload.results[0]).toMatchObject({
      movementType: 'adjustment',
      note: 'Penyesuaian stok barang',
    });
  });

  it('lists activity newest first with the actor', async () => {
    const { payload } = (
      await call('get', `/products/${productId}/activity`, manager).expect(200)
    ).body;

    expect(payload.results.map((a: { action: string }) => a.action)).toEqual([
      'archived',
      'updated',
      'created',
    ]);
    for (const entry of payload.results) {
      expect(entry.actorEmail).toBe(`e2e-${manager.userId}@example.test`);
      expect(Object.keys(entry).sort()).toEqual([
        'action',
        'actorEmail',
        'createdAt',
        'id',
      ]);
    }
  });

  it('pages', async () => {
    const { payload } = (
      await call(
        'get',
        `/products/${productId}/activity?limit=2`,
        manager,
      ).expect(200)
    ).body;
    expect(payload).toMatchObject({ count: 3, prev: null, next: 2 });
    expect(payload.results).toHaveLength(2);
  });

  it('needs stock.view_history and activity.view', async () => {
    await call('get', `/products/${productId}/stock-movements`, staff).expect(
      403,
    );
    await call('get', `/products/${productId}/activity`, staff).expect(403);
    await call('get', `/products/${productId}/activity`).expect(401);
  });
});
