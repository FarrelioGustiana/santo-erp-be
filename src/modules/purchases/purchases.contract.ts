import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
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

/** numeric(12,2) in the database. */
const MAX_AMOUNT = 9_999_999_999.99;
const MAX_QUANTITY = 1_000_000;
const MAX_ITEMS = 200;
const AMOUNT = { allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export abstract class PurchasesApiContract {
  abstract create(
    params: PurchaseCreateRequest,
    user: AuthUser,
  ): Promise<PurchaseResponse>;
  abstract findAll(
    params: PurchaseFindAllRequest,
  ): Promise<PurchaseFindAllResponse>;
  abstract findOne(path: PurchaseFindOneRequest): Promise<PurchaseResponse>;
}

// ---------- requests ----------

export class PurchaseItemRequest {
  @ApiProperty({ format: 'uuid', description: 'An active product.' })
  @IsUUID()
  readonly productId: string;

  @ApiProperty({ example: 10, minimum: 1, maximum: MAX_QUANTITY })
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  readonly quantity: number;

  @ApiProperty({ example: 15000, description: 'Unit price paid.' })
  @IsNumber(AMOUNT)
  @Min(0)
  @Max(MAX_AMOUNT)
  readonly price: number;
}

/**
 * Change a product's cost price together with the purchase (needs `products.manage_cost`).
 * `expectedBuyPrice` is the cost the screen showed: if someone changed it meanwhile, nothing is saved.
 */
export class PurchaseCostUpdateRequest {
  @ApiProperty({
    format: 'uuid',
    description: 'Must be one of the purchased products.',
  })
  @IsUUID()
  readonly productId: string;

  @ApiProperty({ example: 14000 })
  @IsNumber(AMOUNT)
  @Min(0)
  @Max(MAX_AMOUNT)
  readonly expectedBuyPrice: number;

  @ApiProperty({ example: 15000 })
  @IsNumber(AMOUNT)
  @Min(0)
  @Max(MAX_AMOUNT)
  readonly newBuyPrice: number;
}

/**
 * Same as the old `create_purchase` call: stock goes up and a stock movement is written per line.
 * The same user sending the same `requestKey` again gets the first purchase back.
 */
export class PurchaseCreateRequest {
  @ApiProperty({
    minLength: 16,
    maxLength: 128,
    description: 'A new random value per purchase.',
  })
  @Transform(trim)
  @IsString()
  @Length(16, 128)
  readonly requestKey: string;

  @ApiProperty({
    type: [PurchaseItemRequest],
    minItems: 1,
    maxItems: MAX_ITEMS,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => PurchaseItemRequest)
  readonly items: PurchaseItemRequest[];

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Also the note of the stock movements.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  readonly note?: string;

  @ApiPropertyOptional({
    example: '2026-12-10T09:30:00+07:00',
    description:
      'When the goods came in, with a time-zone offset. Default: now.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/(Z|[+-]\d{2}:\d{2})$/, {
    message: 'transactionAt needs a time-zone offset',
  })
  readonly transactionAt?: string;

  @ApiPropertyOptional({
    type: [PurchaseCostUpdateRequest],
    maxItems: MAX_ITEMS,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ITEMS)
  @ArrayUnique((item: PurchaseCostUpdateRequest) => item.productId, {
    message: 'each product may have one cost change',
  })
  @ValidateNested({ each: true })
  @Type(() => PurchaseCostUpdateRequest)
  readonly costUpdates?: PurchaseCostUpdateRequest[];
}

export class PurchaseFindAllRequest extends DefaultFindAllRequest {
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

export class PurchaseFindOneRequest {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  readonly purchaseId: string;
}

// ---------- responses ----------

export class PurchaseItemResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  readonly productId: string | null;

  @ApiProperty({ description: 'Name at the time of purchase.' })
  readonly productName: string;

  @ApiProperty()
  readonly quantity: number;

  @ApiProperty()
  readonly price: number;

  @ApiProperty()
  readonly subtotal: number;
}

export class PurchaseResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly transactionAt: Date;

  @ApiProperty()
  readonly totalAmount: number;

  @ApiProperty({ nullable: true, type: String })
  readonly note: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly createdAt: Date;

  @ApiProperty({ description: 'Sum of quantities.' })
  readonly itemCount: number;

  @ApiProperty({ type: [PurchaseItemResponse] })
  readonly items: PurchaseItemResponse[];
}

export class PurchaseFindAllResponse extends PaginationResponse {
  @ApiProperty({ type: [PurchaseResponse] })
  readonly results: PurchaseResponse[];
}
