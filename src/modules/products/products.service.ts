import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import { DEFAULT_LIMIT } from '../../common/common.contract.js';
import { escapeLike, paginate, searchTokens } from '../../common/pagination.js';
import type { AuthUser } from '../auth/auth.contract.js';
import { PERMISSION } from '../auth/permission.constant.js';
import { hasPermission } from '../auth/permission.policy.js';
import type {
  ProductFindAllRequest,
  ProductFindAllResponse,
  ProductResponse,
  ProductSort,
  ProductStatus,
  ProductSummaryResponse,
} from './products.contract.js';
import {
  productColumns,
  type ProductRow,
  toProduct,
} from './products.entity.js';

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
}

function isActive(status: ProductStatus | undefined): boolean {
  return (status ?? 'active') === 'active';
}
