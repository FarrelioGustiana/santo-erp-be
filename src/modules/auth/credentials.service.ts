import { Injectable, Logger } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import bcrypt from 'bcryptjs';
import { AuthUsersService } from './authUsers.service.js';

const isBcrypt = (hash: string): boolean => /^\$2[aby]\$\d{2}\$/.test(hash);

/**
 * Checks an email and password. Accounts imported from Supabase carry bcrypt hashes; new hashes
 * are scrypt (`PasswordHasher`). A bcrypt hash is replaced with scrypt the first time its
 * password is proven, so the old format fades out as people sign in.
 *
 * Every path takes about as long as a scrypt check, so the response time does not reveal whether
 * an email exists or which hash format its account has.
 */
@Injectable()
export class CredentialsService {
  private readonly logger = new Logger(CredentialsService.name);

  constructor(
    private readonly users: AuthUsersService,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  /** The user id, or null when the email or the password is wrong. */
  async verify(email: string, password: string): Promise<string | null> {
    const found = await this.users.findCredentials(email);
    const hash = found?.passwordHash;

    if (found && hash && isBcrypt(hash)) {
      // The dummy scrypt check runs alongside so this path is not faster than an unknown email.
      const [valid] = await Promise.all([
        bcrypt.compare(password, hash),
        this.passwordHasher.verify(password, undefined),
      ]);
      if (!valid) return null;
      await this.rehash(found.userId, password);
      return found.userId;
    }

    // With no account (or no hash) this checks a dummy hash and answers false.
    const valid = await this.passwordHasher.verify(password, hash);
    if (!valid || !found || !hash) return null;

    if (this.passwordHasher.needsRehash(hash)) {
      await this.rehash(found.userId, password);
    }
    return found.userId;
  }

  private async rehash(userId: string, password: string): Promise<void> {
    try {
      await this.users.updatePasswordHash(
        userId,
        await this.passwordHasher.hash(password),
      );
    } catch (error) {
      // The sign-in already succeeded; the upgrade is retried next time.
      this.logger.warn('Could not upgrade the password hash', {
        userId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
