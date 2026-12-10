import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes, type Transaction } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import { type SqlErrorRule, writeAsUser } from '../../common/sqlFunction.js';
import type { AuthUser } from '../auth/auth.contract.js';
import {
  assertCanGrant,
  isAdminKey,
  isOwner,
} from '../auth/permission.policy.js';
import type {
  LoadoutCreateRequest,
  LoadoutResponse,
  PermissionResponse,
} from './loadouts.contract.js';
import {
  LOADOUT_COLUMNS,
  type LoadoutRow,
  type PermissionCatalogRow,
  toLoadout,
} from './loadouts.entity.js';

const conflict = (code: string) => (message: string) =>
  new ConflictException({ code, message });
const unprocessable = (message: string) =>
  new UnprocessableEntityException({ code: 'validation_error', message });

/** The loadout functions' messages → HTTP; the Indonesian text is kept. Unmatched → logged 500. */
const LOADOUT_ERRORS: SqlErrorRule[] = [
  {
    messageStartsWith: 'Pengguna tidak memiliki akses',
    toException: (message) =>
      new ForbiddenException({ code: 'forbidden', message }),
  },
  {
    messageStartsWith: 'Loadout tidak ditemukan',
    toException: (message) =>
      new NotFoundException({ code: 'loadout_not_found', message }),
  },
  // "Loadout Owner tidak dapat diubah" / "Loadout bawaan tidak dapat dihapus"
  {
    messageStartsWith: 'Loadout Owner',
    toException: conflict('loadout_system'),
  },
  {
    messageStartsWith: 'Loadout bawaan',
    toException: conflict('loadout_system'),
  },
  // "… masih dipakai oleh pengguna …" and the foreign-key variant.
  {
    messageStartsWith: 'Loadout ini masih dipakai',
    toException: conflict('loadout_in_use'),
  },
  {
    sqlState: 'P0001',
    messageStartsWith: 'Nama loadout harus',
    toException: unprocessable,
  },
  {
    sqlState: 'P0001',
    messageStartsWith: 'Daftar izin tidak valid',
    toException: unprocessable,
  },
  {
    sqlState: '23505',
    messageIncludes: 'loadouts_name_normalized_idx',
    toException: () =>
      new ConflictException({
        code: 'loadout_name_taken',
        message: 'Nama loadout sudah dipakai',
      }),
  },
];

/** Ids from a path may arrive upper-cased; the database returns them lower-cased. */
export const sameId = (a: string, b: string | null): boolean =>
  b !== null && a.toLowerCase() === b.toLowerCase();

/**
 * Locks a loadout (`update` to change it, `share` to grant or compare against it), then reads its
 * keys in a second statement: in Read Committed that statement sees whatever committed while the lock
 * was awaited, which a subquery in the locking statement would not. Null for an unknown loadout.
 */
export async function lockLoadoutKeys(
  sequelize: Sequelize,
  loadoutId: string,
  transaction: Transaction,
  mode: 'update' | 'share',
): Promise<{ isOwnerLoadout: boolean; keys: string[] } | null> {
  const [row] = await sequelize.query<{ is_owner_loadout: boolean }>(
    `select (is_system and name = 'Owner') as is_owner_loadout
       from public.loadouts where id = :loadoutId for ${mode === 'update' ? 'update' : 'share'}`,
    { type: QueryTypes.SELECT, transaction, replacements: { loadoutId } },
  );
  if (!row) return null;
  const keys = await sequelize.query<{ key: string }>(
    'select permission_key as key from public.loadout_permissions where loadout_id = :loadoutId',
    { type: QueryTypes.SELECT, transaction, replacements: { loadoutId } },
  );
  return {
    isOwnerLoadout: row.is_owner_loadout,
    keys: keys.map((k) => k.key),
  };
}

/**
 * Loadouts (step 7, round 6), all behind `loadouts.manage` as the old row policies were. Writes go
 * through `create_loadout`, `replace_loadout_permissions` and `delete_loadout` as the user
 * (strategy A). Accounts on a changed loadout get the new rights on their next request.
 */
@Injectable()
export class LoadoutsService {
  constructor(@InjectConnection() private readonly sequelize: Sequelize) {}

