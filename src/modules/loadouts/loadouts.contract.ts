import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import type { AuthUser } from '../auth/auth.contract.js';
import { PERMISSION, type PermissionKey } from '../auth/permission.constant.js';

const PERMISSION_KEYS = Object.values(PERMISSION);

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export abstract class LoadoutsApiContract {
  abstract findAll(): Promise<LoadoutResponse[]>;
  abstract permissions(): Promise<PermissionResponse[]>;
  abstract findOne(path: LoadoutFindOneRequest): Promise<LoadoutResponse>;
  abstract create(
    params: LoadoutCreateRequest,
    user: AuthUser,
  ): Promise<LoadoutResponse>;
  abstract replacePermissions(
    path: LoadoutFindOneRequest,
    params: LoadoutPermissionsRequest,
    user: AuthUser,
  ): Promise<LoadoutResponse>;
  abstract delete(
    path: LoadoutFindOneRequest,
    user: AuthUser,
  ): Promise<{ isSuccess: boolean }>;
}

// ---------- requests ----------

export class LoadoutFindOneRequest {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  readonly loadoutId: string;
}

export class LoadoutPermissionsRequest {
  @ApiProperty({
    enum: PERMISSION_KEYS,
    isArray: true,
    description: 'The full new set; an empty list removes every right.',
  })
  @IsArray()
  @ArrayMaxSize(PERMISSION_KEYS.length)
  @ArrayUnique()
  @IsIn(PERMISSION_KEYS, { each: true })
  readonly permissionKeys: PermissionKey[];
}

export class LoadoutCreateRequest extends LoadoutPermissionsRequest {
  @ApiProperty({
    example: 'Kasir sore',
    maxLength: 80,
    description: 'Unique, case-insensitive.',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  readonly name: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  readonly description?: string;
}

// ---------- responses ----------

export class LoadoutResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ example: 'Karyawan' })
  readonly name: string;

  @ApiProperty({ nullable: true, type: String })
  readonly description: string | null;

  @ApiProperty({ description: 'Owner and Karyawan come with the system.' })
  readonly isSystem: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly createdAt: Date;

  @ApiProperty({ description: 'Accounts using this loadout.' })
  readonly userCount: number;

  @ApiProperty({ enum: PERMISSION_KEYS, isArray: true })
  readonly permissionKeys: string[];
}

export class PermissionResponse {
  @ApiProperty({ example: 'sales.create' })
  readonly key: string;

  @ApiProperty({ example: 'sales' })
  readonly category: string;

  @ApiProperty({ example: 'Membuat penjualan' })
  readonly label: string;

  @ApiProperty()
  readonly sortOrder: number;
}
