import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import {
  ApiForbiddenResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiOkEnvelope } from '../../common/apiEnvelope.decorator.js';
import { ErrorResponse, SimpleResponse } from '../../common/common.contract.js';
import {
  AuthApiContract,
  AuthTokenResponse,
  type AuthUser,
  LoginRequest,
  MeResponse,
  RefreshTokenRequest,
} from './auth.contract.js';
import { AuthService } from './auth.service.js';
import { RequireSignIn } from './permission.policy.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthController implements AuthApiContract {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @UseGuards(ThrottlerGuard)
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign in with email and password' })
  @ApiOkEnvelope(AuthTokenResponse)
  @ApiUnauthorizedResponse({
    type: ErrorResponse,
    description: 'invalid_credentials',
  })
  @ApiForbiddenResponse({
    type: ErrorResponse,
    description: 'account_disabled',
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponse,
    description: 'More than 10 tries a minute from one IP, or 20 per 15 minutes for one email (clears after 15 minutes).',
  })
  login(@Body() params: LoginRequest): Promise<AuthTokenResponse> {
    return this.authService.login(params);
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ account: true })
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Exchange a refresh token for a new token pair' })
  @ApiOkEnvelope(AuthTokenResponse)
  @ApiUnauthorizedResponse({
    type: ErrorResponse,
    description:
      'Unknown, expired or already used refresh token: sign in again.',
  })
  @ApiTooManyRequestsResponse({ type: ErrorResponse })
  refresh(@Body() params: RefreshTokenRequest): Promise<AuthTokenResponse> {
    return this.authService.refresh(params.refreshToken);
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ account: true })
  @Post('logout')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Sign out this device',
    description:
      'Revokes the refresh token. The access token stays valid until it expires (JWT_ACCESS_TTL).',
  })
  @ApiOkEnvelope(SimpleResponse)
  async logout(@Body() params: RefreshTokenRequest): Promise<SimpleResponse> {
    await this.authService.logout(params.refreshToken);
    return { isSuccess: true };
  }

  @RequireSignIn()
  @Get('me')
  @ApiOperation({ summary: 'The signed-in user, profile and permission keys' })
  @ApiOkEnvelope(MeResponse)
  me(@CurrentUser() user: AuthUser): Promise<MeResponse> {
    return this.authService.me(user);
  }
}
