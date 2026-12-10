import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes, type Transaction } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import { DEFAULT_LIMIT } from '../../common/common.contract.js';
import { escapeLike, paginate, searchTokens } from '../../common/pagination.js';
import {
  rethrowSqlError,
  runAsUser,
  type SqlErrorRule,
} from '../../common/sqlFunction.js';
import type { AuthUser } from '../auth/auth.contract.js';
import { PERMISSION } from '../auth/permission.constant.js';
import { hasPermission } from '../auth/permission.policy.js';
import type {
  ProductActivityPage,
  ProductCreateRequest,
  ProductFindAllRequest,
  ProductFindAllResponse,
  ProductHistoryRequest,
  ProductResponse,
  ProductSort,
  ProductStockMovementPage,
  ProductStatus,
  ProductSummaryResponse,
  ProductUpdateRequest,
} from './products.contract.js';
import {
  productColumns,
  type ProductRow,
  toProduct,
} from './products.entity.js';

/**
 * How the product functions' `raise exception` messages (Indonesian, shown to users as they are)
 * become HTTP errors. First match wins; unmatched errors become a logged 500.
 */
const WRITE_ERRORS: SqlErrorRule[] = [
  {
    messageStartsWith: 'Pengguna tidak memiliki akses',
    toException: (message) =>
      new ForbiddenException({ code: 'forbidden', message }),
  },
  {
    messageStartsWith: 'Barang tidak ditemukan',
    toException: (message) =>
      new NotFoundException({ code: 'product_not_found', message }),
  },
  {
    messageStartsWith: 'Arsipkan barang terlebih dahulu',
    toException: (message) =>
      new ConflictException({ code: 'product_not_archived', message }),
  },
  {
    messageStartsWith: 'Barang yang sudah dipakai transaksi',
    toException: (message) =>
      new ConflictException({ code: 'product_in_use', message }),
  },
  {
    // products_normalized_name_unique_idx: one active product per name.
    sqlState: '23505',
    messageIncludes: 'products_normalized_name_unique_idx',
    toException: () =>
      new ConflictException({
        code: 'product_name_taken',
        message: 'Nama barang sudah dipakai barang aktif lain',
      }),
  },
  // The input checks of create_product / update_product. Any other `raise exception` is unexpected
  // and stays a logged 500 instead of being shown to the client.
  ...[
    'Nama barang',
    'Nomer rak',
    'Foto barang',
    'Foto asli barang',
    'Harga barang',
    'Jumlah minimal grosir',
    'Jumlah stok',
  ].map(
    (prefix): SqlErrorRule => ({
      sqlState: 'P0001',
      messageStartsWith: prefix,
      toException: (message) =>
        new UnprocessableEntityException({
          code: 'validation_error',
          message,
          errors: [],
        }),
    }),
  ),
];

/** Every order ends with `id` so pages never overlap or skip rows that tie. */
const ORDER_BY: Record<ProductSort, string> = {
  name: 'p.name asc, p.id asc',
  'name-desc': 'p.name desc, p.id desc',
  newest: 'p.created_at desc, p.id desc',
  'stock-low': 'p.stock asc, p.name asc, p.id asc',
  'stock-high': 'p.stock desc, p.name asc, p.id asc',
};

