// Sets a sign-in password for one account in your LOCAL database, so you can use the restored
// accounts without knowing their real passwords. Refuses any database that is not on this computer.
//
//   npm run db:local-password                          lists the accounts
//   npm run db:local-password -- someone@example.com   asks for a new password for that account
//
// Connection settings come from .env (DB_*), like the app.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import bcrypt from 'bcryptjs';
import pg from 'pg';

const root = join(import.meta.dirname, '..', '..');
const envFile = join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const host = (process.env.DB_HOST || 'localhost').toLowerCase();
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  console.error(
    `Refusing: DB_HOST is "${host}". This script only changes a local database.`,
  );
  process.exit(1);
}

const client = new pg.Client({
  host,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
});
await client.connect();

try {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) {
    const { rows } = await client.query(
      `select u.email, coalesce(p.access_type, '-') as access_type,
              coalesce(l.name, '-') as loadout
         from auth.users u
         left join public.user_profiles p on p.user_id = u.id
         left join public.loadouts l on l.id = p.loadout_id
        where u.deleted_at is null
        order by p.access_type, u.email`,
    );
    console.table(rows);
    console.log('Then run: npm run db:local-password -- <email>');
  } else {
    const prompt = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const password = await prompt.question(
      `New local password for ${email} (6+ characters): `,
    );
    prompt.close();
    if (password.length < 6) throw new Error('Use at least 6 characters.');

    const result = await client.query(
      `update auth.users set encrypted_password = $1, updated_at = now()
        where lower(email) = $2 and deleted_at is null`,
      [await bcrypt.hash(password, 10), email],
    );
    if (result.rowCount !== 1)
      throw new Error(`No account with email ${email}.`);
    console.log(`Done. Sign in as ${email} with that password.`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await client.end();
}
