import { applyDecorators } from '@nestjs/common';
import { Can, Policy } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponse } from '../../common/common.contract.js';
import type { AuthUser } from './auth.contract.js';
import type { PermissionKey } from './permission.constant.js';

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
