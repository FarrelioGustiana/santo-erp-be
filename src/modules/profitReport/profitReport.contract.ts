import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, Matches } from 'class-validator';
import {
  DefaultFindAllRequest,
  PaginationResponse,
} from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';
import {
  PROFIT_REPORT_SORTS,
  PROFIT_REPORT_STATUSES,
  type ProfitReportSort,
  type ProfitReportStatus,
} from './profitReport.entity.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export abstract class ProfitReportApiContract {
  abstract findAll(
    params: ProfitReportRequest,
    user: AuthUser,
  ): Promise<ProfitReportResponse>;
}

/** The old report screen's filters, now applied in SQL instead of on every row in the browser. */
export class ProfitReportRequest extends DefaultFindAllRequest {
  @ApiProperty({
    example: '2026-12-01',
    description: 'First day, Asia/Jakarta.',
  })
  @Matches(DAY, { message: 'from must be YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  readonly from: string;

  @ApiProperty({ example: '2026-12-10', description: 'Last day, included.' })
  @Matches(DAY, { message: 'to must be YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  readonly to: string;

  @ApiPropertyOptional({
    enum: PROFIT_REPORT_STATUSES,
    default: 'all',
    description:
      'available: cost known; missing: cost unknown; deleted: product deleted since.',
  })
  @IsOptional()
  @IsIn(PROFIT_REPORT_STATUSES)
  readonly status?: ProfitReportStatus;

  @ApiPropertyOptional({ enum: PROFIT_REPORT_SORTS, default: 'profit-desc' })
  @IsOptional()
  @IsIn(PROFIT_REPORT_SORTS)
  readonly sort?: ProfitReportSort;
}

export class ProfitReportItemResponse {
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'Null: product deleted.',
  })
  readonly productId: string | null;

  @ApiProperty({ description: 'Name at the time of sale.' })
  readonly productName: string;

  @ApiProperty()
  readonly quantitySold: number;

  @ApiProperty()
  readonly revenue: number;

  @ApiProperty({ nullable: true, type: Number })
  readonly costAmount: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly grossProfit: number | null;

  @ApiProperty({ nullable: true, type: Number })
  readonly marginPercent: number | null;

  @ApiProperty({
    description: 'False when a line was sold without a recorded cost price.',
  })
  readonly costAvailable: boolean;
}

/** Totals over the whole period (not only the filtered page), as the old screen showed them. */
export class ProfitReportSummaryResponse {
  @ApiProperty()
  readonly productCount: number;

  @ApiProperty()
  readonly allRevenue: number;

  @ApiProperty({ description: 'Revenue of products whose cost is known.' })
  readonly completeRevenue: number;

  @ApiProperty({
    description: 'Revenue of products sold without a known cost.',
  })
  readonly incompleteRevenue: number;

  @ApiProperty({ description: 'Over products whose cost is known.' })
  readonly grossProfit: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'grossProfit / completeRevenue × 100',
  })
  readonly marginPercent: number | null;

  @ApiProperty()
  readonly incompleteProductCount: number;
}

export class ProfitReportResponse extends PaginationResponse {
  @ApiProperty({ type: ProfitReportSummaryResponse })
  readonly summary: ProfitReportSummaryResponse;

  @ApiProperty({ type: [ProfitReportItemResponse] })
  readonly results: ProfitReportItemResponse[];
}
