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

// One sale on two products a throwaway owner creates; receipts are made for that sale only.
// Everything is deleted by the test users' ids afterwards (receipt lines cascade).
describe('Receipts (e2e)', () => {
  let app: INestApplication<App>;
  let sequelize: Sequelize;
  const users: TestUser[] = [];
  let owner: TestUser;
  let cashier: TestUser;
  let historian: TestUser;
  let stranger: TestUser;
  const tag = `e2e-${randomUUID().slice(0, 8)}`;
  let saleId: string;
  let lines: {
    id: string;
    productId: string;
    productName: string;
    quantity: number;
    price: number;
  }[];
  let receiptId: string;
  let receiptNumber: string;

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
  const receiptsOfSale = async () =>
    (
      await sequelize.query<{ n: number }>(
        'select count(*)::int as n from public.receipts where sale_id = :saleId',
        { type: QueryTypes.SELECT, replacements: { saleId } },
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

    owner = await createEmployee(app, sequelize, [], 'owner');
    users.push(owner);
    cashier = await createEmployee(app, sequelize, [PERMISSION.SALES_CREATE]);
    users.push(cashier);
    historian = await createEmployee(app, sequelize, [
      PERMISSION.SALES_VIEW_HISTORY,
    ]);
    users.push(historian);
    stranger = await createEmployee(app, sequelize, [PERMISSION.PRODUCTS_VIEW]);
    users.push(stranger);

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
    const productA = await product('Alpha');
    const productB = await product('Beta');
    const [cash] = await sequelize.query<{ id: string }>(
      "select id from public.payment_methods where lower(name) = 'cash'",
      { type: QueryTypes.SELECT },
    );

    const sale = (
      await call('post', '/sales', cashier, {
        requestKey: randomUUID(),
        paymentMethodId: cash.id,
        cashReceived: 100000,
        customerName: `${tag} buyer`,
        items: [
          { productId: productA, quantity: 2, price: 20000 },
          {
            productId: productB,
            quantity: 1,
            price: 18000,
            priceType: 'workshop',
          },
        ],
      }).expect(201)
    ).body.payload;
    saleId = sale.id;
    lines = sale.items;
  }, 30_000); // four sign-ins, two products and a sale

  afterAll(async () => {
    try {
      if (sequelize) await removeTestUsers(sequelize, users);
    } finally {
      await app?.close();
    }
  });

  it('makes a receipt with the printed prices, for sales.create or sales.view_history', async () => {
    const body = {
      saleId,
      // The first line printed cheaper than charged; the second as charged.
      items: lines.map((line, index) => ({
        saleItemId: line.id,
        receiptPrice: index === 0 ? line.price - 1000 : line.price,
      })),
    };
    await call('post', '/receipts', undefined, body).expect(401);
    await call('post', '/receipts', stranger, body).expect(403);

    const receipt = (await call('post', '/receipts', cashier, body).expect(201))
      .body.payload;
    receiptId = receipt.id;
    receiptNumber = receipt.receiptNumber;
    expect(receiptNumber).toMatch(/^[2-9A-HJKMNP-TV-Z]{12}$/);
    const expected = lines.reduce(
      (sum, line, index) =>
        sum + line.quantity * (index === 0 ? line.price - 1000 : line.price),
      0,
    );
    expect(receipt).toMatchObject({
      saleId,
      status: 'active',
      totalAmount: expected,
      paymentMethodName: 'Cash',
      cashReceived: 100000,
      customerName: `${tag} buyer`,
    });
    expect(receipt.items).toHaveLength(2);
    const first = receipt.items.find(
      (item: { productName: string }) =>
        item.productName === lines[0].productName,
    );
    expect(first).toMatchObject({
      actualUnitPrice: lines[0].price,
      receiptUnitPrice: lines[0].price - 1000,
      subtotal: lines[0].quantity * (lines[0].price - 1000),
    });

    // A history reader may make one too (reprint with other prices).
    await call('post', '/receipts', historian, body).expect(201);
    expect(await receiptsOfSale()).toBe(2);
  });

  it('refuses a receipt that does not match the sale, saving nothing', async () => {
    const before = await receiptsOfSale();
    const item = (index: number) => ({
      saleItemId: lines[index].id,
      receiptPrice: 1,
    });

    const incomplete = await call('post', '/receipts', cashier, {
      saleId,
      items: [item(0)],
    }).expect(422);
    expect(incomplete.body.code).toBe('receipt_items_incomplete');

    const mismatch = await call('post', '/receipts', cashier, {
      saleId,
      items: [item(0), { saleItemId: randomUUID(), receiptPrice: 1 }],
    }).expect(422);
    expect(mismatch.body.code).toBe('receipt_item_mismatch');

    const unknownSale = await call('post', '/receipts', cashier, {
      saleId: randomUUID(),
      items: [item(0)],
    }).expect(404);
    expect(unknownSale.body.code).toBe('sale_not_found');

    // Caught before the database: the same line twice, a negative price.
    await call('post', '/receipts', cashier, {
      saleId,
      items: [item(0), item(0)],
    }).expect(422);
    await call('post', '/receipts', cashier, {
      saleId,
      items: [item(0), { saleItemId: lines[1].id, receiptPrice: -1 }],
    }).expect(422);

    expect(await receiptsOfSale()).toBe(before);
  });

  it('lists and opens receipts for sales.create or sales.view_history only', async () => {
    await call('get', '/receipts', stranger).expect(403);

    const bySale = (
      await call('get', `/receipts?saleId=${saleId}`, historian).expect(200)
    ).body.payload;
    expect(bySale.count).toBe(2);
    expect(bySale.results[0].items).toHaveLength(2);

    const byNumber = (
      await call(
        'get',
        `/receipts?search=${receiptNumber.toLowerCase()}`,
        cashier,
      ).expect(200)
    ).body.payload;
    expect(byNumber.results.map((row: { id: string }) => row.id)).toContain(
      receiptId,
    );

    const byCustomer = (
      await call(
        'get',
        `/receipts?search=${encodeURIComponent(`${tag} buyer`)}`,
        cashier,
      ).expect(200)
    ).body.payload;
    expect(byCustomer.count).toBe(2);

    const one = (
      await call('get', `/receipts/${receiptId}`, historian).expect(200)
    ).body.payload;
    expect(one.receiptNumber).toBe(receiptNumber);
    expect(JSON.stringify(one)).not.toContain('cost');

    const missing = await call(
      'get',
      `/receipts/${randomUUID()}`,
      cashier,
    ).expect(404);
    expect(missing.body.code).toBe('receipt_not_found');
    await call('get', '/receipts/not-a-uuid', cashier).expect(422);
  });

  it('stops the owner revising a sale once it has a receipt', async () => {
    const refused = await call('put', `/sales/${saleId}/items`, owner, {
      items: [{ productId: lines[0].productId, quantity: 1, price: 20000 }],
    }).expect(409);
    expect(refused.body.code).toBe('sale_has_receipt');

    const sale = (await call('get', `/sales/${saleId}`, owner).expect(200)).body
      .payload;
    expect(
      sale.receipts.map((receipt: { id: string }) => receipt.id),
    ).toContain(receiptId);
    expect(sale.totalAmount).toBe(58000); // unchanged
  });
});
