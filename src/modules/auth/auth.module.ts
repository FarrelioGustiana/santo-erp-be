import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticationModule, type Duration } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from './auth.controller.js';
import { AUTH_THROTTLERS } from './auth.throttle.js';
import { AuthService } from './auth.service.js';
import { AuthUsersService } from './authUsers.service.js';
import { CredentialsService } from './credentials.service.js';
import { JwtAuth } from './jwtAuth.provider.js';
import { PermissionPolicy } from './permission.policy.js';
import { SequelizeRefreshTokenStore } from './refreshToken.store.js';

/**
 * Sign-in for the whole app. `AuthenticationModule` puts every route behind a bearer token
 * (`@Public()` opens one); `AuthorizationModule` then denies any route that declares no check, so
 * every handler needs `@RequirePermission()`, `@RequireOwner()`, `@RequireSignIn()` or
 * `@Public()`. The order of these two imports matters: authentication first.
 */
@Module({
  imports: [
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        accessToken: {
          key: config.getOrThrow<string>('JWT_SECRET'),
          ttl: config.get<Duration>('JWT_ACCESS_TTL') || '15m',
        },
        // validateEnv has already checked both durations' format.
        refreshToken: { ttl: config.get<Duration>('JWT_REFRESH_TTL') || '30d' },
      }),
    }),
    AuthorizationModule.forRoot(),
    // Sign-in, refresh and logout only (ThrottlerGuard on those routes): 10 per minute per IP;
    // sign-in also 20 per 15 minutes per email (auth.throttle.ts).
    ThrottlerModule.forRoot({ throttlers: AUTH_THROTTLERS }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthUsersService,
    CredentialsService,
    JwtAuth,
    PermissionPolicy,
    SequelizeRefreshTokenStore,
  ],
})
export class AuthModule {}
