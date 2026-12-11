import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBase64,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { SimpleResponse } from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';

/** The worker prints at most 576 dots wide (72 mm at 203 dpi) and 8192 rows (receipt-print-worker.mjs). */
export const RASTER_MAX_WIDTH = 576;
export const RASTER_MAX_HEIGHT = 8192;
const RASTER_MAX_BASE64 =
  Math.ceil(((RASTER_MAX_WIDTH / 8) * RASTER_MAX_HEIGHT) / 3) * 4;

/** Money and counts far beyond any real receipt are refused: the worker lays them out in fixed columns. */
const MONEY_MAX = 1_000_000_000_000;
const QUANTITY_MAX = 1_000_000;

/**
 * No control characters: the worker writes receipt text straight to the printer, where ESC/GS bytes
 * are printer commands (cut, cash drawer, settings), and Postgres refuses \u0000 in jsonb.
 */
const NoControlChars = () =>
  // oxlint-disable-next-line no-control-regex -- matching control characters is the point
  Matches(/^[^\u0000-\u001f\u007f]*$/, {
    message: '$property must not contain control characters',
  });

export const PRINT_MODES = ['queue', 'direct', 'off'] as const;
export type PrintMode = (typeof PRINT_MODES)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
/** Blank strings become null, so a cleared field in the form clears the setting. */
const trimOrNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

export abstract class PrintingApiContract {
  abstract findPrinters(): Promise<PrinterResponse[]>;
  abstract createPrinter(
    params: PrinterRequest,
    user: AuthUser,
  ): Promise<PrinterResponse>;
  abstract updatePrinter(
    path: PrinterFindOneRequest,
    params: PrinterRequest,
    user: AuthUser,
  ): Promise<PrinterResponse>;
  abstract deletePrinter(
    path: PrinterFindOneRequest,
    user: AuthUser,
  ): Promise<SimpleResponse>;
  abstract workerConfig(): Promise<WorkerConfigResponse>;
  abstract saveWorkerConfig(
    params: WorkerConfigRequest,
    user: AuthUser,
  ): Promise<WorkerConfigResponse>;
  abstract setup(): Promise<PrintSetupResponse>;
  abstract queueJob(
    params: PrintJobRequest,
    user: AuthUser,
  ): Promise<PrintJobResponse>;
}

// ---------- requests ----------

export class PrinterFindOneRequest {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  readonly printerId: string;
}

/** Add or edit a printer: the full set of fields the settings page sends. */
export class PrinterRequest {
  @ApiProperty({ example: 'main', maxLength: 40 })
  @Transform(trim)
  @IsString()
  @NoControlChars()
  @IsNotEmpty()
  @MaxLength(40)
  readonly name: string;

  @ApiProperty({ example: '192.168.1.50', maxLength: 255 })
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/, {
    message: 'host must be an IP address or a host name',
  })
  @IsNotEmpty()
  @MaxLength(255)
  readonly host: string;

  @ApiPropertyOptional({ default: 9100, minimum: 1, maximum: 65_535 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65_535)
  readonly port?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  readonly isActive?: boolean;

  @ApiPropertyOptional({
    default: false,
    description:
      'Only an active printer can be the default; the old default is cleared.',
  })
  @IsOptional()
  @IsBoolean()
  readonly isDefault?: boolean;
}

export class WorkerConfigRequest {
  @ApiPropertyOptional({
    nullable: true,
    example: 'http://192.168.1.10:17890',
    description:
      'The worker on the shop network, for direct printing: scheme, host and port only. Leave out to keep it; empty or null clears it.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsUrl({
    protocols: ['http', 'https'],
    require_tld: false,
    require_protocol: true,
  })
  @MaxLength(500)
  readonly workerUrl?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Leave out to keep it; empty or null clears it.' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @NoControlChars()
  @MaxLength(200)
  readonly workerToken?: string | null;

  @ApiProperty({
    description: 'true: receipts go through the queue that the worker polls.',
  })
  @IsBoolean()
  readonly queueEnabled: boolean;
}

export class PrintRasterRequest {
  @ApiProperty({ maximum: RASTER_MAX_WIDTH })
  @IsInt()
  @Min(1)
  @Max(RASTER_MAX_WIDTH)
  readonly width: number;

