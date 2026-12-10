import { PasswordHasher } from '@nestjs/authentication';
import bcrypt from 'bcryptjs';
import type {
  AuthUsersService,
  StoredCredentials,
} from './authUsers.service.js';
import { CredentialsService } from './credentials.service.js';

const USER_ID = '00000000-0000-4000-8000-000000000001';

function setup(stored: StoredCredentials | null) {
  const users = {
    findCredentials: vi.fn().mockResolvedValue(stored),
    updatePasswordHash: vi.fn().mockResolvedValue(undefined),
  };
  const hasher = new PasswordHasher({ logN: 10 }); // cheap for tests
  const service = new CredentialsService(
    users as unknown as AuthUsersService,
    hasher,
  );
  return { service, users, hasher };
}

describe('CredentialsService.verify', () => {
  it('accepts a bcrypt hash imported from Supabase and upgrades it to scrypt', async () => {
    const passwordHash = await bcrypt.hash('right-password', 4);
    const { service, users } = setup({ userId: USER_ID, passwordHash });

    await expect(
      service.verify('a@example.test', 'right-password'),
    ).resolves.toBe(USER_ID);
    expect(users.updatePasswordHash).toHaveBeenCalledWith(
      USER_ID,
      expect.stringMatching(/^\$scrypt\$/),
    );
  });

  it('rejects a wrong password against a bcrypt hash and leaves the hash alone', async () => {
    const passwordHash = await bcrypt.hash('right-password', 4);
    const { service, users } = setup({ userId: USER_ID, passwordHash });

    await expect(
      service.verify('a@example.test', 'wrong-password'),
    ).resolves.toBeNull();
    expect(users.updatePasswordHash).not.toHaveBeenCalled();
  });

  it('accepts a scrypt hash without rewriting it', async () => {
    const hasher = new PasswordHasher({ logN: 10 });
    const passwordHash = await hasher.hash('right-password');
    const { service, users } = setup({ userId: USER_ID, passwordHash });

    await expect(
      service.verify('a@example.test', 'right-password'),
    ).resolves.toBe(USER_ID);
    await expect(
      service.verify('a@example.test', 'wrong-password'),
    ).resolves.toBeNull();
    expect(users.updatePasswordHash).not.toHaveBeenCalled();
  });

  it('answers null for an unknown email after checking a dummy hash', async () => {
    const { service, hasher } = setup(null);
    const verify = vi.spyOn(hasher, 'verify');

    await expect(
      service.verify('nobody@example.test', 'anything'),
    ).resolves.toBeNull();
    expect(verify).toHaveBeenCalledWith('anything', undefined);
  });

  it('answers null for an account without a password', async () => {
    const { service } = setup({ userId: USER_ID, passwordHash: undefined });

    await expect(
      service.verify('a@example.test', 'anything'),
    ).resolves.toBeNull();
  });

  it('still signs in when the hash upgrade fails', async () => {
    const passwordHash = await bcrypt.hash('right-password', 4);
    const { service, users } = setup({ userId: USER_ID, passwordHash });
    users.updatePasswordHash.mockRejectedValue(new Error('database down'));

    await expect(
      service.verify('a@example.test', 'right-password'),
    ).resolves.toBe(USER_ID);
  });
});
