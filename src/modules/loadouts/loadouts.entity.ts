/**
 * A loadout (`public.loadouts`, a named set of permission keys) with its keys and how many
 * accounts use it; and the permission catalog. Plain types and raw SQL (see doc 10).
 */

export type LoadoutRow = {
  id: string;
  name: string;
  description: string | null;
  is_system: boolean;
  created_at: Date;
  user_count: number;
  permission_keys: string[];
};

/** Needs `from public.loadouts l`. Keys in catalog order. */
export const LOADOUT_COLUMNS = `
  l.id, l.name, l.description, l.is_system, l.created_at,
  (select count(*)::int from public.user_profiles p where p.loadout_id = l.id) as user_count,
  coalesce((select array_agg(lp.permission_key order by pc.sort_order, pc.key)
              from public.loadout_permissions lp
              join public.permission_catalog pc on pc.key = lp.permission_key
             where lp.loadout_id = l.id), '{}') as permission_keys`;

export function toLoadout(row: LoadoutRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    isSystem: row.is_system,
    createdAt: row.created_at,
    userCount: row.user_count,
    permissionKeys: row.permission_keys,
  };
}

export type PermissionCatalogRow = {
  key: string;
  category: string;
  label: string;
  sort_order: number;
};
