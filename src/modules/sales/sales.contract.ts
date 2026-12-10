import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  DefaultFindAllRequest,
  PaginationResponse,
} from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';
import {
  SALE_PAYMENT_STATUSES,
  SALE_PRICE_TYPES,
  type SalePaymentStatus,
  type SalePriceType,
} from './sales.entity.js';

/** numeric(12,2) in the database. */
const MAX_AMOUNT = 9_999_999_999.99;
const MAX_QUANTITY = 1_000_000;
const MAX_ITEMS = 200;
const AMOUNT = { allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 };
/** New lines can be priced retail or workshop; wholesale was retired. */
export const NEW_SALE_PRICE_TYPES = ['retail', 'workshop'] as const;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export abstract class SalesApiContract {
  abstract create(
    params: SaleCreateRequest,
    user: AuthUser,
  ): Promise<SaleDetailResponse>;
  abstract findAll(params: SaleFindAllRequest): Promise<SaleFindAllResponse>;
  abstract analytics(
    params: SaleDateRangeRequest,
    user: AuthUser,
  ): Promise<SaleAnalyticsResponse>;
  abstract findOne(path: SaleFindOneRequest): Promise<SaleDetailResponse>;
  abstract settle(
    path: SaleFindOneRequest,
    user: AuthUser,
  ): Promise<SaleSettleResponse>;
  abstract revise(
    path: SaleFindOneRequest,
    params: SaleReviseRequest,
    user: AuthUser,
  ): Promise<SaleDetailResponse>;
  abstract profit(
    path: SaleFindOneRequest,
    user: AuthUser,
  ): Promise<SaleProfitResponse>;
}

// ---------- requests ----------

/** A calendar day in the shop's time zone (Asia/Jakarta). */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class SaleDateRangeRequest {
  @ApiProperty({
    example: '2026-11-10',
    description: 'First day, Asia/Jakarta.',
  })
  @Matches(DAY, { message: 'from must be YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  readonly from: string;

  @ApiProperty({ example: '2026-12-10', description: 'Last day, included.' })
  @Matches(DAY, { message: 'to must be YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  readonly to: string;
}

export class SaleFindAllRequest extends DefaultFindAllRequest {
  @ApiProperty({
    example: '2026-11-10',
    description: 'First day, Asia/Jakarta.',
  })
  @Matches(DAY, { message: 'from must be YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  readonly from: string;

  @ApiProperty({ example: '2026-12-10', description: 'Last day, included.' })
  @Matches(DAY, { message: 'to must be YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  readonly to: string;

  @ApiPropertyOptional({ enum: SALE_PAYMENT_STATUSES })
  @IsOptional()
  @IsIn(SALE_PAYMENT_STATUSES)
  readonly paymentStatus?: SalePaymentStatus;
}

export class SaleFindOneRequest {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  readonly saleId: string;
}

export class SaleItemRequest {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  readonly productId: string;

  @ApiProperty({ example: 2, minimum: 1, maximum: MAX_QUANTITY })
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  readonly quantity: number;

  @ApiProperty({
    example: 20000,
    description:
      'Unit price charged. The cashier may change it; the list price is kept as standardPrice.',
  })
  @IsNumber(AMOUNT)
  @Min(0)
  @Max(MAX_AMOUNT)
  readonly price: number;

  @ApiPropertyOptional({ enum: NEW_SALE_PRICE_TYPES, default: 'retail' })
  @IsOptional()
  @IsIn(NEW_SALE_PRICE_TYPES)
  readonly priceType?: (typeof NEW_SALE_PRICE_TYPES)[number];
}

class SaleItemsRequest {
  @ApiProperty({ type: [SaleItemRequest], minItems: 1, maxItems: MAX_ITEMS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => SaleItemRequest)
  readonly items: SaleItemRequest[];
}

/**
 * Same as the old `create_sale` call. `requestKey` makes the request safe to retry: the same user
 * sending the same key again gets the first sale back instead of a second one.
 */
export class SaleCreateRequest extends SaleItemsRequest {
  @ApiProperty({
    example: '6f1c2a40-7a0e-4a63-9d0b-2b8c5f0e9a11',
    minLength: 16,
    maxLength: 128,
    description:
      'A new random value (e.g. a UUID) per sale the cashier confirms.',
  })
  @Transform(trim)
  @IsString()
  @Length(16, 128)
  readonly requestKey: string;

  @ApiProperty({ format: 'uuid', description: 'An active payment method.' })
  @IsUUID()
  readonly paymentMethodId: string;

  @ApiPropertyOptional({
    example: 50000,
    description:
      'Cash payments only; must cover the total. Ignored for other methods.',
  })
  @IsOptional()
  @IsNumber(AMOUNT)
  @Min(0)
  @Max(MAX_AMOUNT)
  readonly cashReceived?: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'A registered, active customer. A debt (Hutang) sale needs a customer.',
  })
  @IsOptional()
  @IsUUID()
  readonly customerId?: string;

  @ApiPropertyOptional({
    maxLength: 120,
    description:
      'A walk-in buyer’s name, used only when customerId is not given.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  readonly customerName?: string;
}

/** Owner only: the sale's new full list of lines (each product at most once). */
export class SaleReviseRequest extends SaleItemsRequest {}

// ---------- responses ----------

export class SaleReceiptRefResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ example: 'NT-20261210-0001' })
  readonly receiptNumber: string;
}

export class SaleListItemResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly transactionAt: Date;

  @ApiProperty({ example: 150000 })
  readonly totalAmount: number;

  @ApiProperty({ nullable: true, type: String, example: 'Cash' })
  readonly paymentMethodName: string | null;

  @ApiProperty({ enum: SALE_PAYMENT_STATUSES })
  readonly paymentStatus: SalePaymentStatus;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  readonly customerId: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Name at the time of sale.',
  })
  readonly customerName: string | null;

  @ApiProperty({ example: 3, description: 'Sum of quantities.' })
  readonly itemCount: number;

  @ApiProperty({ type: [String] })
  readonly productNames: string[];

  @ApiProperty({ type: [SaleReceiptRefResponse] })
  readonly receipts: SaleReceiptRefResponse[];
}

export class SaleFindAllResponse extends PaginationResponse {
  @ApiProperty({ type: [SaleListItemResponse] })
  readonly results: SaleListItemResponse[];
}

export class SaleItemResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'Null once the product was deleted.',
  })
  readonly productId: string | null;

  @ApiProperty({ description: 'Name at the time of sale.' })
  readonly productName: string;

  @ApiProperty()
  readonly quantity: number;

  @ApiProperty()
  readonly price: number;

  @ApiProperty()
  readonly subtotal: number;

  @ApiProperty({ enum: SALE_PRICE_TYPES })
  readonly priceType: SalePriceType;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'List price at the time of sale.',
  })
  readonly standardPrice: number | null;
}

