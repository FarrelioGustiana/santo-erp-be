/**
 * Row shapes of `public.sales`, `public.sale_items` and the receipts linked to a sale, plus their
 * mappers. Plain types and raw SQL, not sequelize-typescript models (ES2023 class fields would
 * shadow Sequelize's getters; see doc 10). `sale_items.cost_price` is never read here: only the
 * owner-only profit detail uses it, through its SQL function.
 */

export const SALE_PAYMENT_STATUSES = ['paid', 'unpaid'] as const;
export type SalePaymentStatus = (typeof SALE_PAYMENT_STATUSES)[number];

/** `wholesale` still exists on old rows; new sale lines refuse it (trigger). */
export const SALE_PRICE_TYPES = ['retail', 'workshop', 'wholesale'] as const;
export type SalePriceType = (typeof SALE_PRICE_TYPES)[number];

/** Postgres numerics arrive as strings. */
type Numeric = string | number;
const toNumber = (value: Numeric): number => Number(value);
const toNumberOrNull = (value: Numeric | null): number | null =>
  value === null ? null : Number(value);

export type SaleReceiptRef = { id: string; receiptNumber: string };

export type SaleListRow = {
  id: string;
  transaction_at: Date;
  total_amount: Numeric;
  payment_method_name: string | null;
  payment_status: SalePaymentStatus;
  customer_id: string | null;
  customer_name_snapshot: string | null;
  item_count: number;
  product_names: string[];
  receipts: SaleReceiptRef[];
};

/** One row per sale for lists: items reduced to a count and their names, receipts to number refs. */
export const SALE_LIST_COLUMNS = `
  s.id, s.transaction_at, s.total_amount, s.payment_method_name, s.payment_status,
  s.customer_id, s.customer_name_snapshot,
  coalesce((select sum(i.quantity) from public.sale_items i where i.sale_id = s.id), 0)::int
    as item_count,
  coalesce((select array_agg(i.product_name order by i.created_at, i.id)
              from public.sale_items i where i.sale_id = s.id), '{}') as product_names,
  coalesce((select json_agg(json_build_object('id', r.id, 'receiptNumber', r.receipt_number)
                            order by r.created_at desc, r.id)
              from public.receipts r where r.sale_id = s.id), '[]') as receipts`;

export function toSaleListItem(row: SaleListRow) {
  return {
    id: row.id,
    transactionAt: row.transaction_at,
    totalAmount: toNumber(row.total_amount),
    paymentMethodName: row.payment_method_name,
    paymentStatus: row.payment_status,
    customerId: row.customer_id,
    customerName: row.customer_name_snapshot,
    itemCount: row.item_count,
    productNames: row.product_names,
    receipts: row.receipts,
  };
}

export type SaleRow = {
  id: string;
  transaction_at: Date;
  total_amount: Numeric;
  note: string | null;
  payment_method_id: string | null;
  payment_method_name: string | null;
  payment_status: SalePaymentStatus;
  cash_received: Numeric | null;
  change_amount: Numeric | null;
  customer_id: string | null;
  customer_name_snapshot: string | null;
  customer_type_snapshot: string | null;
  settled_at: Date | null;
  created_at: Date;
};

export const SALE_COLUMNS = `
  s.id, s.transaction_at, s.total_amount, s.note, s.payment_method_id, s.payment_method_name,
  s.payment_status, s.cash_received, s.change_amount, s.customer_id, s.customer_name_snapshot,
  s.customer_type_snapshot, s.settled_at, s.created_at`;

export type SaleItemRow = {
  id: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  price: Numeric;
  subtotal: Numeric;
  price_type: SalePriceType;
  standard_price: Numeric | null;
};

export const SALE_ITEM_COLUMNS = `
  i.id, i.product_id, i.product_name, i.quantity, i.price, i.subtotal, i.price_type,
  i.standard_price`;

export type SaleReceiptRow = {
  id: string;
  receipt_number: string;
  status: string;
  total_amount: Numeric;
  created_at: Date;
};

export const SALE_RECEIPT_COLUMNS = `r.id, r.receipt_number, r.status, r.total_amount, r.created_at`;

export function toSaleDetail(
  sale: SaleRow,
  items: SaleItemRow[],
  receipts: SaleReceiptRow[],
) {
  return {
    id: sale.id,
    transactionAt: sale.transaction_at,
    totalAmount: toNumber(sale.total_amount),
    note: sale.note,
    paymentMethodId: sale.payment_method_id,
    paymentMethodName: sale.payment_method_name,
    paymentStatus: sale.payment_status,
    cashReceived: toNumberOrNull(sale.cash_received),
    changeAmount: toNumberOrNull(sale.change_amount),
    customerId: sale.customer_id,
    customerName: sale.customer_name_snapshot,
    customerType: sale.customer_type_snapshot,
    settledAt: sale.settled_at,
    createdAt: sale.created_at,
    items: items.map((item) => ({
      id: item.id,
      productId: item.product_id,
      productName: item.product_name,
      quantity: item.quantity,
      price: toNumber(item.price),
      subtotal: toNumber(item.subtotal),
      priceType: item.price_type,
      standardPrice: toNumberOrNull(item.standard_price),
    })),
    receipts: receipts.map((receipt) => ({
      id: receipt.id,
      receiptNumber: receipt.receipt_number,
      status: receipt.status,
      totalAmount: toNumber(receipt.total_amount),
      createdAt: receipt.created_at,
    })),
  };
}

export type SaleExportRow = {
  transaction_at: Date;
  customer_name_snapshot: string | null;
  payment_method_name: string | null;
  payment_status: SalePaymentStatus;
  item_count: number;
  total_amount: Numeric;
};
