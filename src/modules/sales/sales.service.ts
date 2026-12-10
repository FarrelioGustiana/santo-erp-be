import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  StreamableFile,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes, type Transaction } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import { DEFAULT_LIMIT } from '../../common/common.contract.js';
import { idNumber, jakartaDateTime, toExcelCsv } from '../../common/csv.js';
import { escapeLike, paginate, searchTokens } from '../../common/pagination.js';
import { type SqlErrorRule, writeAsUser } from '../../common/sqlFunction.js';
import type { AuthUser } from '../auth/auth.contract.js';
import type {
  SaleAnalyticsResponse,
  SaleCreateRequest,
  SaleDateRangeRequest,
  SaleDetailResponse,
  SaleFindAllRequest,
  SaleFindAllResponse,
  SaleItemRequest,
  SaleProfitResponse,
  SaleSettleResponse,
} from './sales.contract.js';
import {
  SALE_COLUMNS,
  SALE_ITEM_COLUMNS,
  SALE_LIST_COLUMNS,
  SALE_RECEIPT_COLUMNS,
  type SaleExportRow,
  type SaleItemRow,
  type SaleListRow,
  type SaleReceiptRow,
  type SaleRow,
  toSaleDetail,
  toSaleListItem,
} from './sales.entity.js';

/** The export covers at most this many days, so one request cannot read the whole history. */
export const MAX_EXPORT_DAYS = 366;

const unprocessable = (code: string) => (message: string) =>
  new UnprocessableEntityException({ code, message });
const conflict = (code: string) => (message: string) =>
  new ConflictException({ code, message });

/** `raise exception` messages that only mean "the request was wrong". */
const VALIDATION_MESSAGES = [
  'Permintaan penjualan tidak valid',
  'Barang penjualan wajib diisi',
  'Jenis harga tidak valid',
  'Jumlah barang harus lebih dari nol',
  'Harga jual tidak valid',
  'Nama pembeli terlalu panjang',
  'Rincian penjualan tidak valid',
  'Barang yang sama hanya boleh muncul satu kali',
  'Harga grosir tidak lagi tersedia',
  'Rentang tanggal tidak valid',
];

/**
 * The sale functions' and triggers' messages → HTTP. The Indonesian text is passed through as
 * `message` (the old screens showed it). Unmatched → logged 500.
 */
const SALE_ERRORS: SqlErrorRule[] = [
  {
    messageStartsWith: 'Pengguna tidak memiliki akses',
    toException: (message) =>
      new ForbiddenException({ code: 'forbidden', message }),
  },
  {
    messageStartsWith: 'Revisi transaksi hanya dapat dilakukan oleh Owner',
    toException: (message) =>
      new ForbiddenException({ code: 'forbidden', message }),
  },
  {
    messageStartsWith: 'Analisa detail penjualan hanya tersedia untuk Owner',
    toException: (message) =>
      new ForbiddenException({ code: 'forbidden', message }),
  },
  {
    messageStartsWith: 'Penjualan tidak ditemukan',
    toException: (message) =>
      new NotFoundException({ code: 'sale_not_found', message }),
  },
  {
    messageStartsWith: 'Pilih metode pembayaran yang aktif',
    toException: unprocessable('payment_method_unavailable'),
  },
  {
    messageStartsWith: 'Pelanggan tidak ditemukan atau sudah nonaktif',
    toException: unprocessable('customer_unavailable'),
  },
  // "Barang tidak ditemukan" (sale) and "… atau sudah diarsipkan" (revision).
  {
    messageStartsWith: 'Barang tidak ditemukan',
    toException: unprocessable('product_unavailable'),
  },
  // "Stok barang tidak cukup" (sale) and "… untuk revisi penjualan" (revision).
  {
    messageStartsWith: 'Stok barang tidak cukup',
    toException: conflict('insufficient_stock'),
  },
  // "… kurang dari total penjualan" (sale) and "… total penjualan baru" (revision).
  {
    messageStartsWith: 'Uang tunai yang diterima kurang',
    toException: unprocessable('cash_insufficient'),
  },
  // Deferred trigger: fires at commit.
  {
    messageStartsWith: 'Penjualan hutang wajib memiliki nama pelanggan',
    toException: unprocessable('debt_customer_required'),
  },
  {
    messageStartsWith: 'Tagihan sudah lunas',
    toException: conflict('sale_already_paid'),
  },
  {
    messageStartsWith: 'Penjualan yang sudah memiliki nota',
    toException: conflict('sale_has_receipt'),
  },
  {
    messageStartsWith: 'Barang lama sudah tidak tersedia',
    toException: conflict('sale_product_removed'),
  },
  ...VALIDATION_MESSAGES.map((prefix): SqlErrorRule => ({
    sqlState: 'P0001',
    messageStartsWith: prefix,
    toException: unprocessable('validation_error'),
  })),
  // numeric(12,2) overflow, e.g. a total above 9,999,999,999.99.
  {
    sqlState: '22003',
    toException: () =>
      new UnprocessableEntityException({
        code: 'validation_error',
        message: 'Total penjualan terlalu besar',
      }),
  },
  // Deadlock / serialization failure: nothing was saved; retrying (same requestKey) is safe.
  ...['40P01', '40001'].map((sqlState): SqlErrorRule => ({
    sqlState,
    toException: () =>
      new ConflictException({
        code: 'retry_conflict',
        message: 'Data sedang diubah pengguna lain. Coba lagi.',
      }),
  })),
];