export class SaleReceiptResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty()
  readonly receiptNumber: string;

  @ApiProperty()
  readonly status: string;

  @ApiProperty()
  readonly totalAmount: number;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly createdAt: Date;
}

export class SaleDetailResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly transactionAt: Date;

  @ApiProperty()
  readonly totalAmount: number;

  @ApiProperty({ nullable: true, type: String })
  readonly note: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  readonly paymentMethodId: string | null;

  @ApiProperty({ nullable: true, type: String })
  readonly paymentMethodName: string | null;

  @ApiProperty({ enum: SALE_PAYMENT_STATUSES })
  readonly paymentStatus: SalePaymentStatus;

  @ApiProperty({ nullable: true, type: Number })
  readonly cashReceived: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly changeAmount: number | null;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  readonly customerId: string | null;

  @ApiProperty({ nullable: true, type: String })
  readonly customerName: string | null;

  @ApiProperty({ nullable: true, type: String })
  readonly customerType: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  readonly settledAt: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly createdAt: Date;

  @ApiProperty({ type: [SaleItemResponse] })
  readonly items: SaleItemResponse[];

  @ApiProperty({ type: [SaleReceiptResponse] })
  readonly receipts: SaleReceiptResponse[];
}

export class SaleSettleResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ enum: ['paid'] })
  readonly paymentStatus: 'paid';

  @ApiProperty({ type: String, format: 'date-time' })
  readonly settledAt: Date;
}

export class SaleAnalyticsSummaryResponse {
  @ApiProperty()
  readonly totalSales: number;

  @ApiProperty()
  readonly transactionCount: number;

  @ApiProperty()
  readonly itemCount: number;

  @ApiProperty({ description: 'Lines sold without a recorded cost price.' })
  readonly missingCostItemCount: number;

  @ApiProperty()
  readonly profitAvailable: boolean;

  @ApiProperty({ nullable: true, type: Number })
  readonly totalProfit: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly marginPercent: number | null;
}

export class SaleAnalyticsProductResponse {
  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  readonly productId: string | null;

  @ApiProperty()
  readonly productName: string;

  @ApiProperty()
  readonly quantitySold: number;

  @ApiProperty()
  readonly revenue: number;

  @ApiProperty()
  readonly costAvailable: boolean;

  @ApiProperty({ nullable: true, type: Number })
  readonly averageCost: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly averageSellingPrice: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly grossProfit: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly marginPercent: number | null;

  @ApiProperty()
  readonly averageSoldPerDay: number;
}

export class SaleAnalyticsResponse {
  @ApiProperty({ type: SaleAnalyticsSummaryResponse })
  readonly summary: SaleAnalyticsSummaryResponse;

  @ApiProperty({
    type: [SaleAnalyticsProductResponse],
    description: 'Top 15 by quantity.',
  })
  readonly topProducts: SaleAnalyticsProductResponse[];
}

export class SaleProfitItemResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  readonly productId: string | null;

  @ApiProperty()
  readonly productName: string;

  @ApiProperty()
  readonly quantity: number;

  @ApiProperty()
  readonly sellingPrice: number;

  @ApiProperty()
  readonly salesTotal: number;

  @ApiProperty({ nullable: true, type: Number })
  readonly costPrice: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly costTotal: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly grossProfit: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly marginPercent: number | null;
}

export class SaleProfitResponse {
  @ApiProperty({ format: 'uuid' })
  readonly saleId: string;

  @ApiProperty()
  readonly totalRevenue: number;

  @ApiProperty()
  readonly itemCount: number;

  @ApiProperty()
  readonly costAvailable: boolean;

  @ApiProperty({ nullable: true, type: Number })
  readonly totalCost: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly grossProfit: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly marginPercent: number | null;

  @ApiProperty()
  readonly netProfitAvailable: boolean;

  @ApiProperty({ nullable: true, type: Number })
  readonly netProfit: number | null;

  @ApiProperty()
  readonly netProfitNote: string;

  @ApiProperty({ type: [SaleProfitItemResponse] })
  readonly items: SaleProfitItemResponse[];
}
