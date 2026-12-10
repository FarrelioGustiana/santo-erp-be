import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import type { AuthUser } from './auth.contract.js';
import type { AccessType, PermissionKey } from './permission.constant.js';

type AuthUserRow = {
  id: string;
  email: string | null;
  access_type: AccessType;
  loadout_id: string | null;
  loadout_name: string | null;
  is_disabled: boolean;
  permissions: PermissionKey[] | null;
};

export type StoredCredentials = {
  userId: string;
  passwordHash: string | undefined;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Reads and writes the account tables sign-in needs: `auth.users` (imported from Supabase, bcrypt
 * hashes included) and the profile/loadout tables. The password hash never leaves this class
 * except to `CredentialsService`.
 */
@Injectable()
export class AuthUsersService {
  constructor(@InjectConnection() private readonly sequelize: Sequelize) {}

  /** The user with profile and loadout keys; null when unknown, deleted or without a profile. */
  async findById(userId: string): Promise<AuthUser | null> {
    if (!UUID.test(userId)) return null;

    const rows = await this.sequelize.query<AuthUserRow>(
      `select u.id, u.email, p.access_type, p.loadout_id, l.name as loadout_name, p.is_disabled,
              array(select lp.permission_key from public.loadout_permissions lp
                    where lp.loadout_id = p.loadout_id order by lp.permission_key) as permissions
         from auth.users u
         join public.user_profiles p on p.user_id = u.id
         left join public.loadouts l on l.id = p.loadout_id
        where u.id = :userId
          and u.deleted_at is null
          and (u.banned_until is null or u.banned_until < now())`,
      { type: QueryTypes.SELECT, replacements: { userId } },
    );

    const row = rows[0];
    if (!row) return null;

    return {
      id: row.id,
      email: row.email,
      accessType: row.access_type,
      loadoutId: row.loadout_id,
      loadoutName: row.loadout_name,
      isDisabled: row.is_disabled,
      loadoutPermissions: row.permissions ?? [],
    };
  }

  /** Id and hash for an email (case-insensitive); null when no active account has it. */
  async findCredentials(email: string): Promise<StoredCredentials | null> {
    const rows = await this.sequelize.query<{
      id: string;
      encrypted_password: string | null;
    }>(
      `select id, encrypted_password
         from auth.users
        where lower(email) = lower(:email)
          and deleted_at is null
          and (banned_until is null or banned_until < now())
        order by created_at
        limit 1`,
      { type: QueryTypes.SELECT, replacements: { email } },
    );

    const row = rows[0];
    if (!row) return null;

    return {
      userId: row.id,
      passwordHash: row.encrypted_password || undefined,
    };
  }

  async updatePasswordHash(
    userId: string,
    passwordHash: string,
  ): Promise<void> {
    await this.sequelize.query(
      'update auth.users set encrypted_password = :passwordHash, updated_at = now() where id = :userId',
      { type: QueryTypes.UPDATE, replacements: { userId, passwordHash } },
    );
  }

  /**
   * Creates the profile on first sign-in through the existing SQL function (the first account ever
   * becomes the owner). The function reads the user from `auth.uid()`, which the shim takes from
   * `app.user_id` for this transaction only.
   */
  async ensureProfile(userId: string): Promise<void> {
    await this.sequelize.transaction(async (transaction) => {
      await this.sequelize.query(
        "select set_config('app.user_id', :userId, true)",
        {
          type: QueryTypes.SELECT,
          replacements: { userId },
          transaction,
        },
      );
      await this.sequelize.query('select 1 from public.ensure_user_profile()', {
        type: QueryTypes.SELECT,
        transaction,
      });
    });
  }

  /** Every permission key, in catalog order. */
  async permissionCatalog(): Promise<string[]> {
    const rows = await this.sequelize.query<{ key: string }>(
      'select key from public.permission_catalog order by sort_order, key',
      { type: QueryTypes.SELECT },
    );
    return rows.map((row) => row.key);
  }
}
