import { randomBytes, randomUUID } from 'node:crypto';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/sequelize';
import { ThrottlerGuard } from '@nestjs/throttler';
import bcrypt from 'bcryptjs';
import { QueryTypes } from 'sequelize';
import type { Sequelize } from 'sequelize-typescript';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PERMISSION } from '../src/modules/auth/permission.constant.js';
import { RequirePermission } from '../src/modules/auth/permission.policy.js';

// Routes that exist only in this test, to check the permission guard end to end.
@Controller('e2e-probe')
class ProbeController {
  @Get('products')
  @RequirePermission(PERMISSION.PRODUCTS_VIEW)
  products() {
    return 'ok';
  }

  @Get('users')
  @RequirePermission(PERMISSION.USERS_MANAGE)
  users() {
    return 'ok';
  }

  @Get('undeclared')
  undeclared() {
    return 'should never be reached';
  }
}

// Boots the whole AppModule against the database from .env (migrations applied). Creates one
// throwaway employee with a bcrypt password, as imported from Supabase, and removes it afterwards.
describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  let sequelize: Sequelize;

  const userId = randomUUID();
  const email = `e2e-${userId}@example.test`;
  const password = randomBytes(12).toString('base64url');
  let loadoutId: string;

  const login = (body: object) =>
    request(app.getHttpServer()).post('/auth/login').send(body);
  const refresh = (refreshToken: string) =>
    request(app.getHttpServer()).post('/auth/refresh').send({ refreshToken });
  const get = (path: string, accessToken?: string) => {
    const call = request(app.getHttpServer()).get(path);
    return accessToken
      ? call.set('Authorization', `Bearer ${accessToken}`)
      : call;
  };
  const sql = (query: string, replacements: Record<string, unknown> = {}) =>
    sequelize.query(query, { replacements, type: QueryTypes.RAW });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ProbeController],
    })
      // These tests sign in more often than the 10-per-minute limit allows.
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    sequelize = app.get<Sequelize>(getConnectionToken());

    const [rows] = (await sql(
      `insert into public.loadouts (name, description) values (:name, 'e2e test') returning id`,
      { name: `e2e-${userId}` },
    )) as [{ id: string }[], unknown];
    loadoutId = rows[0].id;
    await sql(
      `insert into public.loadout_permissions (loadout_id, permission_key) values (:loadoutId, :key)`,
      { loadoutId, key: PERMISSION.PRODUCTS_VIEW },
    );
    await sql(
      `insert into auth.users (id, email, encrypted_password, created_at, updated_at)
       values (:userId, :email, :hash, now(), now())`,
      { userId, email, hash: await bcrypt.hash(password, 4) },
    );
    await sql(
      `insert into public.user_profiles (user_id, access_type, loadout_id, email)
       values (:userId, 'employee', :loadoutId, :email)`,
      { userId, loadoutId, email },
    );
  });

  afterAll(async () => {
    if (sequelize) {
      await sql('delete from auth.refresh_tokens where user_id = :userId', {
        userId,
      });
      await sql('delete from public.user_profiles where user_id = :userId', {
        userId,
      });
      await sql('delete from public.loadouts where id = :loadoutId', {
        loadoutId,
      });
      await sql('delete from auth.users where id = :userId', { userId });
    }
    await app?.close();
  });

  it('refuses a wrong password and an unknown email with the same answer', async () => {
    const wrong = await login({ email, password: 'not-the-password' }).expect(
      401,
    );
    const unknown = await login({
      email: `nobody-${userId}@example.test`,
      password,
    }).expect(401);

    expect(wrong.body).toEqual({
      code: 'invalid_credentials',
      message: 'Invalid email or password',
      errors: [],
    });
    expect(unknown.body).toEqual(wrong.body);
  });

  it('validates the body', async () => {
    const response = await login({ email: 'not-an-email' }).expect(422);
    expect(response.body.code).toBe('validation_error');
  });

  it('signs in with the bcrypt password and upgrades the hash to scrypt', async () => {
    const response = await login({
      email: email.toUpperCase(),
      password,
    }).expect(200);

    expect(response.body.code).toBe('success');
    expect(response.body.payload).toMatchObject({
      accessToken: expect.any(String),
      refreshToken: expect.any(String),
      expiresIn: expect.any(Number),
    });

    const [rows] = (await sql(
      'select encrypted_password from auth.users where id = :userId',
      {
        userId,
      },
    )) as [{ encrypted_password: string }[], unknown];
    expect(rows[0].encrypted_password.startsWith('$scrypt$')).toBe(true);
  });

  it('answers /auth/me without a token with a 401 envelope', async () => {
    const response = await get('/auth/me').expect(401);
    expect(response.body).toMatchObject({
      code: expect.any(String),
      errors: [],
    });
  });

  it('returns the profile and loadout keys on /auth/me', async () => {
    const { accessToken } = (await login({ email, password }).expect(200)).body
      .payload;
    const response = await get('/auth/me', accessToken).expect(200);

    expect(response.body.payload).toEqual({
      userId,
      email,
      accessType: 'employee',
      loadoutId,
      loadoutName: `e2e-${userId}`,
      isDisabled: false,
      mobileAllowed: false,
      permissions: [PERMISSION.PRODUCTS_VIEW],
    });
  });

  it('allows a route the loadout grants and refuses one it does not', async () => {
    const { accessToken } = (await login({ email, password }).expect(200)).body
      .payload;

    await get('/e2e-probe/products', accessToken).expect(200);
    const denied = await get('/e2e-probe/users', accessToken).expect(403);
    expect(denied.body.code).toBe('forbidden');
    await get('/e2e-probe/products').expect(401);
  });

  it('denies a route that declares no permission check', async () => {
    const { accessToken } = (await login({ email, password }).expect(200)).body
      .payload;
    await get('/e2e-probe/undeclared', accessToken).expect(403);
  });

  it('rotates refresh tokens and revokes the family when one is reused', async () => {
    const first = (await login({ email, password }).expect(200)).body.payload;

    const second = (await refresh(first.refreshToken).expect(200)).body.payload;
    expect(second.refreshToken).not.toBe(first.refreshToken);
    await get('/auth/me', second.accessToken).expect(200);

    await refresh(first.refreshToken).expect(401); // reuse: theft suspected
    await refresh(second.refreshToken).expect(401); // the whole family is gone
  });

  it('signs a device out with its refresh token', async () => {
    const tokens = (await login({ email, password }).expect(200)).body.payload;

    const response = await request(app.getHttpServer())
      .post('/auth/logout')
      .send({ refreshToken: tokens.refreshToken })
      .expect(200);
    expect(response.body.payload).toEqual({ isSuccess: true });

    await refresh(tokens.refreshToken).expect(401);
  });

  it('shuts out a disabled account at once', async () => {
    const { accessToken, refreshToken } = (
      await login({ email, password }).expect(200)
    ).body.payload;
    await sql(
      'update public.user_profiles set is_disabled = true where user_id = :userId',
      {
        userId,
      },
    );

    try {
      await get('/auth/me', accessToken).expect(401);
      const refused = await refresh(refreshToken).expect(401);
      expect(refused.body.code).toBe('account_unavailable');
      const response = await login({ email, password }).expect(403);
      expect(response.body.code).toBe('account_disabled');
    } finally {
      await sql(
        'update public.user_profiles set is_disabled = false where user_id = :userId',
        {
          userId,
        },
      );
    }
  });
});