@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);

  constructor(@InjectConnection() private readonly sequelize: Sequelize) {}

  /** The catalog list (old `product_catalog` view + ProductCatalog.jsx filters), one page. */
  async findAll(
    params: ProductFindAllRequest,
    user: AuthUser,
  ): Promise<ProductFindAllResponse> {
    const limit = params.limit ?? DEFAULT_LIMIT;
    const offset = params.offset ?? 0;

    const conditions = ['p.is_active = :isActive'];
    const replacements: Record<string, unknown> = {
      isActive: isActive(params.status),
      limit,
      offset,
    };

    searchTokens(params.search).forEach((token, index) => {
      conditions.push(`p.name ilike :token${index}`);
      replacements[`token${index}`] = `%${escapeLike(token)}%`;
    });

    // The old app filtered "low" in the browser after loading every row; here it is in SQL.
    if (params.stock === 'low') conditions.push('p.stock <= p.minimum_stock');
    if (params.stock === 'out') conditions.push('p.stock = 0');

    const where = conditions.join(' and ');
    const withCost = hasPermission(user, PERMISSION.PRODUCTS_VIEW_COST);

    const [countRows, rows] = await Promise.all([
      this.sequelize.query<{ count: number }>(
        `select count(*)::int as count from public.products p where ${where}`,
        { type: QueryTypes.SELECT, replacements },
      ),
      this.sequelize.query<ProductRow>(
        `select ${productColumns(withCost)}
           from public.products p
          where ${where}
          order by ${ORDER_BY[params.sort ?? 'name']}
          limit :limit offset :offset`,
        { type: QueryTypes.SELECT, replacements },
      ),
    ]);

    const count = countRows[0]?.count ?? 0;
    return { ...paginate(count, limit, offset), results: rows.map(toProduct) };
  }

  /** Same numbers as SQL `get_inventory_summary(p_is_active)`. */
  async summary(
    status: ProductStatus | undefined,
  ): Promise<ProductSummaryResponse> {
    const rows = await this.sequelize.query<{
      total: number;
      low_stock: number;
    }>(
      `select count(*)::int as total,
              (count(*) filter (where stock <= minimum_stock))::int as low_stock
         from public.products
        where is_active = :isActive`,
      { type: QueryTypes.SELECT, replacements: { isActive: isActive(status) } },
    );
    return { total: rows[0]?.total ?? 0, lowStock: rows[0]?.low_stock ?? 0 };
  }

  /** One product, active or archived. */
  async findOne(productId: string, user: AuthUser): Promise<ProductResponse> {
    const withCost = hasPermission(user, PERMISSION.PRODUCTS_VIEW_COST);
    const rows = await this.sequelize.query<ProductRow>(
      `select ${productColumns(withCost)} from public.products p where p.id = :productId`,
      { type: QueryTypes.SELECT, replacements: { productId } },
    );

    if (!rows[0]) {
      throw new NotFoundException({
        code: 'product_not_found',
        message: 'Product not found',
      });
    }
    return toProduct(rows[0]);
  }

  /** `create_product`: also records the opening stock as a stock movement. */
  async create(
    params: ProductCreateRequest,
    user: AuthUser,
  ): Promise<ProductResponse> {
    const productId = await this.write(user, async (transaction) => {
      const rows = await this.sequelize.query<{ id: string }>(
        `select public.create_product(
           p_name => :name,
           p_image_path => cast(:imagePath as text),
           p_original_image_path => cast(:originalImagePath as text),
           p_rack_number => cast(:rackNumber as text),
           p_buy_price => cast(:buyPrice as numeric),
           p_sell_price => cast(:sellPrice as numeric),
           p_workshop_price => cast(:workshopPrice as numeric),
           p_wholesale_price => cast(:wholesalePrice as numeric),
           p_wholesale_minimum_quantity => cast(:wholesaleMinimumQuantity as integer),
           p_stock => cast(:stock as integer),
           p_minimum_stock => cast(:minimumStock as integer)
         ) as id`,
        {
          type: QueryTypes.SELECT,
          transaction,
          replacements: writeReplacements(params, params.buyPrice ?? 0),
        },
      );
      return rows[0].id;
    });

    this.logger.log('Product created', { productId, userId: user.id });
    return this.findOne(productId, user);
  }

  /**
   * `update_product`: replaces every field; a stock change is recorded as an adjustment.
   * A left-out `buyPrice` keeps the stored one, so staff who cannot see costs can still edit.
   */
  async update(
    productId: string,
    params: ProductUpdateRequest,
    user: AuthUser,
  ): Promise<ProductResponse> {
    await this.write(user, async (transaction) => {
      const buyPrice =
        params.buyPrice ?? (await this.storedBuyPrice(productId, transaction));
      await this.sequelize.query(
        `select public.update_product(
           p_product_id => cast(:productId as uuid),
           p_name => :name,
           p_image_path => cast(:imagePath as text),
           p_original_image_path => cast(:originalImagePath as text),
           p_rack_number => cast(:rackNumber as text),
           p_buy_price => cast(:buyPrice as numeric),
           p_sell_price => cast(:sellPrice as numeric),
           p_workshop_price => cast(:workshopPrice as numeric),
           p_wholesale_price => cast(:wholesalePrice as numeric),
           p_wholesale_minimum_quantity => cast(:wholesaleMinimumQuantity as integer),
           p_stock => cast(:stock as integer),
           p_minimum_stock => cast(:minimumStock as integer)
         )`,
        {
          type: QueryTypes.SELECT,
          transaction,
          replacements: { ...writeReplacements(params, buyPrice), productId },
        },
      );
    });

    this.logger.log('Product updated', { productId, userId: user.id });
    return this.findOne(productId, user);
  }

  /** `set_product_active`: archive (false) or restore (true). */
  async setActive(
    productId: string,
    isActive: boolean,
    user: AuthUser,
  ): Promise<ProductResponse> {
    await this.write(user, (transaction) =>
      this.sequelize.query(
        `select public.set_product_active(
           p_product_id => cast(:productId as uuid),
           p_is_active => :isActive
         )`,
        {
          type: QueryTypes.SELECT,
          transaction,
          replacements: { productId, isActive },
        },
      ),
    );

    this.logger.log(isActive ? 'Product restored' : 'Product archived', {
      productId,
      userId: user.id,
    });
    return this.findOne(productId, user);
  }

  /** `delete_product`: only archived products; the images are not removed yet (storage step). */
  async delete(productId: string, user: AuthUser): Promise<void> {
    await this.write(user, (transaction) =>
      this.sequelize.query(
        'select public.delete_product(p_product_id => cast(:productId as uuid))',
        { type: QueryTypes.SELECT, transaction, replacements: { productId } },
      ),
    );
    this.logger.log('Product deleted', { productId, userId: user.id });
  }

  /** Stock changes of a product, newest first (old ProductStockHistoryPage). */
  async stockMovements(
    productId: string,
    params: ProductHistoryRequest,
  ): Promise<ProductStockMovementPage> {
    const limit = params.limit ?? DEFAULT_LIMIT;
    const offset = params.offset ?? 0;
    const replacements = { productId, limit, offset };

    const [countRows, rows] = await Promise.all([
      this.sequelize.query<{ count: number }>(
        'select count(*)::int as count from public.stock_movements where product_id = :productId',
        { type: QueryTypes.SELECT, replacements },
      ),
      this.sequelize.query<{
        id: string;
        quantity_change: number;
        movement_type: string;
        reference_type: string | null;
        reference_id: string | null;
        customer_name: string | null;
        note: string | null;
        created_at: Date;
      }>(
        `select id, quantity_change, movement_type, reference_type, reference_id,
                customer_name, note, created_at
           from public.stock_movements
          where product_id = :productId
          order by created_at desc, id desc
          limit :limit offset :offset`,
        { type: QueryTypes.SELECT, replacements },
      ),
    ]);

    return {
      ...paginate(countRows[0]?.count ?? 0, limit, offset),
      results: rows.map((row) => ({
        id: row.id,
        quantityChange: row.quantity_change,
        movementType: row.movement_type,
        referenceType: row.reference_type,
        referenceId: row.reference_id,
        customerName: row.customer_name,
        note: row.note,
        createdAt: row.created_at,
      })),
    };
  }

  /**
   * Who created, changed, archived or restored a product (old `product_activity_log_for_user`,
   * which the frontend read without the before/after values).
   */
  async activity(
    productId: string,
    params: ProductHistoryRequest,
  ): Promise<ProductActivityPage> {
    const limit = params.limit ?? DEFAULT_LIMIT;
    const offset = params.offset ?? 0;
    const replacements = { productId, limit, offset };

    const [countRows, rows] = await Promise.all([
      this.sequelize.query<{ count: number }>(
        'select count(*)::int as count from public.product_activity_log where product_id = :productId',
        { type: QueryTypes.SELECT, replacements },
      ),
      this.sequelize.query<{
        id: string;
        action: string;
        actor_email: string | null;
        created_at: Date;
      }>(
        `select id, action, actor_email, created_at
           from public.product_activity_log
          where product_id = :productId
          order by created_at desc, id desc
          limit :limit offset :offset`,
        { type: QueryTypes.SELECT, replacements },
      ),
    ]);

    return {
      ...paginate(countRows[0]?.count ?? 0, limit, offset),
      results: rows.map((row) => ({
        id: row.id,
        action: row.action,
        actorEmail: row.actor_email,
        createdAt: row.created_at,
      })),
    };
  }

  /** Runs a product function as `user` and maps its errors to HTTP. */
  private async write<T>(
    user: AuthUser,
    work: (transaction: Transaction) => Promise<T>,
  ): Promise<T> {
    try {
      return await runAsUser(this.sequelize, user.id, work);
    } catch (error) {
      rethrowSqlError(error, WRITE_ERRORS);
    }
  }

  /** 0 for an unknown product: `update_product` then answers "Barang tidak ditemukan". */
  private async storedBuyPrice(
    productId: string,
    transaction: Transaction,
  ): Promise<number> {
    const rows = await this.sequelize.query<{ buy_price: string }>(
      // Locked now (same row update_product locks next), so a concurrent cost change cannot be
      // overwritten with the value read here.
      'select buy_price from public.products where id = :productId for update',
      { type: QueryTypes.SELECT, transaction, replacements: { productId } },
    );
    return rows[0] ? Number(rows[0].buy_price) : 0;
  }
}

function writeReplacements(
  params: ProductCreateRequest,
  buyPrice: number,
): Record<string, unknown> {
  return {
    name: params.name,
    imagePath: params.imagePath ?? null,
    originalImagePath: params.originalImagePath ?? null,
    rackNumber: params.rackNumber ?? null,
    buyPrice,
    sellPrice: params.sellPrice,
    workshopPrice: params.workshopPrice,
    wholesalePrice: params.wholesalePrice,
    wholesaleMinimumQuantity: params.wholesaleMinimumQuantity,
    stock: params.stock,
    minimumStock: params.minimumStock,
  };
}

function isActive(status: ProductStatus | undefined): boolean {
  return (status ?? 'active') === 'active';
}