  /** System loadouts first, then by name. */
  async findAll(): Promise<LoadoutResponse[]> {
    const rows = await this.sequelize.query<LoadoutRow>(
      `select ${LOADOUT_COLUMNS} from public.loadouts l
        order by l.is_system desc, lower(l.name), l.id`,
      { type: QueryTypes.SELECT },
    );
    return rows.map(toLoadout);
  }

  async permissions(): Promise<PermissionResponse[]> {
    const rows = await this.sequelize.query<PermissionCatalogRow>(
      'select key, category, label, sort_order from public.permission_catalog order by sort_order, key',
      { type: QueryTypes.SELECT },
    );
    return rows.map((row) => ({
      key: row.key,
      category: row.category,
      label: row.label,
      sortOrder: row.sort_order,
    }));
  }

  async findOne(
    loadoutId: string,
    transaction?: Transaction,
  ): Promise<LoadoutResponse> {
    const [row] = await this.sequelize.query<LoadoutRow>(
      `select ${LOADOUT_COLUMNS} from public.loadouts l where l.id = :loadoutId`,
      { type: QueryTypes.SELECT, replacements: { loadoutId }, transaction },
    );
    if (!row) {
      throw new NotFoundException({
        code: 'loadout_not_found',
        message: 'Loadout tidak ditemukan',
      });
    }
    return toLoadout(row);
  }

  /** An employee may only put in rights they hold themselves, and never the admin rights. */
  async create(
    params: LoadoutCreateRequest,
    user: AuthUser,
  ): Promise<LoadoutResponse> {
    assertCanGrant(user, params.permissionKeys);
    return writeAsUser(
      this.sequelize,
      user.id,
      LOADOUT_ERRORS,
      async (transaction) => {
        const [created] = await this.sequelize.query<{ id: string }>(
          `select public.create_loadout(
           loadout_name => :name,
           loadout_description => :description,
           permission_keys => cast(:keys as jsonb)) as id`,
          {
            type: QueryTypes.SELECT,
            transaction,
            replacements: {
              name: params.name,
              description: params.description ?? null,
              keys: JSON.stringify(params.permissionKeys),
            },
          },
        );
        return this.findOne(created.id, transaction);
      },
    );
  }

  /**
   * The full new set of keys. The Owner loadout cannot be changed. An employee may not change their
   * own loadout, and may only add or remove rights they hold themselves, never the admin rights.
   */
  async replacePermissions(
    loadoutId: string,
    permissionKeys: string[],
    user: AuthUser,
  ): Promise<LoadoutResponse> {
    if (!isOwner(user) && sameId(loadoutId, user.loadoutId)) {
      throw new ConflictException({
        code: 'cannot_change_self',
        message: 'Loadout yang Anda pakai sendiri tidak dapat diubah',
      });
    }
    return writeAsUser(
      this.sequelize,
      user.id,
      LOADOUT_ERRORS,
      async (transaction) => {
        const target = await lockLoadoutKeys(
          this.sequelize,
          loadoutId,
          transaction,
          'update',
        );
        // Unknown and Owner loadouts: the function below refuses them with its own message.
        if (target && !target.isOwnerLoadout) {
          // The changed keys, plus any admin key it holds: a loadout of admins is the owner's.
          const changed = [
            ...permissionKeys.filter((key) => !target.keys.includes(key)),
            ...target.keys.filter((key) => !permissionKeys.includes(key)),
            ...target.keys.filter(isAdminKey),
          ];
          assertCanGrant(user, changed);
        }
        await this.sequelize.query(
          `select public.replace_loadout_permissions(
           target_loadout_id => cast(:loadoutId as uuid),
           permission_keys => cast(:keys as jsonb))`,
          {
            type: QueryTypes.SELECT,
            transaction,
            replacements: { loadoutId, keys: JSON.stringify(permissionKeys) },
          },
        );
        return this.findOne(loadoutId, transaction);
      },
    );
  }

  /** Only a loadout that is not built in and that no account uses. */
  async delete(loadoutId: string, user: AuthUser): Promise<void> {
    await writeAsUser(this.sequelize, user.id, LOADOUT_ERRORS, (transaction) =>
      this.sequelize.query(
        'select public.delete_loadout(target_loadout_id => cast(:loadoutId as uuid))',
        { type: QueryTypes.SELECT, transaction, replacements: { loadoutId } },
      ),
    );
  }
}
