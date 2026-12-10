import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import { DEFAULT_LIMIT } from '../../common/common.contract.js';
import { escapeLike, paginate, searchTokens } from '../../common/pagination.js';
import { type SqlErrorRule, writeAsUser } from '../../common/sqlFunction.js';
import type { AuthUser } from '../auth/auth.contract.js';
import type {
  ReceiptCreateRequest,
  ReceiptFindAllRequest,
  ReceiptFindAllResponse,
  ReceiptResponse,
} from './receipts.contract.js';
import {
  RECEIPT_COLUMNS,
  type ReceiptRow,
  toReceipt,
} from './receipts.entity.js';

const unprocessable = (code: string) => (message: string) =>
  new UnprocessableEntityException({ code, message });

/** `create_receipt`'s messages → HTTP; the Indonesian text is kept. Unmatched → logged 500. */
const RECEIPT_ERRORS: SqlErrorRule[] = [
  {
    messageStartsWith: 'Pengguna tidak memiliki akses',
    toException: (message) =>
      new ForbiddenException({ code: 'forbidden', message }),
  },
  {
    messageStartsWith: 'Penjualan tidak ditemukan',
    toException: (message) =>
      new NotFoundException({ code: 'sale_not_found', message }),
  },
  {
    messageStartsWith: 'Semua barang penjualan wajib masuk nota',
    toException: unprocessable('receipt_items_incomplete'),
  },
  {
    messageStartsWith: 'Barang nota tidak sesuai penjualan',
    toException: unprocessable('receipt_item_mismatch'),
  },
  ...['Data nota tidak valid', 'Harga nota tidak valid'].map(
    (prefix): SqlErrorRule => ({
      sqlState: 'P0001',
      messageStartsWith: prefix,
      toException: unprocessable('validation_error'),
    }),
  ),
  {
    sqlState: '22003',
    toException: () =>
      new UnprocessableEntityException({
        code: 'validation_error',
        message: 'Total nota terlalu besar',
      }),
  },
  // Two receipts drew the same random number at the same moment: nothing was saved.
  {
    sqlState: '23505',
    messageIncludes: 'receipts_receipt_number_key',
    toException: () =>
      new ConflictException({
        code: 'retry_conflict',
        message: 'Nomor nota bentrok. Coba lagi.',
      }),
  },
];

const FROM = 'from public.receipts r join public.sales s on s.id = r.sale_id';

/**
 * Receipts (step 7, round 4). `sales.create` or `sales.view_history` may list, open and make them,
 * as the old row policy allowed. Making one goes through `create_receipt` as the user (strategy A).
 */
@Injectable()
export class ReceiptsService {
  constructor(@InjectConnection() private readonly sequelize: Sequelize) {}

  /**
   * Every line of the sale must be on the receipt once; the printed unit price may differ. Not
   * idempotent (as before): sending it twice makes two receipts with different numbers.
   */
  async create(
    params: ReceiptCreateRequest,
    user: AuthUser,
  ): Promise<ReceiptResponse> {
    const receiptId = await writeAsUser(
      this.sequelize,
      user.id,
      RECEIPT_ERRORS,
      async (transaction) => {
        const rows = await this.sequelize.query<{ id: string }>(
          `select public.create_receipt(
             p_sale_id => cast(:saleId as uuid), p_items => cast(:items as jsonb)) as id`,
          {
            type: QueryTypes.SELECT,
            replacements: {
              saleId: params.saleId,
              items: JSON.stringify(
                params.items.map((item) => ({
                  sale_item_id: item.saleItemId,
                  receipt_price: item.receiptPrice,
                })),
              ),
            },
            transaction,
          },
        );
        return rows[0].id;
      },
    );
    return this.findOne(receiptId);
  }

  /** Newest first. `search`: every word in the receipt number or the customer's name. */
  async findAll(
    params: ReceiptFindAllRequest,
  ): Promise<ReceiptFindAllResponse> {
    const limit = params.limit ?? DEFAULT_LIMIT;
    const offset = params.offset ?? 0;

    const conditions = ['true'];
    const replacements: Record<string, unknown> = { limit, offset };
    if (params.saleId) {
      conditions.push('r.sale_id = :saleId');
      replacements.saleId = params.saleId;
    }
    searchTokens(params.search).forEach((token, index) => {
      const name = `token${index}`;
      conditions.push(
        `(r.receipt_number ilike :${name} or s.customer_name_snapshot ilike :${name})`,
      );
      replacements[name] = `%${escapeLike(token)}%`;
    });

    const where = conditions.join(' and ');
    const [countRows, rows] = await Promise.all([
      this.sequelize.query<{ count: number }>(
        `select count(*)::int as count ${FROM} where ${where}`,
        { type: QueryTypes.SELECT, replacements },
      ),
      this.sequelize.query<ReceiptRow>(
        `select ${RECEIPT_COLUMNS} ${FROM}
          where ${where}
          order by r.created_at desc, r.id desc
          limit :limit offset :offset`,
        { type: QueryTypes.SELECT, replacements },
      ),
    ]);

    return {
      ...paginate(countRows[0]?.count ?? 0, limit, offset),
      results: rows.map(toReceipt),
    };
  }

  async findOne(receiptId: string): Promise<ReceiptResponse> {
    const rows = await this.sequelize.query<ReceiptRow>(
      `select ${RECEIPT_COLUMNS} ${FROM} where r.id = :receiptId`,
      { type: QueryTypes.SELECT, replacements: { receiptId } },
    );
    if (!rows[0]) {
      throw new NotFoundException({
        code: 'receipt_not_found',
        message: 'Nota tidak ditemukan',
      });
    }
    return toReceipt(rows[0]);
  }
}
