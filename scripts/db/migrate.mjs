// Applies db/migrations/*.sql in name order, each in its own transaction, and records it in
// public.schema_migrations so it never runs twice. Run with `npm run db:migrate`.
//
// Connection settings come from the same DB_* variables the app uses (.env, or the environment).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const root = join(import.meta.dirname, '..', '..');
const envFile = join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const migrationsDir = join(root, 'db', 'migrations');
const files = readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort();

const client = new pg.Client({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  ssl:
    process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
});

await client.connect();

// The migrations build on the restored Supabase schema. On a fresh, empty database (a new VPS
// before its data is loaded) stop without writing anything, so the restore can still run.
const { rows: loaded } = await client.query(
  "select to_regclass('public.products') is not null and to_regclass('auth.users') is not null as ok",
);
if (!loaded[0].ok) {
  console.error(
    `Database ${process.env.DB_NAME} has no shop data yet (public.products / auth.users missing). ` +
      'Load the backup first (deploy/README.md, "Load the data"); no migration was run.',
  );
  await client.end();
  process.exit(1);
}
// One runner at a time: a second run waits here, then finds the migrations already applied.
await client.query('select pg_advisory_lock(20261210)');
try {
  await client.query(`create table if not exists public.schema_migrations (
    version text primary key,
    applied_at timestamptz not null default now()
  )`);
  const { rows } = await client.query(
    'select version from public.schema_migrations',
  );
  const applied = new Set(rows.map((row) => row.version));
  const pending = files.filter((name) => !applied.has(name));

  if (pending.length === 0) {
    console.log(
      `Database ${process.env.DB_NAME} is up to date (${files.length} migrations).`,
    );
  }

  for (const name of pending) {
    const sql = readFileSync(join(migrationsDir, name), 'utf8');
    await client.query('begin');
    try {
      await client.query(sql);
      await client.query(
        'insert into public.schema_migrations (version) values ($1)',
        [name],
      );
      await client.query('commit');
      console.log(`applied ${name}`);
    } catch (error) {
      await client.query('rollback');
      console.error(`failed ${name}: ${error.message}`);
      process.exitCode = 1;
      break;
    }
  }
} finally {
  await client.end();
}
