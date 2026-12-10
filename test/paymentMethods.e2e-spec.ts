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

// payment_methods has no created_by: methods made here are named `e2e-<tag> …` and deleted by that
// name afterwards. Cash/QRIS (system methods) are only used for actions the database refuses.
describe('Payment methods (e2e)', () => {
  let app: INestApplication<App>;
  let sequelize: Sequelize;
  const users: TestUser[] = [];
  let admin: TestUser;
  let cashier: TestUser;
  const tag = `e2e-${randomUUID().slice(0, 8)}`;

  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    user?: TestUser,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())[method](path);
    if (user) req.set('Authorization', `Bearer ${user.token}`);
    return body ? req.send(body) : req;
  };
  const count = async (where: string) =>
    (
      await sequelize.query<{ n: number }>(
        `select count(*)::int as n from public.payment_methods where ${where}`,
        { type: QueryTypes.SELECT },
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

    admin = await createEmployee(app, sequelize, [PERMISSION.USERS_MANAGE]);
    users.push(admin);
    cashier = await createEmployee(app, sequelize, [PERMISSION.SALES_CREATE]);
    users.push(cashier);
  });

  afterAll(async () => {
    try {
      if (sequelize) {
        // Never Cash/QRIS, even if a regression let a test rename one to the e2e prefix.
        await sequelize.query(
          'delete from public.payment_methods where name like :pattern and not is_system',
          { replacements: { pattern: `${tag}%` } },
        );
      }
    } finally {
      if (sequelize) await removeTestUsers(sequelize, users);
      await app?.close();
    }
  });

  it('shows active methods to any signed-in user, and all of them only to users.manage', async () => {
    await call('get', '/payment-methods').expect(401);

    const cashierAll = (
      await call('get', '/payment-methods?status=all', cashier).expect(200)
    ).body.payload;
    expect(cashierAll).toHaveLength(await count('is_active'));

    const adminAll = (
      await call('get', '/payment-methods?status=all', admin).expect(200)
    ).body.payload;
    expect(adminAll).toHaveLength(await count('true'));
  });

  it('needs users.manage to change methods', async () => {
    const response = await call('post', '/payment-methods', cashier, {
      name: `${tag} X`,
    }).expect(403);
    expect(response.body.code).toBe('forbidden');
  });

  it('creates, renames, deactivates and deletes a method', async () => {
    const created = (
      await call('post', '/payment-methods', admin, {
        name: `${tag}   Transfer  BCA`,
      }).expect(201)
    ).body.payload;
    expect(created).toMatchObject({
      name: `${tag} Transfer BCA`,
      isActive: true,
      isSystem: false,
    });

    const duplicate = await call('post', '/payment-methods', admin, {
      name: `${tag} transfer bca`.toUpperCase(),
    }).expect(409);
    expect(duplicate.body.code).toBe('payment_method_name_taken');

    const renamed = await call('put', `/payment-methods/${created.id}`, admin, {
      name: `${tag} Transfer Mandiri`,
    }).expect(200);
    expect(renamed.body.payload.name).toBe(`${tag} Transfer Mandiri`);

    const stillActive = await call(
      'delete',
      `/payment-methods/${created.id}`,
      admin,
    ).expect(409);
    expect(stillActive.body.code).toBe('payment_method_active');

    const off = await call(
      'post',
      `/payment-methods/${created.id}/deactivate`,
      admin,
    ).expect(200);
    expect(off.body.payload.isActive).toBe(false);
    const forCashier = (
      await call('get', '/payment-methods', cashier).expect(200)
    ).body.payload;
    expect(forCashier.some((m: { id: string }) => m.id === created.id)).toBe(
      false,
    );

    const deleted = await call(
      'delete',
      `/payment-methods/${created.id}`,
      admin,
    ).expect(200);
    expect(deleted.body.payload).toEqual({ isSuccess: true });
    await call('post', `/payment-methods/${created.id}/activate`, admin).expect(
      404,
    );
  });

  it('refuses to rename or delete Cash and QRIS', async () => {
    const [system] = await sequelize.query<{ id: string; name: string }>(
      'select id, name from public.payment_methods where is_system limit 1',
      { type: QueryTypes.SELECT },
    );
    expect(system).toBeDefined(); // the restored backup has Cash and QRIS

    const rename = await call('put', `/payment-methods/${system.id}`, admin, {
      name: `${tag} Tunai`,
    }).expect(409);
    expect(rename.body.code).toBe('payment_method_system');
    const remove = await call(
      'delete',
      `/payment-methods/${system.id}`,
      admin,
    ).expect(409);
    expect(remove.body.code).toBe('payment_method_system');

    const [after] = await sequelize.query<{ name: string }>(
      'select name from public.payment_methods where id = :id',
      { type: QueryTypes.SELECT, replacements: { id: system.id } },
    );
    expect(after?.name).toBe(system.name); // still there, unchanged
  });

  it('validates names and answers payment_method_not_found', async () => {
    await call('post', '/payment-methods', admin, { name: '' }).expect(422);
    const blank = await call('post', '/payment-methods', admin, {
      name: '   ',
    }).expect(422);
    expect(blank.body.message).toMatch(/^Nama metode pembayaran/);

    const missing = await call(
      'post',
      `/payment-methods/${randomUUID()}/deactivate`,
      admin,
    ).expect(404);
    expect(missing.body.code).toBe('payment_method_not_found');
  });
});
