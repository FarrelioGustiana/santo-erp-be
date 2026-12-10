import { applyDecorators, ForbiddenException } from '@nestjs/common';
import { Can, Policy } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponse } from '../../common/common.contract.js';
import type { AuthUser } from './auth.contract.js';
import { PERMISSION, type PermissionKey } from './permission.constant.js';

const isOwnerType = (user: AuthUser): boolean =>
  user.accessType === 'owner' || user.accessType === 'superadmin';

/**
 * Same rule as the SQL `has_permission(key)`: no user or a disabled one → no; owner or
 * superadmin → yes, whatever the loadout; otherwise the key must be in the user's loadout.
 */
export function hasPermission(
  user: AuthUser | null,
  key: PermissionKey,
): boolean {
  if (!user || user.isDisabled) return false;
  if (isOwnerType(user)) return true;
  return user.loadoutPermissions.includes(key);
}

/** Owner-only features (profit report, sale revision, printer admin) check the account type. */
export function isOwner(user: AuthUser | null): boolean {
  return !!user && !user.isDisabled && isOwnerType(user);
}

/** Whoever holds these can manage accounts or loadouts, so only an owner hands them out or takes them away. */
export const ADMIN_PERMISSIONS: readonly PermissionKey[] = [
  PERMISSION.USERS_MANAGE,
  PERMISSION.LOADOUTS_MANAGE,
];

export const isAdminKey = (key: string): boolean =>
  ADMIN_PERMISSIONS.includes(key as PermissionKey);

/**
 * The keys among `keys` that `user` may not grant, take away, or act on someone holding: for an
 * employee, the admin keys and anything their own loadout lacks; for an owner, none. Stops an
 * account or loadout admin from raising anyone (themselves included) above their own rights.
 */
export function keysBeyondReach(
  user: AuthUser,
  keys: readonly string[],
): string[] {
  if (isOwner(user)) return [];
  return keys.filter(
    (key) =>
      isAdminKey(key) ||
      !user.loadoutPermissions.includes(key as PermissionKey),
  );
}

/**
 * 403 unless `user` may grant or take away every key in `keys` (a loadout's changed keys, or the
 * keys of the loadout an account is moved to).
 */
export function assertCanGrant(user: AuthUser, keys: readonly string[]): void {
  const beyond = keysBeyondReach(user, keys);
  if (beyond.length === 0) return;
  throw beyond.some(isAdminKey)
    ? new ForbiddenException({
        code: 'admin_rights_owner_only',
        message:
          'Hanya pemilik yang dapat memberikan izin kelola pengguna atau loadout',
      })
    : new ForbiddenException({
        code: 'rights_beyond_yours',
        message: 'Tidak dapat memberikan izin yang tidak Anda miliki',
      });
}

@Policy()
export class PermissionPolicy {
  has(user: AuthUser | null, key: PermissionKey): boolean {
    return hasPermission(user, key);
  }

  hasAny(user: AuthUser | null, keys: readonly PermissionKey[]): boolean {
    return keys.some((key) => hasPermission(user, key));
  }

  owner(user: AuthUser | null): boolean {
    return isOwner(user);
  }
}

const documentDenials = () =>
  [
    ApiBearerAuth(),
    ApiUnauthorizedResponse({
      type: ErrorResponse,
      description: 'Not signed in.',
    }),
    ApiForbiddenResponse({
      type: ErrorResponse,
      description: 'Signed in without the right.',
    }),
  ] as const;

/** Signed in, and the loadout grants `key` (owners always pass). 401 / 403 otherwise. */
export function RequirePermission(key: PermissionKey) {
  return applyDecorators(
    Can(PermissionPolicy, 'has', () => [key] as const),
    ...documentDenials(),
  );
}

/** Signed in, and the loadout grants at least one of `keys` (owners always pass). */
export function RequireAnyPermission(
  ...keys: [PermissionKey, ...PermissionKey[]]
) {
  return applyDecorators(
    Can(PermissionPolicy, 'hasAny', () => [keys] as const),
    ...documentDenials(),
  );
}

/** Signed in as an owner or superadmin. */
export function RequireOwner() {
  return applyDecorators(Can(PermissionPolicy, 'owner'), ...documentDenials());
}

/** Any signed-in user; the handler decides what they may see. */
export function RequireSignIn() {
  return applyDecorators(
    Can.Anyone(),
    ApiBearerAuth(),
    ApiUnauthorizedResponse({
      type: ErrorResponse,
      description: 'Not signed in.',
    }),
  );
}
