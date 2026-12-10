import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const DEFAULT_LIMIT = 25;
export const MAX_LIMIT = 100;
export const MAX_OFFSET = 1_000_000;

/** Query base for list endpoints: `?search=&limit=&offset=`. Extend it per feature. */
export class DefaultFindAllRequest {
  @ApiPropertyOptional({ description: 'Free-text search.', maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  readonly search?: string;

  @ApiPropertyOptional({
    default: DEFAULT_LIMIT,
    minimum: 1,
    maximum: MAX_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_LIMIT)
  readonly limit?: number;

  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: MAX_OFFSET })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_OFFSET) // also stops values like 1e300, which pass IsInt but overflow Postgres bigint
  readonly offset?: number;
}

/** Paging fields of every list payload; `results` is added per feature. */
export class PaginationResponse {
  @ApiProperty({
    example: 120,
    description: 'Rows matching the filters, all pages.',
  })
  readonly count: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0,
    description: 'Offset of the previous page, or null on the first page.',
  })
  readonly prev: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 50,
    description: 'Offset of the next page, or null on the last page.',
  })
  readonly next: number | null;
}

/** Success envelope produced by `core/output.interceptor.ts`. */
export class BaseResponse<T = unknown> {
  @ApiProperty({ example: 'success' })
  readonly code: string;

  @ApiProperty({ example: '' })
  readonly message: string;

  @ApiProperty({ type: Object })
  readonly payload: T;
}

/** Error envelope produced by `core/output.filter.ts`. */
export class ErrorResponse {
  @ApiProperty({ example: 'not_found' })
  readonly code: string;

  @ApiProperty({ example: 'Product not found' })
  readonly message: string;

  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      'Details. For validation errors: `[{ field, messages }]`; otherwise usually empty.',
  })
  readonly errors: unknown[];
}

/** Payload for actions that return nothing else (delete, toggle, …). */
export class SimpleResponse {
  @ApiProperty({ example: true })
  readonly isSuccess: boolean;
}
