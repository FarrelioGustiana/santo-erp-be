/** `public.customers`, read and written with parameterised SQL (see doc 10, "List endpoints"). */
export const CUSTOMER_TYPES = ['umum', 'bengkel', 'grosir'] as const;

export type CustomerType = (typeof CUSTOMER_TYPES)[number];

export type CustomerRow = {
  id: string;
  name: string;
  customer_type: CustomerType;
  phone: string | null;
  address: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
};

export type CustomerProperties = {
  id: string;
  name: string;
  customerType: CustomerType;
  phone: string | null;
  address: string | null;
  notes: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

const FIELDS = [
  'id',
  'name',
  'customer_type',
  'phone',
  'address',
  'notes',
  'is_active',
  'created_at',
  'updated_at',
];

/** For `select … from public.customers c`. */
export const CUSTOMER_COLUMNS = FIELDS.map((field) => `c.${field}`).join(', ');

/** For `insert/update … returning`. */
export const CUSTOMER_RETURNING = FIELDS.join(', ');

export function toCustomer(row: CustomerRow): CustomerProperties {
  return {
    id: row.id,
    name: row.name,
    customerType: row.customer_type,
    phone: row.phone,
    address: row.address,
    notes: row.notes,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
