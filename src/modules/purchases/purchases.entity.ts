/**
 * A purchase (`public.purchases`) with its lines (`public.purchase_items`). Plain types and raw SQL
 * (see doc 10). Line prices are what the shop paid; product names are snapshots.
 */

type Numeric = string | number;

export type PurchaseItemJson = {
  id: string;
  productId: string | null;
  productName: string;
  quantity: number;
  price: number;
  subtotal: number;
};

export type PurchaseRow = {
  id: string;
  transaction_at: Date;
  total_amount: Numeric;
  note: string | null;
  created_at: Date;
  items: PurchaseItemJson[];
};

/** Needs `from public.purchases p`. */
export const PURCHASE_COLUMNS = `
  p.id, p.transaction_at, p.total_amount, p.note, p.created_at,
  coalesce((select json_agg(json_build_object(
                    'id', pi.id,
                    'productId', pi.product_id,
                    'productName', pi.product_name,
                    'quantity', pi.quantity,
                    'price', pi.price,
                    'subtotal', pi.subtotal)
                  order by pi.product_name, pi.id)
              from public.purchase_items pi where pi.purchase_id = p.id), '[]') as items`;

export function toPurchase(row: PurchaseRow) {
  return {
    id: row.id,
    transactionAt: row.transaction_at,
    totalAmount: Number(row.total_amount),
    note: row.note,
    createdAt: row.created_at,
    itemCount: row.items.reduce((sum, item) => sum + item.quantity, 0),
    items: row.items.map((item) => ({
      ...item,
      price: Number(item.price),
      subtotal: Number(item.subtotal),
    })),
  };
}