  @ApiProperty({ maximum: RASTER_MAX_HEIGHT })
  @IsInt()
  @Min(1)
  @Max(RASTER_MAX_HEIGHT)
  readonly height: number;

  @ApiProperty({
    description: 'Base64 of the 1-bit rows: ceil(width / 8) × height bytes.',
  })
  @IsString()
  @IsBase64()
  @MaxLength(RASTER_MAX_BASE64)
  readonly data: string;
}

export class PrintReceiptItemRequest {
  @ApiProperty()
  @IsString()
  @NoControlChars()
  @IsNotEmpty()
  @MaxLength(300)
  readonly productName: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(QUANTITY_MAX)
  readonly quantity: number;

  @ApiProperty({ minimum: 0 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(MONEY_MAX)
  readonly unitPrice: number;
}

/** What `SalesReceipt.jsx` sends: the receipt text (the worker's fallback) and the drawn raster. */
export class PrintReceiptRequest {
  @ApiPropertyOptional({ enum: ['customer', 'store'] })
  @IsOptional()
  @IsIn(['customer', 'store'])
  readonly copy?: 'customer' | 'store';

  @ApiPropertyOptional({ nullable: true })
  @Transform(({ value }) => (typeof value === 'number' ? String(value) : value))
  @IsOptional()
  @IsString()
  @NoControlChars()
  @MaxLength(50)
  readonly receiptNumber?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @NoControlChars()
  @MaxLength(60)
  readonly date?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @NoControlChars()
  @MaxLength(200)
  readonly customerName?: string | null;

  @ApiProperty({ type: () => PrintReceiptItemRequest, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => PrintReceiptItemRequest)
  readonly items: PrintReceiptItemRequest[];

  @ApiProperty()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-MONEY_MAX)
  @Max(MONEY_MAX)
  readonly total: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @NoControlChars()
  @MaxLength(100)
  readonly paymentMethod?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-MONEY_MAX)
  @Max(MONEY_MAX)
  readonly cashReceived?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-MONEY_MAX)
  @Max(MONEY_MAX)
  readonly changeAmount?: number | null;

  @ApiPropertyOptional({ type: () => PrintRasterRequest })
  @IsOptional()
  @ValidateNested()
  @Type(() => PrintRasterRequest)
  readonly raster?: PrintRasterRequest;
}

export class PrintJobRequest {
  @ApiPropertyOptional({
    default: 'main',
    maxLength: 40,
    description: 'Printer name; the worker uses its own default for "main".',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @NoControlChars()
  @IsNotEmpty()
  @MaxLength(40)
  readonly printer?: string;

  @ApiProperty({ type: () => PrintReceiptRequest })
  @ValidateNested()
  @Type(() => PrintReceiptRequest)
  readonly receipt: PrintReceiptRequest;
}

// ---------- responses ----------

export class PrinterResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty()
  readonly name: string;

  @ApiProperty()
  readonly host: string;

  @ApiProperty()
  readonly port: number;

  @ApiProperty()
  readonly isActive: boolean;

  @ApiProperty()
  readonly isDefault: boolean;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Set by the worker when it finds the printer.',
  })
  readonly macAddress: string | null;

  @ApiProperty({ nullable: true, type: Date })
  readonly lastSeenAt: Date | null;

  @ApiProperty()
  readonly updatedAt: Date;
}

export class WorkerConfigResponse {
  @ApiProperty({ nullable: true, type: String })
  readonly workerUrl: string | null;

  @ApiProperty({ nullable: true, type: String })
  readonly workerToken: string | null;

  @ApiProperty()
  readonly queueEnabled: boolean;

  @ApiProperty({ nullable: true, type: Date })
  readonly updatedAt: Date | null;
}

/** How the sale screen should print. The worker address and token are only given for direct printing. */
export class PrintSetupResponse {
  @ApiProperty({
    enum: PRINT_MODES,
    description:
      '`queue`: POST /printing/jobs. `direct`: POST {workerUrl}/print with the token. `off`: browser print.',
  })
  readonly mode: PrintMode;

  @ApiProperty({ nullable: true, type: String })
  readonly workerUrl: string | null;

  @ApiProperty({ nullable: true, type: String })
  readonly workerToken: string | null;
}

export class PrintJobResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ example: 'pending' })
  readonly status: string;

  @ApiProperty()
  readonly createdAt: Date;
}
