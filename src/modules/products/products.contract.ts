import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { SimpleResponse } from '../../common/common.contract.js';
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
  abstract create(
    params: ProductCreateRequest,
    user: AuthUser,
  ): Promise<ProductResponse>;
  abstract update(
    path: ProductFindOneRequest,
    params: ProductUpdateRequest,
    user: AuthUser,
  ): Promise<ProductResponse>;
  abstract archive(
    path: ProductFindOneRequest,
    user: AuthUser,
  ): Promise<ProductResponse>;
  abstract restore(
    path: ProductFindOneRequest,
    user: AuthUser,
  ): Promise<ProductResponse>;
  abstract delete(
    path: ProductFindOneRequest,
    user: AuthUser,
  ): Promise<SimpleResponse>;
  abstract stockMovements(
    path: ProductFindOneRequest,
    params: ProductHistoryRequest,
  ): Promise<ProductStockMovementPage>;
  abstract activity(
    path: ProductFindOneRequest,
    params: ProductHistoryRequest,
  ): Promise<ProductActivityPage>;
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

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Public link of the display image; null without a photo or `R2_PUBLIC_URL`.',
  })
  readonly imageUrl: string | null;

  @ApiProperty({ nullable: true, type: String, description: 'Public link of the original image.' })
  readonly originalImageUrl: string | null;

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

/** numeric(12,2): at most 9,999,999,999.99, two decimals. */
const MAX_PRICE = 9_999_999_999.99;
const MAX_QUANTITY = 2_147_483_647;
const PRICE = { allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 };

/**
 * Same fields as `create_product`. The database still checks everything (name length after
 * trimming, prices, image paths) and the price rights: setting a non-zero cost needs
 * `products.manage_cost`, non-zero sell prices need `products.manage_sell_price` (403 otherwise).
 */
export class ProductCreateRequest {
  @ApiProperty({ example: 'Kampas Rem Depan', maxLength: 160 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  readonly name: string;

  @ApiPropertyOptional({ example: 'A-3', maxLength: 40, description: 'Stored upper-case.' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  readonly rackNumber?: string;

  @ApiPropertyOptional({
    description:
      '`display.path` from POST /products/images/uploads, after the file was uploaded. ' +
      'On update, send the current path to keep the photo; leave it out to remove it.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  readonly imagePath?: string;

  @ApiPropertyOptional({ description: '`original.path` from the same upload; same rules.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  readonly originalImagePath?: string;

  @ApiPropertyOptional({
    example: 15000,
    default: 0,
    description: 'Cost price. On update, leave it out to keep the stored value.',
  })
  @IsOptional()
  @IsNumber(PRICE)
  @Min(0)
  @Max(MAX_PRICE)
  readonly buyPrice?: number;

  @ApiProperty({ example: 20000 })
  @IsNumber(PRICE)
  @Min(0)
  @Max(MAX_PRICE)
  readonly sellPrice: number;

  @ApiProperty({ example: 18000 })
  @IsNumber(PRICE)
  @Min(0)
  @Max(MAX_PRICE)
  readonly workshopPrice: number;

  @ApiProperty({ example: 17000 })
  @IsNumber(PRICE)
  @Min(0)
  @Max(MAX_PRICE)
  readonly wholesalePrice: number;

  @ApiProperty({ example: 10, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  readonly wholesaleMinimumQuantity: number;

  @ApiProperty({
    example: 12,
    minimum: 0,
    description: 'A change is recorded as a stock movement.',
  })
  @IsInt()
  @Min(0)
  @Max(MAX_QUANTITY)
  readonly stock: number;

  @ApiProperty({ example: 3, minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(MAX_QUANTITY)
  readonly minimumStock: number;
}

/** A full replacement, like `update_product`; `buyPrice` may be left out to keep it. */
export class ProductUpdateRequest extends ProductCreateRequest {}

/** Paging for a product's history lists (newest first). `search` is not used. */
export class ProductHistoryRequest {
  @ApiPropertyOptional({ default: 25, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  readonly limit?: number;

  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 1_000_000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  readonly offset?: number;
}

export class ProductStockMovementResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ example: -2, description: 'Positive: stock added; negative: stock removed.' })
  readonly quantityChange: number;

  @ApiProperty({ enum: ['in', 'out', 'adjustment'] })
  readonly movementType: string;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'sale',
    description: 'What caused it (sale, purchase, sale_revision, …); null for manual changes.',
  })
  readonly referenceType: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  readonly referenceId: string | null;

  @ApiProperty({ nullable: true, type: String })
  readonly customerName: string | null;

  @ApiProperty({ nullable: true, type: String, example: 'Penyesuaian stok barang' })
  readonly note: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly createdAt: Date;
}

export class ProductStockMovementPage extends PaginationResponse {
  @ApiProperty({ type: [ProductStockMovementResponse] })
  readonly results: ProductStockMovementResponse[];
}

export class ProductActivityResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ enum: ['created', 'updated', 'archived', 'restored'] })
  readonly action: string;

  @ApiProperty({ nullable: true, type: String, example: 'owner@example.com' })
  readonly actorEmail: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly createdAt: Date;
}

export class ProductActivityPage extends PaginationResponse {
  @ApiProperty({ type: [ProductActivityResponse] })
  readonly results: ProductActivityResponse[];
}

