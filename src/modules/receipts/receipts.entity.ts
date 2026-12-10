/**
 * A receipt (`public.receipts`) with its lines (`public.receipt_items`) and the sale details printed
 * on it. Plain types and raw SQL (see doc 10). A receipt may show a different unit price than the
 * sale (`receipt_unit_price`); `actual_unit_price` is what the sale really charged.
 */

export const RECEIPT_STATUSES = ['active', 'void'] as const;
export type ReceiptStatus = (typeof RECEIPT_STATUSES)[number];

type Numeric = string | number;
const numberOrNull = (value: Numeric | null): number | null =>
  value === null ? null : Number(value);

export type ReceiptItemJson = {
  id: string;
  productId: string | null;
  productName: string;
  quantity: number;
  actualUnitPrice: number;
  receiptUnitPrice: number;
  subtotal: number;
};

export type ReceiptRow = {
  id: string;
  receipt_number: string;
  sale_id: string;
  total_amount: Numeric;
  status: ReceiptStatus;
  created_at: Date;
  transaction_at: Date;
  payment_method_name: string | null;
  cash_received: Numeric | null;
  change_amount: Numeric | null;
  customer_name_snapshot: string | null;
  items: ReceiptItemJson[];
};

/** Needs `from public.receipts r join public.sales s on s.id = r.sale_id`. */
export const RECEIPT_COLUMNS = `
  r.id, r.receipt_number, r.sale_id, r.total_amount, r.status, r.created_at,
  s.transaction_at, s.payment_method_name, s.cash_received, s.change_amount,
  s.customer_name_snapshot,
  coalesce((select json_agg(json_build_object(
                    'id', ri.id,
                    'productId', ri.product_id,
                    'productName', ri.product_name,
                    'quantity', ri.quantity,
                    'actualUnitPrice', ri.actual_unit_price,
                    'receiptUnitPrice', ri.receipt_unit_price,
                    'subtotal', ri.subtotal)
                  order by ri.product_name, ri.id)
              from public.receipt_items ri where ri.receipt_id = r.id), '[]') as items`;

export function toReceipt(row: ReceiptRow) {
  return {
    id: row.id,
    receiptNumber: row.receipt_number,
    saleId: row.sale_id,
    totalAmount: Number(row.total_amount),
    status: row.status,
    createdAt: row.created_at,
    transactionAt: row.transaction_at,
    paymentMethodName: row.payment_method_name,
    cashReceived: numberOrNull(row.cash_received),
    changeAmount: numberOrNull(row.change_amount),
    customerName: row.customer_name_snapshot,
    items: row.items.map((item) => ({
      ...item,
      actualUnitPrice: Number(item.actualUnitPrice),
      receiptUnitPrice: Number(item.receiptUnitPrice),
      subtotal: Number(item.subtotal),
    })),
  };
}
