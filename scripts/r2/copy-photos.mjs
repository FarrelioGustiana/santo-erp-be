// Copies the product photos that are in Supabase Storage but not on R2 yet.
// `npm run r2:copy-photos` only reports what is missing; add `-- --apply` to copy.
//
// It reads the photo paths from the live Supabase database (read-only) and downloads from the
// public `product-photos` bucket. It never deletes or changes anything in Supabase, and never
// deletes from R2, so it is safe to run again (do so on switch-over day).
//
// The R2_* settings come from .env (the npm script loads it).
import { createInterface } from 'node:readline/promises';
import { S3Disk } from '@nestjs/storage';
import pg from 'pg';
import { copyPhotos, findMissing } from './copy-missing.mjs';

const apply = process.argv.includes('--apply');

const setting = (name) => process.env[name]?.trim() ?? '';
const missingSettings = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET',
].filter((name) => setting(name) === '');
if (missingSettings.length > 0)
  fail(`Missing in .env: ${missingSettings.join(', ')}`);
const bucket = setting('R2_BUCKET');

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

// The project id is in the pooler user (postgres.<id>) or the direct host (db.<id>.supabase.co).
const project =
  /^postgres\.([a-z0-9]+)$/.exec(user)?.[1] ??
  /^db\.([a-z0-9]+)\.supabase\.co$/.exec(host)?.[1];
if (!project) fail('Could not find the Supabase project id in that string.');
const photosUrl = `https://${project}.supabase.co/storage/v1/object/public/product-photos`;

const password =
  process.env.SUPABASE_DB_PASSWORD || (await askHidden('Database password: '));
if (!password) fail('No password given.');

const client = new pg.Client({
  host,
  port: Number(port),
  user,
  password,
  database,
  // Encrypted like libpq's `sslmode=require` (Supabase signs with its own certificate authority).
  ssl: { rejectUnauthorized: false },
});

const disk = new S3Disk({
  bucket,
  region: 'auto',
  endpoint: `https://${setting('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: setting('R2_ACCESS_KEY_ID'),
    secretAccessKey: setting('R2_SECRET_ACCESS_KEY'),
  },
  timeout: '30s',
});

try {
  await client.connect();
  await client.query('begin read only');
  const { rows } = await client.query(
    `select image_path as path from public.products where image_path <> ''
     union
     select original_image_path from public.products where original_image_path <> ''`,
  );
  await client.query('commit');
  await client.end();

  console.log(`\nR2 bucket: ${bucket}`);
  console.log('Comparing with R2...');
  const { wanted, missing } = await findMissing(
    disk,
    rows.map((row) => row.path),
  );
  console.log(`  photo files used by products  ${wanted}`);
  console.log(`  already on R2                 ${wanted - missing.length}`);
  console.log(`  missing on R2                 ${missing.length}`);

  if (!apply) {
    console.log(
      '\nNothing was copied. To copy: npm run r2:copy-photos -- --apply',
    );
  } else if (missing.length > 0) {
    console.log('\nCopying...');
    const result = await copyPhotos(disk, missing, download, {
      onProgress: (done, total) =>
        process.stdout.write(`\r  ${done} of ${total}   `),
    });
    console.log(`\n  copied                        ${result.copied}`);
    console.log(`  not in Supabase either        ${result.notFound.length}`);
    for (const path of result.notFound) console.log(`    ${path}`);
    console.log(`  failed                        ${result.failed.length}`);
    for (const { path, reason } of result.failed.slice(0, 20))
      console.log(`    ${path}: ${reason}`);
    if (result.failed.length > 0) {
      console.log('Run the same command again to retry the failed ones.');
      process.exitCode = 1;
    }
  }
} catch (error) {
  console.error(`FAILED: ${error.name}: ${error.message}`);
  process.exitCode = 1;
  await client.end().catch(() => {});
}

/** The file's bytes, or null when Supabase does not have it. */
async function download(path) {
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  const response = await fetch(`${photosUrl}/${encoded}`, {
    signal: AbortSignal.timeout(60_000),
  });
  if (response.ok) return Buffer.from(await response.arrayBuffer());
  // Supabase answers a missing file with 400 and "not_found" in the body.
  const body = await response.text();
  if (response.status === 404 || /not.?found/i.test(body)) return null;
  throw new Error(`Supabase answered ${response.status}`);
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
