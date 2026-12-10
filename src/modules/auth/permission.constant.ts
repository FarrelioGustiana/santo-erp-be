/**
 * The permission keys of `public.permission_catalog` (docs/03-auth-and-permissions.md).
 * A loadout grants a set of them; owners and superadmins have all of them.
 */
export const PERMISSION = {
  PRODUCTS_VIEW: 'products.view',
  PRODUCTS_VIEW_COST: 'products.view_cost',
  PRODUCTS_MANAGE: 'products.manage',
  PRODUCTS_MANAGE_SELL_PRICE: 'products.manage_sell_price',
  PRODUCTS_MANAGE_COST: 'products.manage_cost',
  STOCK_ADJUST: 'stock.adjust',
  STOCK_VIEW_HISTORY: 'stock.view_history',
  SALES_CREATE: 'sales.create',
  SALES_VIEW_HISTORY: 'sales.view_history',
  SALES_SETTLE_DEBT: 'sales.settle_debt',
  SALES_VIEW_REVENUE: 'sales.view_revenue',
  PURCHASES_CREATE: 'purchases.create',
  PURCHASES_VIEW_HISTORY: 'purchases.view_history',
  USERS_MANAGE: 'users.manage',
  LOADOUTS_MANAGE: 'loadouts.manage',
  ACTIVITY_VIEW: 'activity.view',
  CUSTOMERS_VIEW: 'customers.view',
  CUSTOMERS_MANAGE: 'customers.manage',
  DEVICE_MOBILE: 'device.mobile',
} as const;

export type PermissionKey = (typeof PERMISSION)[keyof typeof PERMISSION];

export const ACCESS_TYPES = ['superadmin', 'owner', 'employee'] as const;

export type AccessType = (typeof ACCESS_TYPES)[number];
