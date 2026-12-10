import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import type { AuthUser } from '../auth/auth.contract.js';
import type { UserAccessType } from './users.entity.js';

/** The old Edge Functions accepted 6 characters; kept so staff habits keep working (see STATUS). */
export const MIN_PASSWORD_LENGTH = 6;
const MAX_PASSWORD_LENGTH = 128;

export abstract class UsersApiContract {
  abstract findAll(user: AuthUser): Promise<UserAccountResponse[]>;
  abstract create(
    params: UserCreateRequest,
    user: AuthUser,
  ): Promise<UserAccountResponse>;
  abstract setPassword(
    path: UserFindOneRequest,
    params: UserPasswordRequest,
    user: AuthUser,
  ): Promise<{ isSuccess: boolean }>;
  abstract disable(
    path: UserFindOneRequest,
    user: AuthUser,
  ): Promise<UserAccountResponse>;
  abstract enable(
    path: UserFindOneRequest,
    user: AuthUser,
  ): Promise<UserAccountResponse>;
  abstract setLoadout(
    path: UserFindOneRequest,
    params: UserLoadoutRequest,
    user: AuthUser,
  ): Promise<UserAccountResponse>;
}

// ---------- requests ----------

export class UserFindOneRequest {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  readonly userId: string;
}

/** Replaces the old `create-user` Edge Function: a new employee on the Karyawan loadout. */
export class UserCreateRequest {
  @ApiProperty({ example: 'kasir2@example.com', maxLength: 254 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  readonly email: string;

  @ApiProperty({
    minLength: MIN_PASSWORD_LENGTH,
    maxLength: MAX_PASSWORD_LENGTH,
  })
  @IsString()
  @Length(MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH)
  readonly password: string;
}

/** Replaces the old `reset-password` Edge Function. */
export class UserPasswordRequest {
  @ApiProperty({
    minLength: MIN_PASSWORD_LENGTH,
    maxLength: MAX_PASSWORD_LENGTH,
  })
  @IsString()
  @Length(MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH)
  readonly newPassword: string;
}

export class UserLoadoutRequest {
  @ApiProperty({ format: 'uuid', description: 'Any loadout except Owner.' })
  @IsUUID()
  readonly loadoutId: string;
}

// ---------- responses ----------

export class UserAccountResponse {
  @ApiProperty({ format: 'uuid' })
  readonly id: string;

  @ApiProperty({ nullable: true, type: String })
  readonly email: string | null;

  @ApiProperty({
    nullable: true,
    enum: ['superadmin', 'owner', 'employee'],
    description: 'Null: the account was never set up (no profile yet).',
  })
  readonly accessType: UserAccessType | null;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  readonly loadoutId: string | null;

  @ApiProperty({
    example: 'Karyawan',
    description: '"Belum diatur" when not set up.',
  })
  readonly loadoutName: string;

  @ApiProperty()
  readonly isDisabled: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly createdAt: Date;
}