/** Sale lines as the SQL functions read them (`p_items`). */
function toItemsJson(items: SaleItemRequest[]): string {
  return JSON.stringify(
    items.map((item) => ({
      product_id: item.productId,
      quantity: item.quantity,
      price: item.price,
      price_type: item.priceType ?? 'retail',
    })),
  );
}

/** Both days are `YYYY-MM-DD` (validated); string order is date order. */
function assertRange(from: string, to: string, maxDays?: number): void {
  if (from > to) {
    throw new UnprocessableEntityException({
      code: 'validation_error',
      message: 'Rentang tanggal tidak valid',
    });
  }
  if (maxDays !== undefined) {
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    if (days > maxDays) {
      throw new UnprocessableEntityException({
        code: 'validation_error',
        message: `Rentang tanggal paling lama ${maxDays} hari`,
      });
    }
  }
}

/** `[from, to]` as whole Asia/Jakarta days, like the old screens and the analytics function. */
const IN_RANGE = `s.transaction_at >= (cast(:from as date)::timestamp at time zone 'Asia/Jakarta')
  and s.transaction_at < ((cast(:to as date) + 1)::timestamp at time zone 'Asia/Jakarta')`;

type AnalyticsJson = {
  summary: {
    total_sales: number;
    transaction_count: number;
    item_count: number;
    missing_cost_item_count: number;
    profit_available: boolean | null;
    total_profit: number | null;
    margin_percent: number | null;
  };
  top_products: {
    product_id: string | null;
    product_name: string;
    quantity_sold: number;
    revenue: number;
    cost_available: boolean;
    average_cost: number | null;
    average_selling_price: number | null;
    gross_profit: number | null;
    margin_percent: number | null;
    average_sold_per_day: number;
  }[];
};

type ProfitJson = {
  sale_id: string;
  total_revenue: number;
  item_count: number;
  cost_available: boolean | null;
  total_cost: number | null;
  gross_profit: number | null;
  margin_percent: number | null;
  net_profit_available: boolean;
  net_profit: number | null;
  net_profit_note: string;
  items: {
    id: string;
    product_id: string | null;
    product_name: string;
    quantity: number;
    selling_price: number;
    sales_total: number;
    cost_price: number | null;
    cost_total: number | null;
    gross_profit: number | null;
    margin_percent: number | null;
  }[];
};

/**
 * Sales (step 7, round 3). Writes and the analytics/profit reads go through the existing SQL
 * functions as the signed-in user (strategy A); lists and details are parameterised SQL. Routes
 * check the permission first; the functions check it again.
 */
@Injectable()
export class SalesService {
  constructor(@InjectConnection() private readonly sequelize: Sequelize) {}

  /**
   * `create_sale`: checks stock and locks the products, takes stock out, snapshots names and
   * prices. Retrying with the same `requestKey` returns the first sale.
   */
  async create(
    params: SaleCreateRequest,
    user: AuthUser,
  ): Promise<SaleDetailResponse> {
    const saleId = await writeAsUser(
      this.sequelize,
      user.id,
      SALE_ERRORS,
      async (transaction) => {
        const rows = await this.sequelize.query<{ id: string }>(
          `select public.create_sale(
             p_items => cast(:items as jsonb),
             p_request_key => :requestKey,
             p_payment_method_id => cast(:paymentMethodId as uuid),
             p_cash_received => cast(:cashReceived as numeric),
             p_customer_id => cast(:customerId as uuid),
             p_customer_name => :customerName
           ) as id`,
          {
            type: QueryTypes.SELECT,
            replacements: {
              items: toItemsJson(params.items),
              requestKey: params.requestKey,
              paymentMethodId: params.paymentMethodId,
              cashReceived: params.cashReceived ?? null,
              customerId: params.customerId ?? null,
              customerName: params.customerName ?? null,
            },
            transaction,
          },
        );
        return rows[0].id;
      },
    );
    return this.findOne(saleId);
  }

