import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import {
  DefaultFindAllRequest,
  PaginationResponse,
} from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';

export const PRODUCT_STATUSES = ['active', 'archived'] as const;
export const PRODUCT_STOCK_FILTERS = ['all', 'low', 'out'] as const;
export const PRODUCT_SORTS = [
  'name',
  'name-desc',
  'newest',
  'stock-low',
  'stock-high',
] as const;

export type ProductStatus = (typeof PRODUCT_STATUSES)[number];
export type ProductStockFilter = (typeof PRODUCT_STOCK_FILTERS)[number];
export type ProductSort = (typeof PRODUCT_SORTS)[number];

export abstract class ProductsApiContract {
  abstract findAll(
    params: ProductFindAllRequest,
    user: AuthUser,
  ): Promise<ProductFindAllResponse>;
  abstract summary(
    params: ProductSummaryRequest,
  ): Promise<ProductSummaryResponse>;
  abstract findOne(
    params: ProductFindOneRequest,
    user: AuthUser,
  ): Promise<ProductResponse>;
}

export class ProductSummaryRequest {
  @ApiPropertyOptional({ enum: PRODUCT_STATUSES, default: 'active' })
  @IsOptional()
  @IsIn(PRODUCT_STATUSES)
  readonly status?: ProductStatus;
}

/**
 * `search` matches product names: every word must appear (case-insensitive), as in the old app.
 */
export class ProductFindAllRequest extends DefaultFindAllRequest {
  @ApiPropertyOptional({ enum: PRODUCT_STATUSES, default: 'active' })
  @IsOptional()
  @IsIn(PRODUCT_STATUSES)
  readonly status?: ProductStatus;

  @ApiPropertyOptional({
    enum: PRODUCT_STOCK_FILTERS,
    default: 'all',
    description:
      '`low`: stock at or below the product minimum. `out`: stock is 0.',
  })
  @IsOptional()
  @IsIn(PRODUCT_STOCK_FILTERS)
  readonly stock?: ProductStockFilter;

  @ApiPropertyOptional({ enum: PRODUCT_SORTS, default: 'name' })
  @IsOptional()
  @IsIn(PRODUCT_SORTS)
  readonly sort?: ProductSort;
}

export class ProductFindOneRequest {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  readonly productId: string;
}

export class ProductResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ example: 'Kampas Rem Depan' })
  readonly name: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Storage path of the display image.',
  })
  readonly imagePath: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Storage path of the original image.',
  })
  readonly originalImagePath: string | null;

  @ApiProperty({ nullable: true, type: String, example: 'A-3' })
  readonly rackNumber: string | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 15000,
    description: 'Cost price; null unless the caller has `products.view_cost`.',
  })
  readonly buyPrice: number | null;

  @ApiProperty({ example: 20000 })
  readonly sellPrice: number;

  @ApiProperty({ example: 18000 })
  readonly workshopPrice: number;

  @ApiProperty({ example: 17000 })
  readonly wholesalePrice: number;

  @ApiProperty({ example: 10 })
  readonly wholesaleMinimumQuantity: number;

  @ApiProperty({ example: 12 })
  readonly stock: number;

  @ApiProperty({ example: 3 })
  readonly minimumStock: number;

  @ApiProperty()
  readonly isActive: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly updatedAt: Date;
}

export class ProductFindAllResponse extends PaginationResponse {
  @ApiProperty({ type: [ProductResponse] })
  readonly results: ProductResponse[];
}

export class ProductSummaryResponse {
  @ApiProperty({ example: 340, description: 'Products with this status.' })
  readonly total: number;

  @ApiProperty({
    example: 12,
    description: 'Of those, how many are at or below their minimum stock.',
  })
  readonly lowStock: number;
}
