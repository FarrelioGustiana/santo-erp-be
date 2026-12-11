import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  DefaultFindAllRequest,
  PaginationResponse,
} from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';
import { PERMISSION } from '../auth/permission.constant.js';
import { RECEIPT_STATUSES, type ReceiptStatus } from './receipts.entity.js';

/** Who may use receipts (old row policy): cashiers and history readers. Printing uses it too. */
export const CAN_USE_RECEIPTS = [
  PERMISSION.SALES_CREATE,
  PERMISSION.SALES_VIEW_HISTORY,
] as const;

/** numeric(12,2) in the database. */
const MAX_AMOUNT = 9_999_999_999.99;
const AMOUNT = { allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 };

export abstract class ReceiptsApiContract {
  abstract create(
    params: ReceiptCreateRequest,
    user: AuthUser,
  ): Promise<ReceiptResponse>;
  abstract findAll(
    params: ReceiptFindAllRequest,
  ): Promise<ReceiptFindAllResponse>;
  abstract findOne(path: ReceiptFindOneRequest): Promise<ReceiptResponse>;
}

// ---------- requests ----------

export class ReceiptItemRequest {
  @ApiProperty({
    format: 'uuid',
    description: 'A line of the sale (sale item id).',
  })
  @IsUUID()
  readonly saleItemId: string;

  @ApiProperty({
    example: 20000,
    description:
      'Unit price printed on the receipt; may differ from the price charged.',
  })
  @IsNumber(AMOUNT)
  @Min(0)
  @Max(MAX_AMOUNT)
  readonly receiptPrice: number;
}

/** Same as the old `create_receipt` call: every line of the sale, each once. */
export class ReceiptCreateRequest {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  readonly saleId: string;

  @ApiProperty({ type: [ReceiptItemRequest], minItems: 1, maxItems: 200 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique((item: ReceiptItemRequest) => item.saleItemId, {
    message: 'each sale line may appear only once',
  })
  @ValidateNested({ each: true })
  @Type(() => ReceiptItemRequest)
  readonly items: ReceiptItemRequest[];
}

export class ReceiptFindAllRequest extends DefaultFindAllRequest {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only the receipts of this sale.',
  })
  @IsOptional()
  @IsUUID()
  readonly saleId?: string;
}

export class ReceiptFindOneRequest {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  readonly receiptId: string;
}

// ---------- responses ----------

export class ReceiptItemResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  readonly productId: string | null;

  @ApiProperty()
  readonly productName: string;

  @ApiProperty()
  readonly quantity: number;

  @ApiProperty({ description: 'Unit price the sale charged.' })
  readonly actualUnitPrice: number;

  @ApiProperty({ description: 'Unit price printed on the receipt.' })
  readonly receiptUnitPrice: number;

  @ApiProperty({ description: 'quantity × receiptUnitPrice' })
  readonly subtotal: number;
}

export class ReceiptResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({
    example: 'K7M2Q9XH4TPA',
    description: '12 characters, unique.',
  })
  readonly receiptNumber: string;

  @ApiProperty({ format: 'uuid' })
  readonly saleId: string;

  @ApiProperty({ description: 'Sum of the receipt subtotals.' })
  readonly totalAmount: number;

  @ApiProperty({ enum: RECEIPT_STATUSES })
  readonly status: ReceiptStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly createdAt: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'When the sale happened.',
  })
  readonly transactionAt: Date;

  @ApiProperty({ nullable: true, type: String })
  readonly paymentMethodName: string | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly cashReceived: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly changeAmount: number | null;

  @ApiProperty({ nullable: true, type: String })
  readonly customerName: string | null;

  @ApiProperty({ type: [ReceiptItemResponse] })
  readonly items: ReceiptItemResponse[];
}

export class ReceiptFindAllResponse extends PaginationResponse {
  @ApiProperty({ type: [ReceiptResponse] })
  readonly results: ReceiptResponse[];
}
