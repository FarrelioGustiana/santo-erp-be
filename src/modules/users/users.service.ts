import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes, type Transaction } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import { type SqlErrorRule, writeAsUser } from '../../common/sqlFunction.js';
import type { AuthUser } from '../auth/auth.contract.js';
import {
  assertCanGrant,
  isOwner,
  keysBeyondReach,
} from '../auth/permission.policy.js';
import { lockLoadoutKeys, sameId } from '../loadouts/loadouts.service.js';
import type {
  UserAccountResponse,
  UserCreateRequest,
} from './users.contract.js';
import { toUserAccount, type UserAccountRow } from './users.entity.js';

const conflict = (code: string) => (message: string) =>
  new ConflictException({ code, message });
const emailTaken = () =>
  new ConflictException({
    code: 'email_taken',
    message: 'Email sudah dipakai akun lain',
  });

/** The user functions' messages → HTTP; the Indonesian text is kept. Unmatched → logged 500. */
const USER_ERRORS: SqlErrorRule[] = [
  {
    messageStartsWith: 'Pengguna tidak memiliki akses',
    toException: (message) =>
      new ForbiddenException({ code: 'forbidden', message }),
  },
  {
    messageStartsWith: 'Pengguna tidak ditemukan',
    toException: (message) =>
      new NotFoundException({ code: 'user_not_found', message }),
  },
  // "… menonaktifkan akunnya sendiri" / "Loadout akun sendiri tidak dapat diubah …"
  {
    messageStartsWith: 'Pengguna tidak dapat menonaktifkan akunnya sendiri',
    toException: conflict('cannot_change_self'),
  },
  {
    messageStartsWith: 'Loadout akun sendiri',
    toException: conflict('cannot_change_self'),
  },
  // "Akun pemilik tidak dapat dinonaktifkan …" / "Loadout pemilik tidak dapat diubah …"
  {
    messageStartsWith: 'Akun pemilik',
    toException: conflict('owner_protected'),
  },
  {
    messageStartsWith: 'Loadout pemilik',
    toException: conflict('owner_protected'),
  },
  {
    messageStartsWith: 'Akses Owner hanya dapat diberikan',
    toException: conflict('owner_loadout_protected'),
  },
  {
    messageStartsWith: 'Loadout tidak ditemukan',
    toException: (message) =>
      new UnprocessableEntityException({
        code: 'loadout_unavailable',
        message,
      }),
  },
  {
    sqlState: '23505',
    messageIncludes: 'users_email_lower_unique_idx',
    toException: emailTaken,
  },
];

/**
 * Accounts (step 7, round 6). Replaces the `create-user` and `reset-password` Edge Functions and
 * calls `list_user_accounts`, `set_user_disabled`, `set_user_loadout` as the signed-in user
 * (strategy A). Disabling an account or setting its password signs it out everywhere
 * (`TokenService.revokeAll`); its access tokens already stop working because every request
 * reloads the account.
 */