  /** Newest first. `search`: every word must appear in the customer, a product or a receipt number. */
  async findAll(params: SaleFindAllRequest): Promise<SaleFindAllResponse> {
    assertRange(params.from, params.to);
    const limit = params.limit ?? DEFAULT_LIMIT;
    const offset = params.offset ?? 0;

    const conditions = [IN_RANGE];
    const replacements: Record<string, unknown> = {
      from: params.from,
      to: params.to,
      limit,
      offset,
    };
    if (params.paymentStatus) {
      conditions.push('s.payment_status = :paymentStatus');
      replacements.paymentStatus = params.paymentStatus;
    }
    searchTokens(params.search).forEach((token, index) => {
      const name = `token${index}`;
      conditions.push(`(
        s.customer_name_snapshot ilike :${name}
        or exists (select 1 from public.sale_items i
                    where i.sale_id = s.id and i.product_name ilike :${name})
        or exists (select 1 from public.receipts r
                    where r.sale_id = s.id and r.receipt_number ilike :${name}))`);
      replacements[name] = `%${escapeLike(token)}%`;
    });

    const where = conditions.join(' and ');
    const [countRows, rows] = await Promise.all([
      this.sequelize.query<{ count: number }>(
        `select count(*)::int as count from public.sales s where ${where}`,
        { type: QueryTypes.SELECT, replacements },
      ),
      this.sequelize.query<SaleListRow>(
        `select ${SALE_LIST_COLUMNS}
           from public.sales s
          where ${where}
          order by s.transaction_at desc, s.id desc
          limit :limit offset :offset`,
        { type: QueryTypes.SELECT, replacements },
      ),
    ]);

    return {
      ...paginate(countRows[0]?.count ?? 0, limit, offset),
      results: rows.map(toSaleListItem),
    };
  }

  async findOne(
    saleId: string,
    transaction?: Transaction,
  ): Promise<SaleDetailResponse> {
    const options = {
      type: QueryTypes.SELECT,
      replacements: { saleId },
      transaction,
    } as const;
    const readSale = () =>
      this.sequelize.query<SaleRow>(
        `select ${SALE_COLUMNS} from public.sales s where s.id = :saleId`,
        options,
      );
    const readItems = () =>
      this.sequelize.query<SaleItemRow>(
        `select ${SALE_ITEM_COLUMNS} from public.sale_items i
          where i.sale_id = :saleId order by i.created_at, i.id`,
        options,
      );
    const readReceipts = () =>
      this.sequelize.query<SaleReceiptRow>(
        `select ${SALE_RECEIPT_COLUMNS} from public.receipts r
          where r.sale_id = :saleId order by r.created_at desc, r.id`,
        options,
      );
    // A transaction is one connection, which runs one query at a time.
    const [sales, items, receipts] = transaction
      ? [await readSale(), await readItems(), await readReceipts()]
      : await Promise.all([readSale(), readItems(), readReceipts()]);
    if (!sales[0]) throw saleNotFound();
    return toSaleDetail(sales[0], items, receipts);
  }

