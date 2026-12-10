import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import type { SimpleResponse } from '../../common/common.contract.js';
import type { AccessType, PermissionKey } from './permission.constant.js';

/**
 * The signed-in user, loaded from the database on every request (never from token claims), so a
 * disabled account or a changed loadout takes effect at once.
 */
export interface AuthUser {
  id: string;
  email: string | null;
  accessType: AccessType;
  loadoutId: string | null;
  loadoutName: string | null;
  isDisabled: boolean;
  /** The keys of the user's loadout. Owners and superadmins pass every check regardless. */
  loadoutPermissions: PermissionKey[];
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthUser;
  }
}

export abstract class AuthApiContract {
  abstract login(params: LoginRequest): Promise<AuthTokenResponse>;
  abstract refresh(params: RefreshTokenRequest): Promise<AuthTokenResponse>;
  abstract logout(params: RefreshTokenRequest): Promise<SimpleResponse>;
  abstract me(user: AuthUser): Promise<MeResponse>;
}

export class LoginRequest {
  @ApiProperty({ example: 'owner@example.com' })
  @IsEmail()
  @MaxLength(255)
  readonly email: string;

  @ApiProperty({ example: 'secret123', format: 'password' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  readonly password: string;
}

export class RefreshTokenRequest {
  @ApiProperty({
    description: 'The refresh token from login or the last refresh.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  readonly refreshToken: string;
}

export class AuthTokenResponse {
  @ApiProperty({
    description: 'Send as `Authorization: Bearer <accessToken>`.',
  })
  readonly accessToken: string;

  @ApiProperty({
    example: 900,
    description: 'Seconds until the access token expires.',
  })
  readonly expiresIn: number;

  @ApiProperty({
    description:
      'Single use: exchange it at /auth/refresh before the access token expires.',
  })
  readonly refreshToken: string;
}

/** What `get_my_profile()` + `get_my_permissions()` gave the old frontend, in one call. */
export class MeResponse {
  @ApiProperty({ format: 'uuid' })
  readonly userId: string;

  @ApiProperty({ nullable: true, type: String, example: 'owner@example.com' })
  readonly email: string | null;

  @ApiProperty({ enum: ['superadmin', 'owner', 'employee'] })
  readonly accessType: AccessType;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  readonly loadoutId: string | null;

  @ApiProperty({ nullable: true, type: String, example: 'Karyawan' })
  readonly loadoutName: string | null;

  @ApiProperty()
  readonly isDisabled: boolean;

  @ApiProperty({ description: 'Whether the app may be used on a phone.' })
  readonly mobileAllowed: boolean;

  @ApiProperty({
    type: [String],
    example: ['products.view', 'sales.create'],
    description:
      'Permission keys for showing and hiding UI. Owners get the whole catalog.',
  })
  readonly permissions: string[];
}
