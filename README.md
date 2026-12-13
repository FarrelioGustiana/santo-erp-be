# santo-erp-be

The NestJS backend that replaces the Supabase calls of the `santo-erp` app. It runs against a PostgreSQL
database restored from the shop's Supabase backup.

## First-time setup (step by step)

Do these once, in order. Commands are for PowerShell on Windows.

### 1. Install the tools

- **Node.js 22** or newer: check with `node -v`.
- **PostgreSQL 17**, with its `bin` folder on your PATH so `psql` and `pg_restore` work in a new terminal.
  The folder is usually `C:\Program Files\PostgreSQL\17\bin`. Remember the `postgres` user's password you
  chose during install.
- **Git.**

### 2. Get the code

```powershell
git clone https://github.com/FarrelioGustiana/santo-erp-be.git
cd santo-erp-be
npm install
```

### 3. Get the backup folder from the owner

The data is **not** in git. Ask the owner for the `santo-erp-supabase-backup` folder and put it **next to**
this repo folder, not inside it:

```
some-folder/
  santo-erp-be/                 ← this repo
  santo-erp-supabase-backup/    ← from the owner (needs full-database.dump and 00-row-counts.txt)
```

It holds the shop's real data and the accounts' password hashes. Keep it private: never commit it, upload it
or send it on.

### 4. Create an empty database and restore the backup

```powershell
psql -U postgres -c "create database santo_erp"
```

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\local-restore\restore-local.ps1
```

The restore asks for the `postgres` password once and takes about a minute. It ends with
`Done … all N tables match`. If it stops halfway, start over with an empty database (see Problems below).

### 5. Make your `.env`

```powershell
Copy-Item .env.example .env
```

Open `.env` and fill in two values:

- `DB_PASS`: your `postgres` password.
- `JWT_SECRET`: a random secret. Make one with the command below and paste its output.

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
```

Leave the `R2_*` lines empty unless the owner gives you photo-storage keys. Without them everything
works except uploading product photos (that answers "photo storage is not configured").

Never commit `.env`; git already ignores it.

### 6. Add the backend's own tables

```powershell
npm run db:migrate
```

### 7. Start it

```powershell
npm run start:dev
```

Open <http://localhost:3000/docs> to see every route and try them.

### 8. Sign in

The restored accounts keep their real passwords, which you don't need. Give one of them a password that
only works on your computer:

```powershell
npm run db:local-password
```

That lists the accounts. Pick one, then run this with its email in place of the example:

```powershell
npm run db:local-password -- someone@example.com
```

Then sign in with that email and password at `POST /auth/login` in the docs page. Click **Authorize** and
paste the `accessToken` to call the other routes. The script only works on a local database.

## After every `git pull`

```powershell
npm install
```

```powershell
npm run db:migrate
```

Then restart `npm run start:dev`. `db:migrate` runs only the new database changes and skips the ones already
applied, so it's safe to run every time.

## Tests

```powershell
npm test
```

```powershell
npm run test:e2e
```

The e2e tests use your local database. They make their own throwaway accounts and rows, remove them at the
end, and refuse to run when `DB_HOST` is not your own computer.

## Problems

| You see | Do this |
|---|---|
| `psql is not on PATH` | Add `C:\Program Files\PostgreSQL\17\bin` to PATH, then open a new terminal. |
| The restore refuses because the database is not empty, or it failed halfway | Start over: `psql -U postgres -c "drop database santo_erp"`, then step 4 again. |
| The app stops at start with a list of bad variables | Fix those lines in `.env`. `JWT_SECRET` must be long (use the command in step 5). |
| `password authentication failed` | `DB_PASS` in `.env` is not your `postgres` password. |
| Sign-in fails | Set the password again with step 8, and check the email is spelled as listed. |

## More

The project notes are in the `docs` folder next to the repos (not in git): `STATUS.md` for where things stand,
`10-backend-conventions.md` for how the code is laid out.

## Running it on the server

See [deploy/README.md](deploy/README.md): Docker, HTTPS, GitHub Actions deploys, loading the data and backups.
