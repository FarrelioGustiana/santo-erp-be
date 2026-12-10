import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import type { SimpleResponse } from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';

export const PAYMENT_METHOD_STATUSES = ['active', 'all'] as const;
export type PaymentMethodStatus = (typeof PAYMENT_METHOD_STATUSES)[number];

export abstract class PaymentMethodsApiContract {
  abstract findAll(
    params: PaymentMethodFindAllRequest,
    user: AuthUser,
  ): Promise<PaymentMethodResponse[]>;
  abstract create(
    params: PaymentMethodNameRequest,
    user: AuthUser,
  ): Promise<PaymentMethodResponse>;
  abstract rename(
    path: PaymentMethodFindOneRequest,
    params: PaymentMethodNameRequest,
    user: AuthUser,
  ): Promise<PaymentMethodResponse>;
  abstract activate(
    path: PaymentMethodFindOneRequest,
    user: AuthUser,
  ): Promise<PaymentMethodResponse>;
  abstract deactivate(
    path: PaymentMethodFindOneRequest,
    user: AuthUser,
  ): Promise<PaymentMethodResponse>;
  abstract delete(
    path: PaymentMethodFindOneRequest,
    user: AuthUser,
  ): Promise<SimpleResponse>;
}

export class PaymentMethodFindAllRequest {
  @ApiPropertyOptional({
    enum: PAYMENT_METHOD_STATUSES,
    default: 'active',
    description:
      '`all` includes inactive methods and needs `users.manage`; others always get active ones.',
  })
  @IsOptional()
  @IsIn(PAYMENT_METHOD_STATUSES)
  readonly status?: PaymentMethodStatus;
}

export class PaymentMethodFindOneRequest {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  readonly paymentMethodId: string;
}

/** The database trims and collapses spaces, then requires 1–80 characters. */
export class PaymentMethodNameRequest {
  @ApiProperty({ example: 'Transfer BCA', maxLength: 80 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  readonly name: string;
}

export class PaymentMethodResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ example: 'Transfer BCA' })
  readonly name: string;

  @ApiProperty()
  readonly isActive: boolean;

  @ApiProperty({ description: 'Cash and QRIS: cannot be renamed or deleted.' })
  readonly isSystem: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly updatedAt: Date;
}
