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
import { assertDayRange, jakartaDaysSql } from '../../common/dateRange.js';
import { escapeLike, paginate, searchTokens } from '../../common/pagination.js';
import { type SqlErrorRule, writeAsUser } from '../../common/sqlFunction.js';
import type { AuthUser } from '../auth/auth.contract.js';
import type {
  PurchaseCreateRequest,
  PurchaseFindAllRequest,
  PurchaseFindAllResponse,
  PurchaseResponse,
} from './purchases.contract.js';
import {
  PURCHASE_COLUMNS,
  type PurchaseRow,
  toPurchase,
} from './purchases.entity.js';

const unprocessable = (code: string) => (message: string) =>
  new UnprocessableEntityException({ code, message });

/** The purchase functions' messages → HTTP; the Indonesian text is kept. Unmatched → logged 500. */
const PURCHASE_ERRORS: SqlErrorRule[] = [
  // "… membuat pembelian", "… mengubah harga modal", and the product price-right triggers.
  {
    messageStartsWith: 'Pengguna tidak memiliki akses',
    toException: (message) =>
      new ForbiddenException({ code: 'forbidden', message }),
  },
  {
    messageStartsWith: 'Barang tidak ditemukan',
    toException: unprocessable('product_unavailable'),
  },
  {
    messageStartsWith: 'Perubahan harga modal tidak sesuai pembelian',
    toException: unprocessable('cost_update_mismatch'),
  },
  {
    messageStartsWith: 'Harga modal barang berubah',
    toException: (message) =>
      new ConflictException({ code: 'cost_changed', message }),
  },
  ...[
    'Permintaan pembelian tidak valid',
    'Barang pembelian wajib diisi',
    'Jumlah barang harus lebih dari nol',
    'Harga beli tidak valid',
    'Perubahan harga modal tidak valid',
  ].map((prefix): SqlErrorRule => ({
    sqlState: 'P0001',
    messageStartsWith: prefix,
    toException: unprocessable('validation_error'),
  })),
  {
    sqlState: '22003',
    toException: () =>
      new UnprocessableEntityException({
        code: 'validation_error',
        message: 'Total pembelian terlalu besar',
      }),
  },
  ...['40P01', '40001'].map((sqlState): SqlErrorRule => ({
    sqlState,
    toException: () =>
      new ConflictException({
        code: 'retry_conflict',
        message: 'Data sedang diubah pengguna lain. Coba lagi.',
      }),
  })),
];

/**
 * Purchases (step 7, round 5). Recording one goes through `create_purchase` (or
 * `create_purchase_with_cost_updates` when cost prices change too) as the user (strategy A);
 * history needs `purchases.view_history`, as the old row policy did.
 */
@Injectable()
export class PurchasesService {
  constructor(@InjectConnection() private readonly sequelize: Sequelize) {}

  /** Stock goes up per line; retrying with the same `requestKey` returns the first purchase. */
  async create(
    params: PurchaseCreateRequest,
    user: AuthUser,
  ): Promise<PurchaseResponse> {
    const costUpdates = params.costUpdates ?? [];
    const purchaseId = await writeAsUser(
      this.sequelize,
      user.id,
      PURCHASE_ERRORS,
      async (transaction) => {
        // The cost-update function changes costs *before* its own retry check, so a retry would
        // fail with "Harga modal barang berubah" although the first call was saved. Answer a
        // retry here first, for both functions. The lock makes a second identical request (double
        // tap) wait until the first commits, so it then finds the first purchase.
        await this.sequelize.query(
          `select pg_advisory_xact_lock(
             hashtextextended('purchase:' || :userId || ':' || :requestKey, 0))`,
          {
            type: QueryTypes.SELECT,
            replacements: { requestKey: params.requestKey, userId: user.id },
            transaction,
          },
        );
        const earlier = await this.sequelize.query<{ id: string }>(
          `select transaction_id as id from public.transaction_requests
            where transaction_type = 'purchase' and request_key = :requestKey
              and created_by = cast(:userId as uuid)`,
          {
            type: QueryTypes.SELECT,
            replacements: { requestKey: params.requestKey, userId: user.id },
            transaction,
          },
        );
        if (earlier[0]) return earlier[0].id;

        const common = `p_items => cast(:items as jsonb),
             p_note => :note,
             p_transaction_at => cast(:transactionAt as timestamptz),
             p_request_key => :requestKey`;
        const sql =
          costUpdates.length > 0
            ? `select public.create_purchase_with_cost_updates(${common},
                 p_cost_updates => cast(:costUpdates as jsonb)) as id`
            : `select public.create_purchase(${common}) as id`;
        const rows = await this.sequelize.query<{ id: string }>(sql, {
          type: QueryTypes.SELECT,
          replacements: {
            items: JSON.stringify(
              params.items.map((item) => ({
                product_id: item.productId,
                quantity: item.quantity,
                price: item.price,
              })),
            ),
            note: params.note ?? null,
            transactionAt: params.transactionAt ?? null,
            requestKey: params.requestKey,
            costUpdates: JSON.stringify(
              costUpdates.map((update) => ({
                product_id: update.productId,
                expected_buy_price: update.expectedBuyPrice,
                new_buy_price: update.newBuyPrice,
              })),
            ),
          },
          transaction,
        });
        return rows[0].id;
      },
    );
    return this.findOne(purchaseId);
  }

  /** Newest first. `search`: every word in a product name or the note. */
  async findAll(
    params: PurchaseFindAllRequest,
  ): Promise<PurchaseFindAllResponse> {
    assertDayRange(params.from, params.to);
    const limit = params.limit ?? DEFAULT_LIMIT;
    const offset = params.offset ?? 0;

    const conditions = [jakartaDaysSql('p.transaction_at')];
    const replacements: Record<string, unknown> = {
      from: params.from,
      to: params.to,
      limit,
      offset,
    };
    searchTokens(params.search).forEach((token, index) => {
      const name = `token${index}`;
      conditions.push(`(
        p.note ilike :${name}
        or exists (select 1 from public.purchase_items pi
                    where pi.purchase_id = p.id and pi.product_name ilike :${name}))`);
      replacements[name] = `%${escapeLike(token)}%`;
    });

    const where = conditions.join(' and ');
    const [countRows, rows] = await Promise.all([
      this.sequelize.query<{ count: number }>(
        `select count(*)::int as count from public.purchases p where ${where}`,
        { type: QueryTypes.SELECT, replacements },
      ),
      this.sequelize.query<PurchaseRow>(
        `select ${PURCHASE_COLUMNS} from public.purchases p
          where ${where}
          order by p.transaction_at desc, p.id desc
          limit :limit offset :offset`,
        { type: QueryTypes.SELECT, replacements },
      ),
    ]);

    return {
      ...paginate(countRows[0]?.count ?? 0, limit, offset),
      results: rows.map(toPurchase),
    };
  }

  async findOne(purchaseId: string): Promise<PurchaseResponse> {
    const rows = await this.sequelize.query<PurchaseRow>(
      `select ${PURCHASE_COLUMNS} from public.purchases p where p.id = :purchaseId`,
      { type: QueryTypes.SELECT, replacements: { purchaseId } },
    );
    if (!rows[0]) {
      throw new NotFoundException({
        code: 'purchase_not_found',
        message: 'Pembelian tidak ditemukan',
      });
    }
    return toPurchase(rows[0]);
  }
}
