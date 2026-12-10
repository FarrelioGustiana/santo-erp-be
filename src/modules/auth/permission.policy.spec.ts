import type { AuthUser } from './auth.contract.js';
import { PERMISSION } from './permission.constant.js';
import {
  hasPermission,
  isOwner,
  PermissionPolicy,
} from './permission.policy.js';

const employee: AuthUser = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'staff@example.test',
  accessType: 'employee',
  loadoutId: '00000000-0000-4000-8000-0000000000aa',
  loadoutName: 'Karyawan',
  isDisabled: false,
  loadoutPermissions: [PERMISSION.PRODUCTS_VIEW, PERMISSION.SALES_CREATE],
};

describe('hasPermission (same rule as SQL has_permission)', () => {
  it('denies a guest', () => {
    expect(hasPermission(null, PERMISSION.PRODUCTS_VIEW)).toBe(false);
  });

  it('allows an employee only the keys of their loadout', () => {
    expect(hasPermission(employee, PERMISSION.SALES_CREATE)).toBe(true);
    expect(hasPermission(employee, PERMISSION.USERS_MANAGE)).toBe(false);
  });

  it('allows owners and superadmins everything, whatever the loadout', () => {
    for (const accessType of ['owner', 'superadmin'] as const) {
      const user = { ...employee, accessType, loadoutPermissions: [] };
      expect(hasPermission(user, PERMISSION.USERS_MANAGE)).toBe(true);
    }
  });

  it('denies a disabled account, owners included', () => {
    expect(
      hasPermission({ ...employee, isDisabled: true }, PERMISSION.SALES_CREATE),
    ).toBe(false);
    expect(
      hasPermission(
        { ...employee, accessType: 'owner', isDisabled: true },
        PERMISSION.SALES_CREATE,
      ),
    ).toBe(false);
  });
});

describe('isOwner', () => {
  it('is true for owner and superadmin only', () => {
    expect(isOwner({ ...employee, accessType: 'owner' })).toBe(true);
    expect(isOwner({ ...employee, accessType: 'superadmin' })).toBe(true);
    expect(isOwner(employee)).toBe(false);
    expect(isOwner(null)).toBe(false);
  });
});

describe('PermissionPolicy', () => {
  it('delegates its abilities to the rules above', () => {
    const policy = new PermissionPolicy();
    expect(policy.has(employee, PERMISSION.PRODUCTS_VIEW)).toBe(true);
    expect(policy.has(employee, PERMISSION.PRODUCTS_MANAGE)).toBe(false);
    expect(policy.owner(employee)).toBe(false);
    expect(
      policy.hasAny(employee, [
        PERMISSION.SALES_VIEW_HISTORY,
        PERMISSION.SALES_CREATE,
      ]),
    ).toBe(true);
    expect(
      policy.hasAny(employee, [
        PERMISSION.SALES_VIEW_HISTORY,
        PERMISSION.USERS_MANAGE,
      ]),
    ).toBe(false);
    expect(policy.hasAny(employee, [])).toBe(false);
  });
});
