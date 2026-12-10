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
import {
  PERMISSION,
  type PermissionKey,
} from '../src/modules/auth/permission.constant.js';
import { createEmployee, removeTestUsers, type TestUser } from './testUsers.js';

// Accounts and loadouts. The test only acts on accounts and loadouts it creates: throwaway users
// from createEmployee(), accounts made through POST /users (ids collected below), and loadouts named
// `e2e-<tag> …`. Real accounts are only counted, never changed.
// Each sign-in and password hash is scrypt (~1 s here), so tests get more than the default 5 s.
describe('Users and loadouts (e2e)', { timeout: 30_000 }, () => {
  let app: INestApplication<App>;
  let sequelize: Sequelize;
  const users: TestUser[] = [];
  const createdAccountIds: string[] = [];
  let owner: TestUser;
  let admin: TestUser;
  let junior: TestUser; // also an admin, with fewer rights than `admin`
  let karyawanKeys: { key: PermissionKey }[] = [];
  let stranger: TestUser;
  const tag = `e2e-${randomUUID().slice(0, 8)}`;
  const email = `${tag}-new@example.test`;
  let accountId: string;
  let loadoutId: string;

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
  const login = (password: string) =>
    request(app.getHttpServer()).post('/auth/login').send({ email, password });
  const one = async <T extends object>(
    sql: string,
    replacements = {},
  ): Promise<T> =>
    (
      await sequelize.query<T>(sql, { type: QueryTypes.SELECT, replacements })
    )[0] as T;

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
    // An employee may only grant rights they hold, so the admin holds Karyawan's rights (new
    // accounts start there) plus the two used below.
    karyawanKeys = await sequelize.query<{ key: PermissionKey }>(
      `select lp.permission_key as key from public.loadout_permissions lp
         join public.loadouts l on l.id = lp.loadout_id
        where l.name = 'Karyawan' and l.is_system`,
      { type: QueryTypes.SELECT },
    );
    admin = await createEmployee(app, sequelize, [
      ...new Set<PermissionKey>([
        ...karyawanKeys.map((row) => row.key),
        PERMISSION.USERS_MANAGE,
        PERMISSION.LOADOUTS_MANAGE,
        PERMISSION.PRODUCTS_VIEW,
        PERMISSION.SALES_CREATE,
      ]),
    ]);
    users.push(admin);
    junior = await createEmployee(app, sequelize, [
      PERMISSION.USERS_MANAGE,
      PERMISSION.LOADOUTS_MANAGE,
      PERMISSION.PRODUCTS_VIEW,
    ]);
    users.push(junior);
    stranger = await createEmployee(app, sequelize, [PERMISSION.PRODUCTS_VIEW]);
    users.push(stranger);
  }, 30_000);

  afterAll(async () => {
    try {
      if (sequelize && createdAccountIds.length > 0) {
        const replacements = { ids: createdAccountIds };
        await sequelize.query(
          'delete from auth.refresh_tokens where user_id in (:ids)',
          { replacements },
        );
        await sequelize.query(
          'delete from public.user_profiles where user_id in (:ids)',
          { replacements },
        );
        await sequelize.query('delete from auth.users where id in (:ids)', {
          replacements,
        });
      }
      if (sequelize) {
        await sequelize.query(
          'delete from public.loadouts where name like :pattern and not is_system',
          { replacements: { pattern: `${tag}%` } },
        );
      }
    } finally {
      if (sequelize) await removeTestUsers(sequelize, users);
      await app?.close();
    }
  });

  it('creates an employee account on Karyawan, once per email', async () => {
    const body = { email: `  ${email.toUpperCase()} `, password: 'rahasia1' };
    await call('post', '/users', undefined, body).expect(401);
    await call('post', '/users', stranger.token, body).expect(403);
    await call('post', '/users', admin.token, {
      email: 'not-an-email',
      password: 'rahasia1',
    }).expect(422);
    await call('post', '/users', admin.token, {
      email,
      password: '12345',
    }).expect(422);

    const created = (
      await call('post', '/users', admin.token, body).expect(201)
    ).body.payload;
    accountId = created.id;
    createdAccountIds.push(accountId);
    expect(created).toMatchObject({
      email,
      accessType: 'employee',
      loadoutName: 'Karyawan',
      isDisabled: false,
    });
    const stored = await one<{ scrypt: boolean }>(
      "select encrypted_password not like '$2%' as scrypt from auth.users where id = :id",
      { id: accountId },
    );
    expect(stored.scrypt).toBe(true);

    const again = await call('post', '/users', admin.token, {
      ...body,
      email: email.toUpperCase(),
    }).expect(409);
    expect(again.body.code).toBe('email_taken');

    await login('rahasia1').expect(200);

    const list = (await call('get', '/users', admin.token).expect(200)).body
      .payload;
    const total = await one<{ n: number }>(
      'select count(*)::int as n from auth.users',
    );
    expect(list).toHaveLength(total.n);
    expect(list.some((row: { id: string }) => row.id === accountId)).toBe(true);
    await call('get', '/users', stranger.token).expect(403);
  });

  it('sets an employee password and signs the account out everywhere', async () => {
    const before = (await login('rahasia1').expect(200)).body.payload;

    await call('post', `/users/${accountId}/password`, stranger.token, {
      newPassword: 'baru1234',
    }).expect(403);
    await call('post', `/users/${accountId}/password`, admin.token, {
      newPassword: 'baru1234',
    }).expect(200);

    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: before.refreshToken })
      .expect(401);
    await login('rahasia1').expect(401);
    await login('baru1234').expect(200);

    const ownerRefused = await call(
      'post',
      `/users/${owner.userId}/password`,
      admin.token,
      {
        newPassword: 'baru1234',
      },
    ).expect(409);
    expect(ownerRefused.body.code).toBe('owner_protected');
    const selfRefused = await call(
      'post',
      `/users/${admin.userId}/password`,
      admin.token,
      {
        newPassword: 'baru1234',
      },
    ).expect(409);
    expect(selfRefused.body.code).toBe('cannot_change_self');
    await call('post', `/users/${randomUUID()}/password`, admin.token, {
      newPassword: 'baru1234',
    }).expect(404);
  });

  it('disables and enables accounts, never yourself or an owner', async () => {
    const session = (await login('baru1234').expect(200)).body.payload;

    const disabled = (
      await call('post', `/users/${accountId}/disable`, admin.token).expect(200)
    ).body.payload;
    expect(disabled.isDisabled).toBe(true);
    await call('get', '/auth/me', session.accessToken).expect(401);
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: session.refreshToken })
      .expect(401);
    expect((await login('baru1234').expect(403)).body.code).toBe(
      'account_disabled',
    );

    const enabled = (
      await call('post', `/users/${accountId}/enable`, admin.token).expect(200)
    ).body.payload;
    expect(enabled.isDisabled).toBe(false);
    await login('baru1234').expect(200);

    const self = await call(
      'post',
      `/users/${admin.userId}/disable`,
      admin.token,
    ).expect(409);
    expect(self.body.code).toBe('cannot_change_self');
    const ownerRefused = await call(
      'post',
      `/users/${owner.userId}/disable`,
      admin.token,
    ).expect(409);
    expect(ownerRefused.body.code).toBe('owner_protected');
    await call('post', `/users/${randomUUID()}/disable`, admin.token).expect(
      404,
    );
  });

  it('creates loadouts and changes their rights, which apply on the next request', async () => {
    await call('get', '/loadouts', stranger.token).expect(403);
    const catalog = (
      await call('get', '/loadouts/permissions', admin.token).expect(200)
    ).body.payload;
    expect(catalog).toHaveLength(Object.keys(PERMISSION).length);

    const created = (
      await call('post', '/loadouts', admin.token, {
        name: `  ${tag}   Kasir `,
        description: 'e2e',
        permissionKeys: [PERMISSION.SALES_CREATE],
      }).expect(201)
    ).body.payload;
    loadoutId = created.id;
    expect(created).toMatchObject({
      name: `${tag} Kasir`,
      isSystem: false,
      userCount: 0,
      permissionKeys: [PERMISSION.SALES_CREATE],
    });

    const taken = await call('post', '/loadouts', admin.token, {
      name: `${tag.toUpperCase()} KASIR`,
      permissionKeys: [],
    }).expect(409);
    expect(taken.body.code).toBe('loadout_name_taken');
    await call('post', '/loadouts', admin.token, {
      name: `${tag} x`,
      permissionKeys: ['not.a.key'],
    }).expect(422);

    // Put the new account on it; it may not view products yet.
    const moved = (
      await call('put', `/users/${accountId}/loadout`, admin.token, {
        loadoutId,
      }).expect(200)
    ).body.payload;
    expect(moved.loadoutName).toBe(`${tag} Kasir`);
    const session = (await login('baru1234').expect(200)).body.payload;
    await call('get', '/products', session.accessToken).expect(403);

    const replaced = (
      await call('put', `/loadouts/${loadoutId}/permissions`, admin.token, {
        permissionKeys: [PERMISSION.PRODUCTS_VIEW, PERMISSION.SALES_CREATE],
      }).expect(200)
    ).body.payload;
    expect(replaced.permissionKeys).toHaveLength(2);
    expect(replaced.userCount).toBe(1);
    await call('get', '/products', session.accessToken).expect(200); // same token, new rights
  });

  it('protects Owner, Karyawan, yourself, and loadouts in use', async () => {
    const all = (await call('get', '/loadouts', admin.token).expect(200)).body
      .payload;
    const ownerLoadout = all.find(
      (row: { name: string }) => row.name === 'Owner',
    );
    const karyawan = all.find(
      (row: { name: string }) => row.name === 'Karyawan',
    );

    const ownerEdit = await call(
      'put',
      `/loadouts/${ownerLoadout.id}/permissions`,
      admin.token,
      {
        permissionKeys: [],
      },
    ).expect(409);
    expect(ownerEdit.body.code).toBe('loadout_system');
    const karyawanDelete = await call(
      'delete',
      `/loadouts/${karyawan.id}`,
      admin.token,
    ).expect(409);
    expect(karyawanDelete.body.code).toBe('loadout_system');

    const toOwner = await call(
      'put',
      `/users/${accountId}/loadout`,
      admin.token,
      {
        loadoutId: ownerLoadout.id,
      },
    ).expect(409);
    expect(toOwner.body.code).toBe('owner_loadout_protected');
    const self = await call(
      'put',
      `/users/${admin.userId}/loadout`,
      admin.token,
      { loadoutId },
    ).expect(409);
    expect(self.body.code).toBe('cannot_change_self');
    const unknown = await call(
      'put',
      `/users/${accountId}/loadout`,
      admin.token,
      {
        loadoutId: randomUUID(),
      },
    ).expect(422);
    expect(unknown.body.code).toBe('loadout_unavailable');

    const inUse = await call(
      'delete',
      `/loadouts/${loadoutId}`,
      admin.token,
    ).expect(409);
    expect(inUse.body.code).toBe('loadout_in_use');
    await call('put', `/users/${accountId}/loadout`, admin.token, {
      loadoutId: karyawan.id,
    }).expect(200);
    await call('delete', `/loadouts/${loadoutId}`, admin.token).expect(200);
    await call('get', `/loadouts/${loadoutId}`, admin.token).expect(404);
  });

  it('keeps admins within their own rights; only the owner hands out admin rights', async () => {
    const expectCode = async (
      pending: request.Test,
      status: number,
      code: string,
    ) => expect((await pending.expect(status)).body.code).toBe(code);

    // Granting: only rights you hold, never the admin rights.
    await expectCode(
      call('post', '/loadouts', junior.token, {
        name: `${tag} revenue`,
        permissionKeys: [PERMISSION.SALES_VIEW_REVENUE],
      }),
      403,
      'rights_beyond_yours',
    );
    await expectCode(
      call('post', '/loadouts', admin.token, {
        name: `${tag} admins`,
        permissionKeys: [PERMISSION.USERS_MANAGE],
      }),
      403,
      'admin_rights_owner_only',
    );
    const owned = (
      await call('post', '/loadouts', owner.token, {
        name: `${tag} admins`,
        permissionKeys: [PERMISSION.USERS_MANAGE],
      }).expect(201)
    ).body.payload;
    expect(owned.permissionKeys).toEqual([PERMISSION.USERS_MANAGE]);

    // Changing a loadout: only the keys you hold may be added or removed.
    const cashier = (
      await call('post', '/loadouts', admin.token, {
        name: `${tag} cashier`,
        permissionKeys: [PERMISSION.SALES_CREATE],
      }).expect(201)
    ).body.payload;
    await expectCode(
      call('put', `/loadouts/${cashier.id}/permissions`, junior.token, {
        permissionKeys: [PERMISSION.PRODUCTS_VIEW],
      }),
      403,
      'rights_beyond_yours',
    );
    const widened = (
      await call('put', `/loadouts/${cashier.id}/permissions`, junior.token, {
        permissionKeys: [PERMISSION.SALES_CREATE, PERMISSION.PRODUCTS_VIEW],
      }).expect(200)
    ).body.payload;
    expect(widened.permissionKeys).toHaveLength(2);
    await expectCode(
      call('put', `/loadouts/${owned.id}/permissions`, admin.token, {
        permissionKeys: [PERMISSION.USERS_MANAGE, PERMISSION.PRODUCTS_VIEW],
      }),
      403,
      'admin_rights_owner_only',
    );

    // Your own loadout: never, even to add a right you hold.
    await expectCode(
      call('put', `/loadouts/${junior.loadoutId}/permissions`, junior.token, {
        permissionKeys: [PERMISSION.PRODUCTS_VIEW],
      }),
      409,
      'cannot_change_self',
    );

    // Accounts holding an admin right or a right you lack: no reset, disable or move.
    await expectCode(
      call('post', `/users/${admin.userId}/password`, junior.token, {
        newPassword: 'baru1234',
      }),
      403,
      'account_outranks_you',
    );
    await expectCode(
      call('post', `/users/${admin.userId}/disable`, junior.token),
      403,
      'account_outranks_you',
    );
    await expectCode(
      call('put', `/users/${junior.userId}/loadout`, admin.token, {
        loadoutId: cashier.id,
      }),
      403,
      'account_outranks_you',
    );
    // So is creating an account (on Karyawan) whose password you know.
    const juniorKeys: string[] = [PERMISSION.PRODUCTS_VIEW];
    const karyawanBeyond = karyawanKeys.some(
      (row) => !juniorKeys.includes(row.key),
    );
    const created = await call('post', '/users', junior.token, {
      email: `${tag}-junior@example.test`,
      password: 'rahasia1',
    });
    if (created.status === 201) createdAccountIds.push(created.body.payload.id);
    expect(created.status).toBe(karyawanBeyond ? 403 : 201);
    if (karyawanBeyond) expect(created.body.code).toBe('rights_beyond_yours');

    // Moving someone onto a loadout with rights you lack is granting them.
    await expectCode(
      call('put', `/users/${stranger.userId}/loadout`, junior.token, {
        loadoutId: cashier.id,
      }),
      403,
      'rights_beyond_yours',
    );
    const unchanged = await one<{ loadout_id: string }>(
      'select loadout_id from public.user_profiles where user_id = :id',
      { id: stranger.userId },
    );
    expect(unchanged.loadout_id).toBe(stranger.loadoutId);

    await call('delete', `/loadouts/${cashier.id}`, admin.token).expect(200);
    await call('delete', `/loadouts/${owned.id}`, owner.token).expect(200);
  });
});
