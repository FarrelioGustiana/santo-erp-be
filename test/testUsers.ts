import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { QueryTypes } from 'sequelize';
import type { Sequelize } from 'sequelize-typescript';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PermissionKey } from '../src/modules/auth/permission.constant.js';

export type TestUser = { userId: string; loadoutId: string; token: string };

/**
 * A throwaway employee whose loadout grants exactly `keys`, signed in through the real route.
 * Every row it writes carries its id, so `removeTestUsers()` can delete them all.
 */
export async function createEmployee(
  app: INestApplication<App>,
  sequelize: Sequelize,
  keys: PermissionKey[],
): Promise<TestUser> {
  const userId = randomUUID();
  const email = `e2e-${userId}@example.test`;
  const password = randomBytes(12).toString('base64url');

  const [loadout] = await sequelize.query<{ id: string }>(
    `insert into public.loadouts (name, description) values (:name, 'e2e test') returning id`,
    { type: QueryTypes.SELECT, replacements: { name: `e2e-${userId}` } },
  );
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

  return {
    userId,
    loadoutId: loadout.id,
    token: response.body.payload.accessToken,
  };
}

/** Deletes the users and everything tied to them, in foreign-key order. Never touches other rows. */
export async function removeTestUsers(
  sequelize: Sequelize,
  users: TestUser[],
): Promise<void> {
  if (users.length === 0) return;
  const ids = users.map((user) => user.userId);
  const loadoutIds = users.map((user) => user.loadoutId);
  const run = (sql: string, replacements: Record<string, unknown>) =>
    sequelize.query(sql, { replacements });

  await run(
    'delete from public.product_activity_log where actor_id in (:ids)',
    { ids },
  );
  await run('delete from public.stock_movements where created_by in (:ids)', {
    ids,
  });
  await run('delete from public.products where created_by in (:ids)', { ids });
  await run('delete from public.customers where created_by in (:ids)', { ids });
  await run('delete from auth.refresh_tokens where user_id in (:ids)', { ids });
  await run('delete from public.user_profiles where user_id in (:ids)', {
    ids,
  });
  await run('delete from public.loadouts where id in (:loadoutIds)', {
    loadoutIds,
  });
  await run('delete from auth.users where id in (:ids)', { ids });
}
