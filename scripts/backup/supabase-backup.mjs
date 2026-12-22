// Takes a fresh backup of the live Supabase database, in the two files the restore scripts need:
// full-database.dump and 00-row-counts.txt. Run with `npm run db:backup-supabase`.
//
// It only reads from Supabase. The dump and the row counts come from the same database snapshot,
// so they match even while the shop keeps selling. The files hold password hashes and all
// business data: they are written outside both git repos and must stay private.
//
// Product photos are not part of a database backup.
import { spawn } from 'node:child_process';
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import pg from 'pg';

const root = join(import.meta.dirname, '..', '..');
const countsSql = readFileSync(
  join(root, 'scripts', 'local-restore', '02-row-counts.sql'),
  'utf8',
);

// Where to connect. The connection string is not secret without its password; the password is
// typed in (hidden) and handed to pg_dump through the environment, never on a command line.
// SUPABASE_DB_URL / SUPABASE_DB_PASSWORD skip the questions.
let url = process.env.SUPABASE_DB_URL;
if (!url) {
  const prompt = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  console.log(
    'In Supabase: project > Connect > "Session pooler". Copy the connection string.',
  );
  console.log(
    'Leave [YOUR-PASSWORD] in it as it is; the password is asked separately.',
  );
  url = await prompt.question('Connection string: ');
  prompt.close();
}
const match =
  /^postgres(?:ql)?:\/\/([^:@/]+)(?::.*)?@([^:/@]+):(\d+)\/([^?\s]+)/.exec(
    url.trim(),
  );
if (!match)
  fail(
    'That is not a connection string like postgresql://user:...@host:5432/postgres',
  );
const [, user, host, port, database] = match;
if (port === '6543')
  fail(
    'That is the "Transaction pooler" (port 6543). Use "Session pooler" (port 5432).',
  );

const password =
  process.env.SUPABASE_DB_PASSWORD || (await askHidden('Database password: '));
if (!password) fail('No password given.');

const local = host === 'localhost' || host === '127.0.0.1';
const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000)
  .toISOString()
  .slice(0, 16)
  .replace('T', '_')
  .replace(':', '');
const outDir = resolve(
  process.env.BACKUP_OUT_DIR ||
    join(root, '..', 'santo-erp-supabase-backup', 'backups', stamp),
);
const dump = join(outDir, 'full-database.dump');
const partial = `${dump}.partial`;

const client = new pg.Client({
  host,
  port: Number(port),
  user,
  password,
  database,
  // Encrypted like libpq's `sslmode=require` (Supabase signs with its own certificate authority).
  ssl: local ? undefined : { rejectUnauthorized: false },
});
client.on('error', (error) =>
  fail(`Lost the database connection: ${error.message}`),
);

const started = Date.now();

try {
  await client.connect();
  await client.query('begin isolation level repeatable read read only');
  await client.query('set local statement_timeout = 0');
  await client.query('set local idle_in_transaction_session_timeout = 0');
  const { rows: exported } = await client.query(
    'select pg_export_snapshot() as id',
  );

  mkdirSync(outDir, { recursive: true });
  console.log('Dumping. All data is downloaded first; this can take 15 minutes or more.');
  const stopWatch = startStopwatch(partial);
  await run(
    'pg_dump',
    [
      '-h',
      host,
      '-p',
      port,
      '-U',
      user,
      '-d',
      database,
      '--format=custom',
      '--schema=public',
      '--schema=auth',
      `--snapshot=${exported[0].id}`,
      '--file',
      partial,
    ],
    {
      ...process.env,
      PGPASSWORD: password,
      PGSSLMODE: local ? 'prefer' : 'require',
    },
  ).finally(stopWatch);

  console.log('Counting rows...');
  const { rows } = await client.query(countsSql);
  const lines = rows.map((row) => Object.values(row)[0]);
  await client.query('commit');

  // The restore needs both of these in the dump.
  const listing = await run(
    'pg_restore',
    ['--list', partial],
    process.env,
    true,
  );
  for (const needed of [
    'TABLE DATA auth users',
    'TABLE DATA public products',
  ]) {
    if (!listing.includes(needed))
      throw new Error(`The dump has no "${needed}".`);
  }

  renameSync(partial, dump);
  writeFileSync(join(outDir, '00-row-counts.txt'), `${lines.join('\n')}\n`);

  console.log(`\nBackup written to ${outDir} in ${elapsed(started)}`);
  console.log(
    `  full-database.dump  ${(statSync(dump).size / 1024 / 1024).toFixed(1)} MB`,
  );
  console.log(`  00-row-counts.txt   ${lines.length} tables`);
  for (const line of lines) {
    if (
      /^(auth\.users|public\.(products|sales|purchases|receipts)) /.test(line)
    )
      console.log(`    ${line}`);
  }
} catch (error) {
  rmSync(partial, { force: true });
  console.error(`Backup FAILED: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}

/** Minutes and seconds since `since`, as 3:07. */
function elapsed(since) {
  const seconds = Math.floor((Date.now() - since) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Keeps one line updated with the time and the size of `file`; returns the function that stops it. */
function startStopwatch(file) {
  const since = Date.now();
  const show = () => {
    const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    const saved = (size / 1024 / 1024).toFixed(1);
    process.stdout.write(`\r  ${elapsed(since)} elapsed, ${saved} MB saved   `);
  };
  const timer = setInterval(show, 1000);
  return () => {
    clearInterval(timer);
    show();
    process.stdout.write('\n');
  };
}

/** Runs a PostgreSQL tool; with `capture`, returns what it printed. */
function run(tool, args, env, capture = false) {
  return new Promise((done, reject) => {
    const child = spawn(tool, args, {
      env,
      stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    });
    let output = '';
    child.stdout?.on('data', (chunk) => (output += chunk));
    child.on('error', (error) =>
      reject(
        error.code === 'ENOENT'
          ? new Error(
              `${tool} not found: add C:\\Program Files\\PostgreSQL\\17\\bin to PATH.`,
            )
          : error,
      ),
    );
    child.on('close', (code) =>
      code === 0
        ? done(output)
        : reject(new Error(`${tool} stopped with code ${code}`)),
    );
  });
}

/** Reads a line without showing it. */
function askHidden(question) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY)
    fail('Run this in a terminal window, or set SUPABASE_DB_PASSWORD.');
  stdout.write(question);
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stdin.resume();
  return new Promise((done) => {
    let value = '';
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\u0003') process.exit(1);
        if (char === '\r' || char === '\n') {
          stdin.off('data', onData);
          stdin.setRawMode(false);
          stdin.pause();
          stdout.write('\n');
          done(value);
          return;
        }
        value =
          char === '\b' || char === '\u007f'
            ? value.slice(0, -1)
            : value + char;
      }
    };
    stdin.on('data', onData);
  });
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
