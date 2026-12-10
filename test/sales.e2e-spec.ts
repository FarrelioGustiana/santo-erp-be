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

// Sales are only made on two products the test owner creates, so real stock is never touched.
// Everything the test users write (products, sales, movements, logs) is deleted by their ids.
// The built-in Hutang method is inactive in the restored data: the debt tests switch it on and
// the cleanup puts it back as it was.
describe('Sales (e2e)', () => {
  let app: INestApplication<App>;
  let sequelize: Sequelize;
  const users: TestUser[] = [];
  let owner: TestUser;
  let cashier: TestUser;
  let viewer: TestUser;
  let settler: TestUser;
  const tag = `e2e-${randomUUID().slice(0, 8)}`;
  let productA: string;
  let productB: string;
  let cashId: string;
  let qrisId: string;
  let hutang: { id: string; is_active: boolean } | undefined;
  let cashSaleId: string;

  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
  }).format(new Date());
  const range = `from=${today}&to=${today}`;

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
  const one = async <T extends object>(
    sql: string,
    replacements: Record<string, unknown> = {},
  ): Promise<T> =>
    (
      await sequelize.query<T>(sql, {
        type: QueryTypes.SELECT,
        replacements,
      })
    )[0] as T;
  const stock = async (productId: string) =>
    (
      await one<{ stock: number }>(
        'select stock from public.products where id = :productId',
        { productId },
      )
    ).stock;
  const salesBy = async (user: TestUser) =>
    (
      await one<{ n: number }>(
        'select count(*)::int as n from public.sales where created_by = :id',
        { id: user.userId },
      )
    ).n;
  const sale = (overrides: Record<string, unknown> = {}) => ({
    requestKey: randomUUID(),
    paymentMethodId: cashId,
    cashReceived: 100000,
    items: [{ productId: productA, quantity: 1, price: 20000 }],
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
    cashier = await createEmployee(app, sequelize, [PERMISSION.SALES_CREATE]);
    users.push(cashier);
    viewer = await createEmployee(app, sequelize, [
      PERMISSION.SALES_VIEW_REVENUE,
    ]);
    users.push(viewer);
    settler = await createEmployee(app, sequelize, [
      PERMISSION.SALES_SETTLE_DEBT,
    ]);
    users.push(settler);

    const product = async (suffix: string) =>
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
    productA = await product('Alpha');
    productB = await product('Beta');

    cashId = (
      await one<{ id: string }>(
        "select id from public.payment_methods where lower(name) = 'cash'",
      )
    ).id;
    qrisId = (
      await one<{ id: string }>(
        "select id from public.payment_methods where lower(name) = 'qris'",
      )
    ).id;
    hutang = await one<{ id: string; is_active: boolean }>(
      "select id, is_active from public.payment_methods where lower(name) = 'hutang'",
    );
  }, 30_000); // four sign-ins and two products

  afterAll(async () => {
    try {
      if (sequelize && hutang) {
        await sequelize.query(
          'update public.payment_methods set is_active = :active where id = :id',
          { replacements: { active: hutang.is_active, id: hutang.id } },
        );
      }
    } finally {
      if (sequelize) await removeTestUsers(sequelize, users);
      await app?.close();
    }
  });

  it('records a cash sale once, even when the request is retried', async () => {
    await call('post', '/sales', undefined, sale()).expect(401);
    await call('post', '/sales', viewer, sale()).expect(403);

    const body = sale({
      cashReceived: 60000,
      items: [
        { productId: productA, quantity: 2, price: 20000 },
        {
          productId: productB,
          quantity: 1,
          price: 18000,
          priceType: 'workshop',
        },
      ],
    });
    const created = (await call('post', '/sales', cashier, body).expect(201))
      .body.payload;
    cashSaleId = created.id;
    expect(created).toMatchObject({
      totalAmount: 58000,
      cashReceived: 60000,
      changeAmount: 2000,
      paymentMethodName: 'Cash',
      paymentStatus: 'paid',
      customerName: null,
    });
    expect(created.items).toHaveLength(2);
    expect(await stock(productA)).toBe(3);
    expect(await stock(productB)).toBe(4);

    // Same requestKey again (double tap / network retry): same sale, no second stock-out.
    const retried = (await call('post', '/sales', cashier, body).expect(201))
      .body.payload;
    expect(retried.id).toBe(cashSaleId);
    expect(await stock(productA)).toBe(3);
    expect(await salesBy(cashier)).toBe(1);
    const movements = await one<{ n: number; actors: number }>(
      `select count(*)::int as n,
              count(*) filter (where created_by = :actor)::int as actors
         from public.stock_movements
        where reference_type = 'sale' and reference_id = :saleId`,
      { saleId: cashSaleId, actor: cashier.userId },
    );
    expect(movements).toEqual({ n: 2, actors: 2 });
  });

  it('refuses sales the database rejects, without leaving anything behind', async () => {
    const before = await salesBy(cashier);

    const noStock = await call(
      'post',
      '/sales',
      cashier,
      sale({
        items: [{ productId: productA, quantity: 99, price: 20000 }],
      }),
    ).expect(409);
    expect(noStock.body.code).toBe('insufficient_stock');
    expect(noStock.body.message).toBe('Stok barang tidak cukup');

    const shortCash = await call(
      'post',
      '/sales',
      cashier,
      sale({
        cashReceived: 1000,
      }),
    ).expect(422);
    expect(shortCash.body.code).toBe('cash_insufficient');

    const unknownProduct = await call(
      'post',
      '/sales',
      cashier,
      sale({
        items: [{ productId: randomUUID(), quantity: 1, price: 1 }],
      }),
    ).expect(422);
    expect(unknownProduct.body.code).toBe('product_unavailable');

    const unknownMethod = await call(
      'post',
      '/sales',
      cashier,
      sale({
        paymentMethodId: randomUUID(),
      }),
    ).expect(422);
    expect(unknownMethod.body.code).toBe('payment_method_unavailable');

    const unknownCustomer = await call(
      'post',
      '/sales',
      cashier,
      sale({
        customerId: randomUUID(),
      }),
    ).expect(422);
    expect(unknownCustomer.body.code).toBe('customer_unavailable');

    // Caught before the database: retired wholesale price, short key, empty cart.
    await call(
      'post',
      '/sales',
      cashier,
      sale({
        items: [
          {
            productId: productA,
            quantity: 1,
            price: 1,
            priceType: 'wholesale',
          },
        ],
      }),
    ).expect(422);
    await call('post', '/sales', cashier, sale({ requestKey: 'short' })).expect(
      422,
    );
    await call('post', '/sales', cashier, sale({ items: [] })).expect(422);

    expect(await salesBy(cashier)).toBe(before);
    expect(await stock(productA)).toBe(3);
  });

  it('records a QRIS sale without cash details', async () => {
    const created = (
      await call(
        'post',
        '/sales',
        cashier,
        sale({
          paymentMethodId: qrisId,
          cashReceived: 50000,
          customerName: `  ${tag} walk-in  `,
        }),
      ).expect(201)
    ).body.payload;
    expect(created).toMatchObject({
      paymentMethodName: 'QRIS',
      cashReceived: null,
      changeAmount: null,
      customerName: `${tag} walk-in`,
    });
  });

  it('lists, shows and exports sales to sales.view_revenue only', async () => {
    await call('get', `/sales?${range}`, cashier).expect(403);

    const page = (
      await call(
        'get',
        `/sales?${range}&search=${encodeURIComponent(`${tag} alpha`)}`,
        viewer,
      ).expect(200)
    ).body.payload;
    const listed = page.results.find(
      (row: { id: string }) => row.id === cashSaleId,
    );
    expect(listed).toMatchObject({
      totalAmount: 58000,
      itemCount: 3,
      paymentStatus: 'paid',
      receipts: [],
    });
    expect(listed.productNames).toHaveLength(2);

    const unpaid = (
      await call(
        'get',
        `/sales?${range}&paymentStatus=unpaid&search=${tag}`,
        viewer,
      ).expect(200)
    ).body.payload;
    expect(
      unpaid.results.some((row: { id: string }) => row.id === cashSaleId),
    ).toBe(false);

    const detail = (
      await call('get', `/sales/${cashSaleId}`, viewer).expect(200)
    ).body.payload;
    expect(
      detail.items.map((item: { priceType: string }) => item.priceType).sort(),
    ).toEqual(['retail', 'workshop']);
    expect(JSON.stringify(detail)).not.toContain('cost');

    const missing = await call('get', `/sales/${randomUUID()}`, viewer).expect(
      404,
    );
    expect(missing.body.code).toBe('sale_not_found');
    await call('get', '/sales/not-a-uuid', viewer).expect(422);
    await call('get', '/sales?from=2026-12-10&to=2026-12-01', viewer).expect(
      422,
    );
    await call('get', '/sales?from=2026-13-01&to=2026-12-01', viewer).expect(
      422,
    );

    const csv = await call('get', `/sales/export?${range}`, viewer).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain(
      `penjualan-${today}-${today}.csv`,
    );
    expect(csv.text.startsWith('﻿sep=;\r\n"Tanggal dan waktu"')).toBe(true);
    expect(csv.text).toContain('"58.000"');
    await call(
      'get',
      '/sales/export?from=2024-01-01&to=2026-12-10',
      viewer,
    ).expect(422);
    await call('get', `/sales/export?${range}`, cashier).expect(403);

    const analytics = (
      await call('get', `/sales/analytics?${range}`, viewer).expect(200)
    ).body.payload;
    expect(analytics.summary.transactionCount).toBeGreaterThanOrEqual(2);
    expect(typeof analytics.summary.totalSales).toBe('number');
    expect(Array.isArray(analytics.topProducts)).toBe(true);
    await call('get', `/sales/analytics?${range}`, cashier).expect(403);
  });

  it('records debt sales only with a customer, and settles them once', async () => {
    expect(hutang).toBeDefined();
    await sequelize.query(
      'update public.payment_methods set is_active = true where id = :id',
      {
        replacements: { id: hutang!.id },
      },
    );
    const before = await salesBy(cashier);
    const stockBefore = await stock(productA);

    // The database checks this at commit (deferred trigger): nothing may be left behind.
    const noCustomer = await call(
      'post',
      '/sales',
      cashier,
      sale({
        paymentMethodId: hutang!.id,
      }),
    ).expect(422);
    expect(noCustomer.body.code).toBe('debt_customer_required');
    expect(await salesBy(cashier)).toBe(before);
    expect(await stock(productA)).toBe(stockBefore);

    const debt = (
      await call(
        'post',
        '/sales',
        cashier,
        sale({
          paymentMethodId: hutang!.id,
          customerName: `${tag} debtor`,
        }),
      ).expect(201)
    ).body.payload;
    expect(debt.paymentStatus).toBe('unpaid');

    await call('post', `/sales/${debt.id}/settle`, viewer).expect(403);
    const settled = (
      await call('post', `/sales/${debt.id}/settle`, settler).expect(200)
    ).body.payload;
    expect(settled).toMatchObject({ id: debt.id, paymentStatus: 'paid' });
    expect(settled.settledAt).toBeTruthy();
    const row = await one<{ settled_by: string }>(
      'select settled_by from public.sales where id = :id',
      { id: debt.id },
    );
    expect(row.settled_by).toBe(settler.userId);

    const again = await call(
      'post',
      `/sales/${debt.id}/settle`,
      settler,
    ).expect(409);
    expect(again.body.code).toBe('sale_already_paid');
    await call('post', `/sales/${randomUUID()}/settle`, settler).expect(404);
  });

  it('lets only the owner revise a sale and see its profit', async () => {
    const revised = {
      items: [{ productId: productA, quantity: 1, price: 20000 }],
    };
    await call('put', `/sales/${cashSaleId}/items`, viewer, revised).expect(
      403,
    );
    await call('get', `/sales/${cashSaleId}/profit`, viewer).expect(403);

    const duplicate = await call('put', `/sales/${cashSaleId}/items`, owner, {
      items: [revised.items[0], revised.items[0]],
    }).expect(422);
    expect(duplicate.body.code).toBe('validation_error');

    const stockA = await stock(productA);
    const stockB = await stock(productB);
    const result = (
      await call('put', `/sales/${cashSaleId}/items`, owner, revised).expect(
        200,
      )
    ).body.payload;
    expect(result).toMatchObject({ totalAmount: 20000, changeAmount: 40000 });
    expect(result.items).toHaveLength(1);
    expect(await stock(productA)).toBe(stockA + 1); // 2 sold before, 1 now
    expect(await stock(productB)).toBe(stockB + 1); // line removed
    const log = await one<{ n: number }>(
      'select count(*)::int as n from public.sale_revision_log where sale_id = :id and actor_id = :actor',
      { id: cashSaleId, actor: owner.userId },
    );
    expect(log.n).toBe(1);

    const profit = (
      await call('get', `/sales/${cashSaleId}/profit`, owner).expect(200)
    ).body.payload;
    expect(profit).toMatchObject({
      saleId: cashSaleId,
      totalRevenue: 20000,
      costAvailable: true,
      totalCost: 15000,
      grossProfit: 5000,
      marginPercent: 25,
    });
    await call('get', `/sales/${randomUUID()}/profit`, owner).expect(404);
    await call('put', `/sales/${randomUUID()}/items`, owner, revised).expect(
      404,
    );
  });
});
