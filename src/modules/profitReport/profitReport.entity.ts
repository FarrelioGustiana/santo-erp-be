/**
 * One row of `public.get_owner_profit_report(p_from, p_to)`: sales of one product (or of a
 * deleted product, `product_id` null) between two days, with cost and profit when every line had
 * a recorded cost price.
 */

type Numeric = string | number;
const numberOrNull = (value: Numeric | null): number | null =>
  value === null ? null : Number(value);

export const PROFIT_REPORT_STATUSES = [
  'all',
  'available',
  'missing',
  'deleted',
] as const;
export type ProfitReportStatus = (typeof PROFIT_REPORT_STATUSES)[number];

export const PROFIT_REPORT_SORTS = [
  'profit-desc',
  'revenue-desc',
  'margin-desc',
  'name',
] as const;
export type ProfitReportSort = (typeof PROFIT_REPORT_SORTS)[number];

export type ProfitReportRow = {
  product_id: string | null;
  product_name: string;
  quantity_sold: Numeric;
  revenue: Numeric;
  cost_amount: Numeric | null;
  gross_profit: Numeric | null;
  margin_percent: Numeric | null;
  cost_available: boolean;
};

export function toProfitReportItem(row: ProfitReportRow) {
  return {
    productId: row.product_id,
    productName: row.product_name,
    quantitySold: Number(row.quantity_sold),
    revenue: Number(row.revenue),
    costAmount: numberOrNull(row.cost_amount),
    grossProfit: numberOrNull(row.gross_profit),
    marginPercent: numberOrNull(row.margin_percent),
    costAvailable: row.cost_available,
  };
}
