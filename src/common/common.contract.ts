import { ApiProperty } from '@nestjs/swagger';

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
