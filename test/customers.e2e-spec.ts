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

// Customers on the restored database. Rows created here carry a throwaway user's id
// (customers.created_by) and are removed afterwards; real customers are only read and counted.
describe('Customers (e2e)', () => {
  let app: INestApplication<App>;
  let sequelize: Sequelize;
  const users: TestUser[] = [];
  let manager: TestUser;
  let viewer: TestUser;
  const tag = `e2e-${randomUUID().slice(0, 8)}`;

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
      PERMISSION.CUSTOMERS_VIEW,
      PERMISSION.CUSTOMERS_MANAGE,
    ]);
    users.push(manager);
    viewer = await createEmployee(app, sequelize, [PERMISSION.CUSTOMERS_VIEW]);
    users.push(viewer);
  });

  afterAll(async () => {
    if (sequelize) await removeTestUsers(sequelize, users);
    await app?.close();
  });

  it('needs customers.view to read and customers.manage to write', async () => {
    await call('get', '/customers').expect(401);
    await call('get', '/customers', viewer).expect(200);
    const denied = await call('post', '/customers', viewer, {
      name: `${tag} A`,
    }).expect(403);
    expect(denied.body.code).toBe('forbidden');
  });

  it('counts every customer, active ones first', async () => {
    const [{ n }] = await sequelize.query<{ n: number }>(
      'select count(*)::int as n from public.customers',
      { type: QueryTypes.SELECT },
    );
    const { payload } = (
      await call('get', '/customers?limit=100', viewer).expect(200)
    ).body;
    expect(payload.count).toBe(n);

    const flags = payload.results.map((c: { isActive: boolean }) => c.isActive);
    expect(flags).toEqual([...flags].sort((a, b) => Number(b) - Number(a)));
  });

  it('creates, updates, deactivates and activates a customer', async () => {
    const created = await call('post', '/customers', manager, {
      name: `  ${tag} Bengkel Maju  `,
      customerType: 'bengkel',
      phone: ' 0812 ',
      address: '',
    }).expect(201);
    const customer = created.body.payload;
    expect(customer).toMatchObject({
      name: `${tag} Bengkel Maju`,
      customerType: 'bengkel',
      phone: '0812',
      address: null,
      notes: null,
      isActive: true,
    });

    const [row] = await sequelize.query<{ created_by: string }>(
      'select created_by from public.customers where id = :id',
      { type: QueryTypes.SELECT, replacements: { id: customer.id } },
    );
    expect(row.created_by).toBe(manager.userId);

    const updated = await call('put', `/customers/${customer.id}`, manager, {
      name: `${tag} Bengkel Maju Jaya`,
      notes: 'langganan',
    }).expect(200);
    expect(updated.body.payload).toMatchObject({
      name: `${tag} Bengkel Maju Jaya`,
      customerType: 'umum', // full replacement: type left out falls back to umum
      phone: null,
      notes: 'langganan',
    });

    const off = await call(
      'post',
      `/customers/${customer.id}/deactivate`,
      manager,
    ).expect(200);
    expect(off.body.payload.isActive).toBe(false);

    const active = await call(
      'get',
      `/customers?status=active&search=${encodeURIComponent(tag)}`,
      viewer,
    ).expect(200);
    expect(active.body.payload.count).toBe(0);

    const on = await call(
      'post',
      `/customers/${customer.id}/activate`,
      manager,
    ).expect(200);
    expect(on.body.payload.isActive).toBe(true);

    const found = await call('get', `/customers/${customer.id}`, viewer).expect(
      200,
    );
    expect(found.body.payload.id).toBe(customer.id);
  });

  it('filters by type and searches every word', async () => {
    await call('post', '/customers', manager, {
      name: `${tag} Toko Grosir Abadi`,
      customerType: 'grosir',
    }).expect(201);
    await call('post', '/customers', manager, {
      name: `${tag} Pak Budi`,
    }).expect(201);

    const grosir = await call(
      'get',
      `/customers?customerType=grosir&search=${encodeURIComponent(tag)}`,
      viewer,
    ).expect(200);
    expect(
      grosir.body.payload.results.map((c: { name: string }) => c.name),
    ).toEqual([`${tag} Toko Grosir Abadi`]);

    const words = await call(
      'get',
      `/customers?search=${encodeURIComponent(`${tag} budi`)}`,
      viewer,
    ).expect(200);
    expect(words.body.payload.count).toBe(1);
  });

  it('validates input and answers customer_not_found', async () => {
    await call('post', '/customers', manager, { name: '   ' }).expect(422);
    await call('post', '/customers', manager, {
      name: `${tag} X`,
      customerType: 'vip',
    }).expect(422);
    await call('post', '/customers', manager, { name: 'x'.repeat(121) }).expect(
      422,
    );

    const missing = await call('put', `/customers/${randomUUID()}`, manager, {
      name: `${tag} Y`,
    }).expect(404);
    expect(missing.body.code).toBe('customer_not_found');
    await call('get', '/customers/not-a-uuid', viewer).expect(422);
  });
});