@Injectable()
export class UsersService {
  constructor(
    @InjectConnection() private readonly sequelize: Sequelize,
    private readonly tokens: TokenService,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  async findAll(user: AuthUser): Promise<UserAccountResponse[]> {
    return writeAsUser(
      this.sequelize,
      user.id,
      USER_ERRORS,
      async (transaction) => {
        const rows = await this.sequelize.query<UserAccountRow>(
          'select * from public.list_user_accounts()',
          { type: QueryTypes.SELECT, transaction },
        );
        return rows.map(toUserAccount);
      },
    );
  }

  /** A new employee on the system "Karyawan" loadout, as the old Edge Function made them. */
  async create(
    params: UserCreateRequest,
    user: AuthUser,
  ): Promise<UserAccountResponse> {
    const passwordHash = await this.passwordHasher.hash(params.password);
    return writeAsUser(
      this.sequelize,
      user.id,
      USER_ERRORS,
      async (transaction) => {
        const options = { type: QueryTypes.SELECT, transaction } as const;
        // Two requests for one email wait for each other here (the unique index is the backstop).
        await this.sequelize.query(
          "select pg_advisory_xact_lock(hashtextextended('user-email:' || :email, 0))",
          { ...options, replacements: { email: params.email } },
        );
        const taken = await this.sequelize.query(
          'select 1 from auth.users where lower(email) = :email and deleted_at is null',
          { ...options, replacements: { email: params.email } },
        );
        if (taken.length > 0) throw emailTaken();

        const [loadout] = await this.sequelize.query<{ id: string }>(
          "select id from public.loadouts where name = 'Karyawan' and is_system",
          options,
        );
        if (!loadout) {
          throw new ConflictException({
            code: 'employee_loadout_missing',
            message: 'Loadout Karyawan belum tersedia',
          });
        }
        // A new account you know the password of gets Karyawan's rights: you must hold them.
        const karyawan = await lockLoadoutKeys(
          this.sequelize,
          loadout.id,
          transaction,
          'share',
        );
        assertCanGrant(user, karyawan?.keys ?? []);

        // The columns GoTrue would have set, so the row stays a normal Supabase-shaped account.
        const [created] = await this.sequelize.query<{ id: string }>(
          `insert into auth.users (
           id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
           raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
         values (
           gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated',
           'authenticated', :email, :passwordHash, now(),
           '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now())
         returning id`,
          { ...options, replacements: { email: params.email, passwordHash } },
        );
        await this.sequelize.query(
          `insert into public.user_profiles (user_id, email, access_type, loadout_id)
         values (:userId, :email, 'employee', :loadoutId)`,
          {
            type: QueryTypes.INSERT,
            transaction,
            replacements: {
              userId: created.id,
              email: params.email,
              loadoutId: loadout.id,
            },
          },
        );
        return this.findOneIn(created.id, transaction);
      },
    );
  }

  /**
   * Employees only (owner accounts are refused, as before), and not your own account: changing
   * your own password should ask for the old one, which this admin route does not. The account is
   * signed out everywhere in the same transaction, so whoever held the old password loses access.
   */
  async setPassword(
    targetId: string,
    newPassword: string,
    user: AuthUser,
  ): Promise<void> {
    if (sameId(targetId, user.id)) {
      throw new ConflictException({
        code: 'cannot_change_self',
        message: 'Password akun sendiri tidak dapat diubah dari sini',
      });
    }
    const passwordHash = await this.passwordHasher.hash(newPassword);
    await writeAsUser(
      this.sequelize,
      user.id,
      USER_ERRORS,
      async (transaction) => {
        const [profile] = await this.sequelize.query<{ access_type: string }>(
          'select access_type from public.user_profiles where user_id = :targetId for update',
          { type: QueryTypes.SELECT, transaction, replacements: { targetId } },
        );
        if (!profile) {
          throw new NotFoundException({
            code: 'user_not_found',
            message: 'Pengguna tidak ditemukan',
          });
        }
        if (profile.access_type !== 'employee') {
          throw new ConflictException({
            code: 'owner_protected',
            message: 'Password akun pemilik tidak dapat diubah dari sini',
          });
        }
        await this.assertWithinReach(targetId, user, transaction);
        await this.sequelize.query(
          'update auth.users set encrypted_password = :passwordHash, updated_at = now() where id = :targetId',
          {
            type: QueryTypes.UPDATE,
            transaction,
            replacements: { targetId, passwordHash },
          },
        );
        await this.revokeSessionsIn(targetId, transaction);
      },
    );
    // Second sweep for a refresh that saved a token while the transaction ran.
    await this.tokens.revokeAll(targetId);
  }

  /** `set_user_disabled`: not yourself, not an owner. Disabling signs the account out everywhere. */
  async setDisabled(
    targetId: string,
    disabled: boolean,
    user: AuthUser,
  ): Promise<UserAccountResponse> {
    const account = await writeAsUser(
      this.sequelize,
      user.id,
      USER_ERRORS,
      async (transaction) => {
        await this.assertWithinReach(targetId, user, transaction);
        await this.sequelize.query(
          `select public.set_user_disabled(
             target_user_id => cast(:targetId as uuid), disabled => :disabled)`,
          {
            type: QueryTypes.SELECT,
            transaction,
            replacements: { targetId, disabled },
          },
        );
        if (disabled) await this.revokeSessionsIn(targetId, transaction);
        return this.findOneIn(targetId, transaction);
      },
    );
    // Second sweep for a refresh that saved a token while the transaction ran.
    if (disabled) await this.tokens.revokeAll(targetId);
    return account;
  }

  /**
   * `set_user_loadout`: not yourself, not an owner, never the Owner loadout. Also sets up an
   * account that has no profile yet. The new rights apply from the account's next request.
   */
  async setLoadout(
    targetId: string,
    loadoutId: string,
    user: AuthUser,
  ): Promise<UserAccountResponse> {
    return writeAsUser(
      this.sequelize,
      user.id,
      USER_ERRORS,
      async (transaction) => {
        if (!sameId(targetId, user.id)) {
          await this.assertWithinReach(targetId, user, transaction);
          const target = await lockLoadoutKeys(
            this.sequelize,
            loadoutId,
            transaction,
            'share',
          );
          // Unknown and Owner loadouts are refused by the function below with its own message.
          if (target && !target.isOwnerLoadout) assertCanGrant(user, target.keys);
        }
        await this.sequelize.query(
          `select public.set_user_loadout(
           target_user_id => cast(:targetId as uuid),
           target_loadout_id => cast(:loadoutId as uuid))`,
          {
            type: QueryTypes.SELECT,
            transaction,
            replacements: { targetId, loadoutId },
          },
        );
        return this.findOneIn(targetId, transaction);
      },
    );
  }

  /**
   * 403 when an employee acts on an account that holds an admin right or any right they lack:
   * resetting its password would let them sign in as it. Locks the profile for the rest of the
   * transaction. Your own account, owner accounts and missing ones are left to the existing checks.
   */
  private async assertWithinReach(
    targetId: string,
    user: AuthUser,
    transaction: Transaction,
  ): Promise<void> {
    if (isOwner(user) || sameId(targetId, user.id)) return;
    // Profile first, then its loadout (the same order everywhere, so no deadlock).
    const [target] = await this.sequelize.query<{
      access_type: string;
      loadout_id: string | null;
    }>(
      'select access_type, loadout_id from public.user_profiles where user_id = :targetId for update',
      { type: QueryTypes.SELECT, transaction, replacements: { targetId } },
    );
    if (!target || target.access_type !== 'employee' || !target.loadout_id) {
      return;
    }
    const loadout = await lockLoadoutKeys(
      this.sequelize,
      target.loadout_id,
      transaction,
      'share',
    );
    if (loadout && keysBeyondReach(user, loadout.keys).length > 0) {
      throw new ForbiddenException({
        code: 'account_outranks_you',
        message:
          'Akun ini memiliki izin yang tidak Anda miliki; hanya pemilik yang dapat mengubahnya',
      });
    }
  }

  /**
   * Revokes every refresh-token family of the account inside `transaction`, so the change and the
   * sign-out commit together. Same statement as `SequelizeRefreshTokenStore.revokeUserRefreshTokens`.
   */
  private async revokeSessionsIn(
    targetId: string,
    transaction: Transaction,
  ): Promise<void> {
    await this.sequelize.query(
      `insert into auth.revoked_refresh_token_families (family_id, expires_at)
       select family_id, max(family_expires_at)
         from auth.refresh_tokens where user_id = :targetId
        group by family_id
       on conflict (family_id) do nothing`,
      { type: QueryTypes.INSERT, transaction, replacements: { targetId } },
    );
  }

  /** One account as the list shows it, inside the caller's transaction. */
  private async findOneIn(
    targetId: string,
    transaction: Transaction,
  ): Promise<UserAccountResponse> {
    const [row] = await this.sequelize.query<UserAccountRow>(
      'select * from public.list_user_accounts() where user_id = :targetId',
      { type: QueryTypes.SELECT, transaction, replacements: { targetId } },
    );
    if (!row) {
      throw new NotFoundException({
        code: 'user_not_found',
        message: 'Pengguna tidak ditemukan',
      });
    }
    return toUserAccount(row);
  }
}
