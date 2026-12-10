import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import type { AuthUser } from './auth.contract.js';
import { AuthUsersService } from './authUsers.service.js';

/**
 * `Authorization: Bearer <accessToken>` on every route that is not `@Public()`. The token only
 * proves who the caller is: the user, profile and loadout are read from the database each time,
 * so disabling an account or changing its loadout applies to the next request.
 */
@Injectable()
export class JwtAuth extends JwtBearerProvider<AuthUser> {
  constructor(
    private readonly users: AuthUsersService,
    registry: AuthenticationRegistry,
  ) {
    super(); // verifies with AuthenticationModule's accessToken options
    registry.registerProvider(this);
  }

  protected async validate({ sub }: JwtClaims): Promise<AuthUser | null> {
    if (!sub) return null;
    const user = await this.users.findById(sub);
    // A disabled account is signed out: the frontend treats the 401 as "sign in again".
    return user && !user.isDisabled ? user : null;
  }
}
