import {
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { TokenService } from '@nestjs/authentication';
import type {
  AuthTokenResponse,
  AuthUser,
  LoginRequest,
  MeResponse,
} from './auth.contract.js';
import { AuthUsersService } from './authUsers.service.js';
import { CredentialsService } from './credentials.service.js';
import { PERMISSION } from './permission.constant.js';
import { hasPermission } from './permission.policy.js';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly credentials: CredentialsService,
    private readonly users: AuthUsersService,
    private readonly tokens: TokenService,
  ) {}

  async login({ email, password }: LoginRequest): Promise<AuthTokenResponse> {
    const userId = await this.credentials.verify(email, password);
    if (!userId) {
      // Same answer for an unknown email and a wrong password.
      throw new UnauthorizedException({
        code: 'invalid_credentials',
        message: 'Invalid email or password',
      });
    }

    await this.users.ensureProfile(userId);
    const user = await this.users.findById(userId);
    if (!user) {
      throw new UnauthorizedException({
        code: 'invalid_credentials',
        message: 'Invalid email or password',
      });
    }
    if (user.isDisabled) {
      // Only reached with the right password, so it reveals nothing to a guesser.
      throw new ForbiddenException({
        code: 'account_disabled',
        message: 'This account has been disabled',
      });
    }

    this.logger.log('Signed in', { userId });
    return this.tokens.issue(userId, { method: 'password' });
  }

  /**
   * A new pair; an unknown, expired or reused token is a 401 (reuse also revokes the family).
   * The account is checked again first: a disabled, banned or deleted user gets a 401 and the
   * token is left unspent, so they cannot keep minting access tokens.
   */
  refresh(refreshToken: string): Promise<AuthTokenResponse> {
    return this.tokens.refresh(refreshToken, {
      claims: async (current, userId) => {
        const user = await this.users.findById(userId);
        if (!user || user.isDisabled) {
          throw new UnauthorizedException({
            code: 'account_unavailable',
            message: 'Sign in again',
          });
        }
        return current;
      },
    });
  }

  /** Signs out this device. Unknown tokens get the same answer. */
  async logout(refreshToken: string): Promise<void> {
    await this.tokens.revoke(refreshToken);
  }

  /** Mirrors `get_my_profile()` and `get_my_permissions()`. */
  async me(user: AuthUser): Promise<MeResponse> {
    // get_my_permissions: anyone with loadouts.manage (owners included) sees the whole catalog.
    const permissions = hasPermission(user, PERMISSION.LOADOUTS_MANAGE)
      ? await this.users.permissionCatalog()
      : user.loadoutPermissions;

    return {
      userId: user.id,
      email: user.email,
      accessType: user.accessType,
      loadoutId: user.loadoutId,
      loadoutName: user.loadoutName,
      isDisabled: user.isDisabled,
      // get_my_profile: owner, or a loadout with device.mobile (superadmin is not included there).
      mobileAllowed:
        user.accessType === 'owner' ||
        user.loadoutPermissions.includes(PERMISSION.DEVICE_MOBILE),
      permissions,
    };
  }
}
