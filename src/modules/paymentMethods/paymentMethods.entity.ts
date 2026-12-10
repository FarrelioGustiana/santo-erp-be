/** `public.payment_methods`. Cash and QRIS are system methods (`is_system`). */
export type PaymentMethodRow = {
  id: string;
  name: string;
  is_active: boolean;
  is_system: boolean;
  created_at: Date;
  updated_at: Date;
};

export type PaymentMethodProperties = {
  id: string;
  name: string;
  isActive: boolean;
  isSystem: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export const PAYMENT_METHOD_COLUMNS =
  'm.id, m.name, m.is_active, m.is_system, m.created_at, m.updated_at';

export function toPaymentMethod(
  row: PaymentMethodRow,
): PaymentMethodProperties {
  return {
    id: row.id,
    name: row.name,
    isActive: row.is_active,
    isSystem: row.is_system,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