  /** The old CSV export: oldest first, at most `MAX_EXPORT_DAYS` days. */
  async export(params: SaleDateRangeRequest): Promise<StreamableFile> {
    assertRange(params.from, params.to, MAX_EXPORT_DAYS);
    const rows = await this.sequelize.query<SaleExportRow>(
      `select s.transaction_at, s.customer_name_snapshot, s.payment_method_name, s.payment_status,
              coalesce((select sum(i.quantity) from public.sale_items i where i.sale_id = s.id), 0)::int
                as item_count,
              s.total_amount
         from public.sales s
        where ${IN_RANGE}
        order by s.transaction_at, s.id`,
      {
        type: QueryTypes.SELECT,
        replacements: { from: params.from, to: params.to },
      },
    );
    const csv = toExcelCsv(
      [
        'Tanggal dan waktu',
        'Pelanggan',
        'Metode pembayaran',
        'Status pembayaran',
        'Jumlah barang',
        'Total penjualan (Rp)',
      ],
      rows.map((row) => [
        jakartaDateTime(row.transaction_at),
        row.customer_name_snapshot ?? 'Pembeli umum',
        row.payment_method_name ?? 'Metode lama',
        row.payment_status,
        row.item_count,
        idNumber(Number(row.total_amount)),
      ]),
    );
    return new StreamableFile(Buffer.from(csv, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="penjualan-${params.from}-${params.to}.csv"`,
    });
  }

  /** `get_sales_history_analytics`: totals and the top 15 products for the days. */
  async analytics(
    params: SaleDateRangeRequest,
    user: AuthUser,
  ): Promise<SaleAnalyticsResponse> {
    assertRange(params.from, params.to);
    const result = await writeAsUser(
      this.sequelize,
      user.id,
      SALE_ERRORS,
      async (transaction) => {
        const rows = await this.sequelize.query<{ result: AnalyticsJson }>(
          `select public.get_sales_history_analytics(
             p_from => cast(:from as date), p_to => cast(:to as date)) as result`,
          {
            type: QueryTypes.SELECT,
            replacements: { from: params.from, to: params.to },
            transaction,
          },
        );
        return rows[0].result;
      },
    );
    const { summary } = result;
    return {
      summary: {
        totalSales: Number(summary.total_sales),
        transactionCount: Number(summary.transaction_count),
        itemCount: Number(summary.item_count),
        missingCostItemCount: Number(summary.missing_cost_item_count),
        profitAvailable: summary.profit_available === true,
        totalProfit: numberOrNull(summary.total_profit),
        marginPercent: numberOrNull(summary.margin_percent),
      },
      topProducts: result.top_products.map((product) => ({
        productId: product.product_id,
        productName: product.product_name,
        quantitySold: Number(product.quantity_sold),
        revenue: Number(product.revenue),
        costAvailable: product.cost_available,
        averageCost: numberOrNull(product.average_cost),
        averageSellingPrice: numberOrNull(product.average_selling_price),
        grossProfit: numberOrNull(product.gross_profit),
        marginPercent: numberOrNull(product.margin_percent),
        averageSoldPerDay: Number(product.average_sold_per_day),
      })),
    };
  }

  /** `settle_sale_debt`: marks an unpaid (Hutang) sale as paid by the user. */
  async settle(saleId: string, user: AuthUser): Promise<SaleSettleResponse> {
    return writeAsUser(
      this.sequelize,
      user.id,
      SALE_ERRORS,
      async (transaction) => {
        const found = await this.sequelize.query<{ id: string }>(
          'select s.id from public.sales s where s.id = :saleId',
          { type: QueryTypes.SELECT, replacements: { saleId }, transaction },
        );
        if (!found[0]) throw saleNotFound();

        await this.sequelize.query(
          'select public.settle_sale_debt(p_sale_id => cast(:saleId as uuid))',
          { type: QueryTypes.SELECT, replacements: { saleId }, transaction },
        );
        const rows = await this.sequelize.query<{ settled_at: Date }>(
          'select s.settled_at from public.sales s where s.id = :saleId',
          { type: QueryTypes.SELECT, replacements: { saleId }, transaction },
        );
        return {
          id: saleId,
          paymentStatus: 'paid',
          settledAt: rows[0].settled_at,
        };
      },
    );
  }

  /**
   * `revise_sale` (owner only): replaces the sale's lines, moves stock by the difference, logs the
   * old and new lines. Refused once the sale has a receipt.
   */
  async revise(
    saleId: string,
    items: SaleItemRequest[],
    user: AuthUser,
  ): Promise<SaleDetailResponse> {
    return writeAsUser(
      this.sequelize,
      user.id,
      SALE_ERRORS,
      async (transaction) => {
        await this.sequelize.query(
          `select public.revise_sale(
           p_sale_id => cast(:saleId as uuid), p_items => cast(:items as jsonb))`,
          {
            type: QueryTypes.SELECT,
            replacements: { saleId, items: toItemsJson(items) },
            transaction,
          },
        );
        return this.findOne(saleId, transaction);
      },
    );
  }

  /** `get_owner_sale_profit_detail` (owner only): cost and margin per line. */
  async profit(saleId: string, user: AuthUser): Promise<SaleProfitResponse> {
    const result = await writeAsUser(
      this.sequelize,
      user.id,
      SALE_ERRORS,
      async (transaction) => {
        const rows = await this.sequelize.query<{ result: ProfitJson }>(
          'select public.get_owner_sale_profit_detail(p_sale_id => cast(:saleId as uuid)) as result',
          { type: QueryTypes.SELECT, replacements: { saleId }, transaction },
        );
        return rows[0].result;
      },
    );
    return {
      saleId: result.sale_id,
      totalRevenue: Number(result.total_revenue),
      itemCount: Number(result.item_count),
      costAvailable: result.cost_available === true,
      totalCost: numberOrNull(result.total_cost),
      grossProfit: numberOrNull(result.gross_profit),
      marginPercent: numberOrNull(result.margin_percent),
      netProfitAvailable: result.net_profit_available,
      netProfit: numberOrNull(result.net_profit),
      netProfitNote: result.net_profit_note,
      items: result.items.map((item) => ({
        id: item.id,
        productId: item.product_id,
        productName: item.product_name,
        quantity: Number(item.quantity),
        sellingPrice: Number(item.selling_price),
        salesTotal: Number(item.sales_total),
        costPrice: numberOrNull(item.cost_price),
        costTotal: numberOrNull(item.cost_total),
        grossProfit: numberOrNull(item.gross_profit),
        marginPercent: numberOrNull(item.margin_percent),
      })),
    };
  }
}

function numberOrNull(value: number | string | null): number | null {
  return value === null ? null : Number(value);
}

function saleNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'sale_not_found',
    message: 'Penjualan tidak ditemukan',
  });
}
