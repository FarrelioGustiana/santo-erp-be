/**
 * One row of `public.list_user_accounts()`: every sign-in account, with its profile when it has
 * one (`access_type` null = never set up). Password hashes never leave the users service.
 */

export type UserAccessType = 'superadmin' | 'owner' | 'employee';

export type UserAccountRow = {
  user_id: string;
  email: string | null;
  access_type: UserAccessType | null;
  loadout_id: string | null;
  loadout_name: string;
  is_disabled: boolean;
  created_at: Date;
};

export function toUserAccount(row: UserAccountRow) {
  return {
    id: row.user_id,
    email: row.email,
    accessType: row.access_type,
    loadoutId: row.loadout_id,
    loadoutName: row.loadout_name,
    isDisabled: row.is_disabled,
    createdAt: row.created_at,
  };
}
