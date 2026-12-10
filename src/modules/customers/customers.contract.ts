import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import {
  DefaultFindAllRequest,
  PaginationResponse,
} from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';
import { CUSTOMER_TYPES, type CustomerType } from './customers.entity.js';

export const CUSTOMER_STATUSES = ['active', 'inactive', 'all'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export abstract class CustomersApiContract {
  abstract findAll(
    params: CustomerFindAllRequest,
  ): Promise<CustomerFindAllResponse>;
  abstract findOne(path: CustomerFindOneRequest): Promise<CustomerResponse>;
  abstract create(
    params: CustomerCreateRequest,
    user: AuthUser,
  ): Promise<CustomerResponse>;
  abstract update(
    path: CustomerFindOneRequest,
    params: CustomerUpdateRequest,
  ): Promise<CustomerResponse>;
  abstract activate(path: CustomerFindOneRequest): Promise<CustomerResponse>;
  abstract deactivate(path: CustomerFindOneRequest): Promise<CustomerResponse>;
}

export class CustomerFindAllRequest extends DefaultFindAllRequest {
  @ApiPropertyOptional({
    enum: CUSTOMER_STATUSES,
    default: 'all',
    description:
      'The sale screen asks for `active`; the customer list shows `all`, active first.',
  })
  @IsOptional()
  @IsIn(CUSTOMER_STATUSES)
  readonly status?: CustomerStatus;

  @ApiPropertyOptional({ enum: CUSTOMER_TYPES })
  @IsOptional()
  @IsIn(CUSTOMER_TYPES)
  readonly customerType?: CustomerType;
}

export class CustomerFindOneRequest {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  readonly customerId: string;
}

/** Text fields are trimmed; an empty phone, address or note is stored as null. */
export class CustomerCreateRequest {
  @ApiProperty({ example: 'Bengkel Maju Jaya', maxLength: 120 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  readonly name: string;

  @ApiPropertyOptional({ enum: CUSTOMER_TYPES, default: 'umum' })
  @IsOptional()
  @IsIn(CUSTOMER_TYPES)
  readonly customerType?: CustomerType;

  @ApiPropertyOptional({ example: '0812-3456-7890', maxLength: 40 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  readonly phone?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  readonly address?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  readonly notes?: string;
}

/** A full replacement: fields left out are cleared (type falls back to `umum`). */
export class CustomerUpdateRequest extends CustomerCreateRequest {}

export class CustomerResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ example: 'Bengkel Maju Jaya' })
  readonly name: string;

  @ApiProperty({ enum: CUSTOMER_TYPES })
  readonly customerType: CustomerType;

  @ApiProperty({ nullable: true, type: String })
  readonly phone: string | null;

  @ApiProperty({ nullable: true, type: String })
  readonly address: string | null;

  @ApiProperty({ nullable: true, type: String })
  readonly notes: string | null;

  @ApiProperty()
  readonly isActive: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly updatedAt: Date;
}

export class CustomerFindAllResponse extends PaginationResponse {
  @ApiProperty({ type: [CustomerResponse] })
  readonly results: CustomerResponse[];
}
