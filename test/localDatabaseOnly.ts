import { existsSync } from 'node:fs';
import { join } from 'node:path';

// The e2e tests create users, loadouts and products in the database from .env (and remove them
// afterwards). Refuse to start unless that database is on this machine, so a .env pointed at the
// VPS or a managed database can never receive test rows. Set E2E_ALLOW_REMOTE_DB=true to override
// for a dedicated test database.
const envFile = join(import.meta.dirname, '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const host = (process.env.DB_HOST || 'localhost').toLowerCase();
const local = ['localhost', '127.0.0.1', '::1'].includes(host);

if (!local && process.env.E2E_ALLOW_REMOTE_DB !== 'true') {
  throw new Error(
    'e2e tests write to the database and only run against a local one (DB_HOST localhost/127.0.0.1/::1). ' +
      'Set E2E_ALLOW_REMOTE_DB=true for a dedicated remote test database.',
  );
}
