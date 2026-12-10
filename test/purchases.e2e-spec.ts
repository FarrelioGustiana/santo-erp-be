import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/sequelize';
import { ThrottlerGuard } from '@nestjs/throttler';
import { QueryTypes } from 'sequelize';
import type { Sequelize } from 'sequelize-typescript';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PERMISSION } from '../src/modules/auth/permission.constant.js';
import { createEmployee, removeTestUsers, type TestUser } from './testUsers.js';

// Purchases and the profit report, on products a throwaway owner creates. Everything the test
// users write (products, purchases, sales, movements, logs) is deleted by their ids afterwards.
describe('Purchases and profit report (e2e)', () => {
  let app: INestApplication<App>;
  let sequelize: Sequelize;
  const users: TestUser[] = [];
  let owner: TestUser;
  let buyer: TestUser;
  let coster: TestUser;
  let historian: TestUser;
  const tag = `e2e-${randomUUID().slice(0, 8)}`;
  let productA: string;
  let productC: string;
  let purchaseId: string;

  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
  }).format(new Date());

  const call = (
    method: 'get' | 'post',
    path: string,
    user?: TestUser,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())[method](path);
    if (user) req.set('Authorization', `Bearer ${user.token}`);
    return body ? req.send(body) : req;
  };
  const product = async (productId: string) =>
    (
      await sequelize.query<{ stock: number; buy_price: string }>(
        'select stock, buy_price from public.products where id = :productId',
        { type: QueryTypes.SELECT, replacements: { productId } },
      )
    )[0];
  const purchasesBy = async (user: TestUser) =>
    (
      await sequelize.query<{ n: number }>(
        'select count(*)::int as n from public.purchases where created_by = :id',
        { type: QueryTypes.SELECT, replacements: { id: user.userId } },
      )
    )[0].n;
  const purchase = (overrides: Record<string, unknown> = {}) => ({
    requestKey: randomUUID(),
    items: [{ productId: productA, quantity: 3, price: 14000 }],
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

    owner = await createEmployee(app, sequelize, [], 'owner');
    users.push(owner);
    buyer = await createEmployee(app, sequelize, [PERMISSION.PURCHASES_CREATE]);
    users.push(buyer);
    coster = await createEmployee(app, sequelize, [
      PERMISSION.PURCHASES_CREATE,
      PERMISSION.PRODUCTS_MANAGE_COST,
    ]);
    users.push(coster);
    historian = await createEmployee(app, sequelize, [
      PERMISSION.PURCHASES_VIEW_HISTORY,
    ]);
    users.push(historian);

    const create = async (suffix: string) =>
      (
        await call('post', '/products', owner, {
          name: `${tag} ${suffix}`,
          buyPrice: 15000,
          sellPrice: 20000,
          workshopPrice: 18000,
          wholesalePrice: 17000,
          wholesaleMinimumQuantity: 10,
          stock: 5,
          minimumStock: 1,
        }).expect(201)
      ).body.payload.id as string;
    productA = await create('Alpha');
    productC = await create('Gamma');
  }, 30_000); // four sign-ins and two products

  afterAll(async () => {
    try {
      if (sequelize) await removeTestUsers(sequelize, users);
    } finally {
      await app?.close();
    }
  });

  it('records a purchase once, raising stock, even when retried', async () => {
    await call('post', '/purchases', undefined, purchase()).expect(401);
    await call('post', '/purchases', historian, purchase()).expect(403);

    const body = purchase({ note: `  ${tag} supplier  ` });
    const created = (await call('post', '/purchases', buyer, body).expect(201))
      .body.payload;
    purchaseId = created.id;
    expect(created).toMatchObject({
      totalAmount: 42000,
      note: `${tag} supplier`,
      itemCount: 3,
    });
    expect((await product(productA)).stock).toBe(8);

    const retried = (await call('post', '/purchases', buyer, body).expect(201))
      .body.payload;
    expect(retried.id).toBe(purchaseId);
    expect((await product(productA)).stock).toBe(8);
    expect(await purchasesBy(buyer)).toBe(1);

    const [movement] = await sequelize.query<{ n: number; actor: string }>(
      `select count(*)::int as n, min(created_by::text) as actor from public.stock_movements
        where reference_type = 'purchase' and reference_id = :id and movement_type = 'in'`,
      { type: QueryTypes.SELECT, replacements: { id: purchaseId } },
    );
    expect(movement).toEqual({ n: 1, actor: buyer.userId });
  });

  it('keeps a given date and refuses bad purchases, saving nothing', async () => {
    const dated = (
      await call(
        'post',
        '/purchases',
        buyer,
        purchase({
          items: [{ productId: productA, quantity: 1, price: 1 }],
          transactionAt: '2026-12-01T10:00:00+07:00',
        }),
      ).expect(201)
    ).body.payload;
    expect(new Date(dated.transactionAt).toISOString()).toBe(
      '2026-12-01T03:00:00.000Z',
    );

    const before = await purchasesBy(buyer);
    const stockBefore = (await product(productA)).stock;
    const unknown = await call(
      'post',
      '/purchases',
      buyer,
      purchase({
        items: [{ productId: randomUUID(), quantity: 1, price: 1 }],
      }),
    ).expect(422);
    expect(unknown.body.code).toBe('product_unavailable');
    await call(
      'post',
      '/purchases',
      buyer,
      purchase({ transactionAt: '2026-12-01T10:00:00' }),
    ).expect(422);
    await call('post', '/purchases', buyer, purchase({ items: [] })).expect(
      422,
    );
    await call(
      'post',
      '/purchases',
      buyer,
      purchase({
        items: [{ productId: productA, quantity: 0, price: 1 }],
      }),
    ).expect(422);
    expect(await purchasesBy(buyer)).toBe(before);
    expect((await product(productA)).stock).toBe(stockBefore);
  });

  it('changes cost prices with the purchase only for products.manage_cost, and only from the cost shown', async () => {
    const costUpdates = [
      { productId: productA, expectedBuyPrice: 15000, newBuyPrice: 14000 },
    ];

    const denied = await call(
      'post',
      '/purchases',
      buyer,
      purchase({ costUpdates }),
    ).expect(403);
    expect(denied.body.code).toBe('forbidden');
    expect(Number((await product(productA)).buy_price)).toBe(15000);

    const body = purchase({ costUpdates });
    const created = (await call('post', '/purchases', coster, body).expect(201))
      .body.payload;
    expect(Number((await product(productA)).buy_price)).toBe(14000);

    // A retry of the same request returns the same purchase instead of "cost changed".
    const retried = (await call('post', '/purchases', coster, body).expect(201))
      .body.payload;
    expect(retried.id).toBe(created.id);
    expect(await purchasesBy(coster)).toBe(1);

    // A new request still showing the old cost is refused; nothing is saved.
    const stockBefore = (await product(productA)).stock;
    const stale = await call(
      'post',
      '/purchases',
      coster,
      purchase({ costUpdates }),
    ).expect(409);
    expect(stale.body.code).toBe('cost_changed');
    expect(await purchasesBy(coster)).toBe(1);
    expect((await product(productA)).stock).toBe(stockBefore);

    const mismatch = await call(
      'post',
      '/purchases',
      coster,
      purchase({
        costUpdates: [
          { productId: productC, expectedBuyPrice: 15000, newBuyPrice: 1 },
        ],
      }),
    ).expect(422);
    expect(mismatch.body.code).toBe('cost_update_mismatch');
    expect(Number((await product(productC)).buy_price)).toBe(15000);
  });

  it('shows purchase history to purchases.view_history only', async () => {
    const range = `from=2026-12-01&to=${today}`;
    await call('get', `/purchases?${range}`, buyer).expect(403);

    const page = (
      await call(
        'get',
        `/purchases?${range}&search=${encodeURIComponent(`${tag} supplier`)}`,
        historian,
      ).expect(200)
    ).body.payload;
    expect(page.count).toBe(1);
    expect(page.results[0]).toMatchObject({
      id: purchaseId,
      totalAmount: 42000,
    });
    expect(page.results[0].items).toHaveLength(1);

    // First, dated and cost-update purchases; retries and refusals added none.
    const byProduct = (
      await call(
        'get',
        `/purchases?${range}&search=${encodeURIComponent(`${tag} alpha`)}`,
        historian,
      ).expect(200)
    ).body.payload;
    expect(byProduct.count).toBe(3);

    const one = (
      await call('get', `/purchases/${purchaseId}`, historian).expect(200)
    ).body.payload;
    expect(one.note).toBe(`${tag} supplier`);
    const missing = await call(
      'get',
      `/purchases/${randomUUID()}`,
      historian,
    ).expect(404);
    expect(missing.body.code).toBe('purchase_not_found');
    await call(
      'get',
      `/purchases?from=${today}&to=2026-01-01`,
      historian,
    ).expect(422);
  });

  it('gives the owner the profit report, filtered and sorted in SQL', async () => {
    const [cash] = await sequelize.query<{ id: string }>(
      "select id from public.payment_methods where lower(name) = 'cash'",
      { type: QueryTypes.SELECT },
    );
    await call('post', '/sales', owner, {
      requestKey: randomUUID(),
      paymentMethodId: cash.id,
      cashReceived: 40000,
      items: [{ productId: productC, quantity: 2, price: 20000 }],
    }).expect(201);

    const range = `from=${today}&to=${today}`;
    await call('get', `/profit-report?${range}`, historian).expect(403);
    await call(
      'get',
      `/profit-report?from=${today}&to=2026-01-01`,
      owner,
    ).expect(422);

    const report = (
      await call(
        'get',
        `/profit-report?${range}&search=${encodeURIComponent(`${tag} gamma`)}`,
        owner,
      ).expect(200)
    ).body.payload;
    expect(report.count).toBe(1);
    expect(report.results[0]).toMatchObject({
      productId: productC,
      quantitySold: 2,
      revenue: 40000,
      costAmount: 30000,
      grossProfit: 10000,
      marginPercent: 25,
      costAvailable: true,
    });
    expect(report.summary.allRevenue).toBeGreaterThanOrEqual(40000);
    expect(report.summary.productCount).toBeGreaterThanOrEqual(1);

    const missing = (
      await call(
        'get',
        `/profit-report?${range}&status=missing&search=${tag}`,
        owner,
      ).expect(200)
    ).body.payload;
    expect(missing.count).toBe(0);
    await call('get', `/profit-report?${range}&sort=name`, owner).expect(200);
    await call('get', `/profit-report?${range}&sort=random`, owner).expect(422);
  });
});
