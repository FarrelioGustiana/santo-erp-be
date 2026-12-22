# Running the backend on the VPS

What runs on the server:

| Part | What it does |
|---|---|
| Nginx (installed on the server, not in Docker) | The only thing reachable from the internet (ports 80/443). Serves `https://api.jokey.my.id` and forwards it to the API. Its site file is `deploy/nginx-api.conf`. The certificate comes from Certbot (Let's Encrypt), which renews it by itself. |
| `api` (Docker) | This backend, on `127.0.0.1:3000` (the server only). On every start it applies pending database migrations, then serves. |
| `db` (Docker) | PostgreSQL 17 with the shop data, on a private Docker network (no public port). The API logs in as `santo_app`, which owns the shop tables but is not a database administrator; `santo` (the administrator) is only used for loading data and backups. |
| `backup` (Docker) | Dumps the database every 24 hours into `~/santo/backups`, keeps 14 days. |

How a new version gets there: push to `main` → GitHub Actions runs lint, type check, unit tests and build
→ builds the Docker image and publishes it to GitHub's registry (`ghcr.io`) → logs in to the VPS over SSH,
copies `compose.yaml`, `backup.sh` and the restore files to `~/santo`, pulls the image and
restarts → waits until `/health` answers. A pull request only runs the checks.

The frontend stays on Vercel and calls `https://<API_DOMAIN>`.

---

## One-time setup

### 1. The domain

At your DNS provider add an **A record** for the API name (for example `api.yourshop.com`) pointing at the
VPS's public IP. Wait until `ping api.yourshop.com` shows that IP. Do **not** add an AAAA (IPv6) record: Docker
would then hide IPv6 visitors' addresses and the sign-in limit could treat them all as one visitor.

### 2. The server

Log in to the VPS. Docker and the Compose plugin are already installed (`docker compose version` should work).

```sh
# A user for deploys that may run Docker (skip if you already use one)
sudo adduser --disabled-password --gecos "" deploy
sudo usermod -aG docker deploy

# Only SSH and web traffic in
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

Nginx owns ports 80 and 443 (step 5b). Nothing else may use port 3000 on the server.

### 3. The settings file

```sh
sudo -iu deploy
mkdir -p ~/santo && cd ~/santo
nano .env
```

Paste `deploy/.env.example` from this repo into it and fill in:

- `API_DOMAIN`: the name from step 1.
- `DB_PASS`: a long random password, e.g. the output of `openssl rand -base64 32 | tr -d '/+='`.
  The database is created with it on first start; changing it later needs a password change inside Postgres too.
- `DB_APP_PASS`: a **second, different** password made the same way (letters and digits only): the API's own login.
- `BACKUP_UID` / `BACKUP_GID`: the output of `id -u` and `id -g` (as the deploy user), so backup files belong to it.
- `JWT_SECRET`: the output of `openssl rand -base64 48`. **A new one**, not the one from your laptop.
- `CORS_ORIGINS`: the frontend's address on Vercel, e.g. `https://santo-erp.vercel.app`.
- `R2_*`: the photo-storage keys (see the main `.env.example`).

Then `chmod 600 .env`. Never put this file in git or in a chat.

### 4. A deploy key for GitHub

On your own computer:

```powershell
ssh-keygen -t ed25519 -f santo-deploy -N '""' -C "github-deploy"
```

- Put the **public** key (`santo-deploy.pub`) on the VPS, in `/home/deploy/.ssh/authorized_keys`, as one line that
  starts with `restrict ` (so the key cannot open tunnels or forward ports): `restrict ssh-ed25519 AAAA… github-deploy`.
- Check that `ssh -i santo-deploy deploy@<VPS IP>` logs in.
- Get the server's host key: `ssh-keyscan -t ed25519 <VPS IP>`, and compare its fingerprint with what the VPS
  shows for `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` (so the workflow can't be fooled by another server).

### 5. GitHub secrets

In the repo on GitHub: **Settings → Environments → New environment** named `production`, then add these
**environment secrets**:

| Secret | Value |
|---|---|
| `VPS_HOST` | the VPS IP (or a host name) |
| `VPS_USER` | `deploy` |
| `VPS_SSH_KEY` | the whole content of the **private** key file `santo-deploy` |
| `VPS_KNOWN_HOSTS` | the line `ssh-keyscan` printed |

Then delete the private key file from your computer (GitHub keeps it).

**Required:** this key can control the whole server (the deploy user runs Docker), so anyone who can push to `main`
can deploy anything. In **Settings → Environments → production** tick **Required reviewers** and add yourself,
and in **Settings → Branches** protect `main` (no force pushes). Then every deploy waits for your click.

### 5b. Nginx and HTTPS

As root. If another web server (e.g. Caddy) holds ports 80/443, stop it first: `systemctl disable --now caddy`.

```sh
apt-get update && apt-get install -y nginx certbot python3-certbot-nginx
rm -f /etc/nginx/sites-enabled/default
certbot certonly --nginx -d api.jokey.my.id --deploy-hook "systemctl reload nginx"
```

Certbot asks for an email (renewal warnings) and to accept Let's Encrypt's terms, then saves the certificate
under `/etc/letsencrypt/live/api.jokey.my.id/` and renews it automatically. Then install the site:

```sh
nano /etc/nginx/sites-available/api.jokey.my.id     # paste deploy/nginx-api.conf
ln -sf /etc/nginx/sites-available/api.jokey.my.id /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot renew --dry-run
```

Until the API runs, the address answers `502`; that is expected.

### 6. First deploy

**Actions → CI and deploy → Run workflow** (or push to `main`). The first run is expected to end red at
"Wait until the API is healthy": the database is new and empty, and the API refuses to start until the shop
data is loaded (`docker compose logs api` says "has no shop data yet", or `password authentication failed for user
"santo_app"`, because that login is created by the data load). The containers and files are in place.

### Taking a backup from Supabase

On your computer (PostgreSQL 17 tools on PATH), in `santo-erp-be`:

```powershell
npm run db:backup-supabase
```

It asks for two things: the **Session pooler** connection string (Supabase project → **Connect**; leave
`[YOUR-PASSWORD]` in it) and the database password (typed hidden; if forgotten, reset it under
**Project Settings → Database**, which does not affect the app's API keys, but anything else that connects with the
password needs the new one). It only reads, and writes `full-database.dump` and `00-row-counts.txt` to
`santo-erp-supabase-backup/backups/<date_time>/`. Both files are secret. Product photos are not included.

A backup made while the shop is still selling is a **rehearsal**: everything sold after it is missing. The one that
goes live must be made after the shop has stopped using the old app.

To load a newer backup into a server that already has data, first do "Start the database over" below.

### 7. Load the data

Do this at the moment of switching over, with a **fresh** backup of Supabase, so no sale is lost: stop using
the old app, make the backup the same way as before (`full-database.dump` and `00-row-counts.txt`), then:

```powershell
scp full-database.dump 00-row-counts.txt deploy@<VPS IP>:santo/restore/
```

On the VPS:

```sh
cd ~/santo
sh restore/restore-into-vps.sh restore/full-database.dump restore/00-row-counts.txt
rm restore/full-database.dump restore/00-row-counts.txt   # it holds password hashes
```

It stops the API, loads the accounts and the `public` schema with its data (a few minutes), checks every
table's row count against the backup, creates the API's login `santo_app` and hands it the tables, and starts
everything again; the API then applies the backend's own migrations. It refuses to run on a database that
already has tables, so it can't overwrite live data. If it stops halfway, see "Start the database over" below.

Check:

- `https://<API_DOMAIN>/health` says `ok`.
- Open `https://<API_DOMAIN>/health` from two different networks (shop Wi-Fi and a phone on mobile data), then
  `awk '{print $1}' /var/log/nginx/access.log | sort | uniq -c` — the two should show different
  addresses. If every request shows the same address (e.g. `172.x.x.x`), tell the developer: the sign-in limit
  would then treat everyone as one visitor.

---

## Day to day

| Task | Command (in `~/santo` on the VPS) |
|---|---|
| See what runs | `docker compose ps` |
| API logs | `docker compose logs -f --tail 100 api` |
| Restart the API | `docker compose restart api` |
| Database shell | `docker compose exec db psql -U santo -d santo_erp` |
| Backups | `ls -lh backups/` — copy them off the server now and then (`scp`), a backup on the same disk dies with the disk |
| Roll back a release | set `API_TAG=sha-<older commit>` in `.env` (tags are listed under the repo's **Packages**), then `docker compose up -d` |
| Change a setting | edit `.env`, then `docker compose up -d` |

Nobody is alerted when a nightly backup fails: look at `ls -lh backups/` once a week (newest file from last night),
or `docker compose logs backup | grep FAILED`.

### Start the database over

Only when the database must be emptied: a data load that stopped halfway, or restoring a backup. **Never use
`docker compose down -v`** for this: it also deletes the HTTPS certificates and, with live data, everything.

```sh
cd ~/santo
docker compose stop api backup
docker compose exec db dropdb -U santo --force santo_erp
docker compose exec db createdb -U santo santo_erp
```

Then either load the Supabase backup again (step 7), or restore one of the nightly backups:

```sh
docker compose exec -T db pg_restore -U santo -d santo_erp --single-transaction < backups/<file>.dump
docker compose up -d
```

Practise this once on a copy before you need it.

## Problems

| What you see | What to do |
|---|---|
| Workflow fails at "Copy the server files": `.env is missing` | Do step 3. |
| `Host key verification failed` | `VPS_KNOWN_HOSTS` is wrong or the server was reinstalled; redo step 4's `ssh-keyscan`. |
| `docker compose pull` says `denied` | The package is not linked to the repo yet: in GitHub open the package, **Package settings → Manage Actions access**, add this repo with Read. |
| The API keeps restarting with "no shop data yet" | Do step 7. |
| Browser shows a certificate error | DNS does not point at the server yet, or port 80/443 is blocked; `tail -50 /var/log/nginx/error.log` and `certbot certificates` say which. |
| The frontend gets CORS errors | `CORS_ORIGINS` must be exactly the frontend's address (scheme, no trailing slash); `docker compose up -d` after the change. |
| Everyone gets "too many requests" at sign-in | The API must run behind Nginx with `TRUST_PROXY=1` (compose sets it); check nothing else proxies in front. |
| `https://api.jokey.my.id` answers `502` | Nginx runs but the API doesn't: `docker compose ps` and `docker compose logs --tail 50 api`. |
| One person gets "too many requests" at sign-in | More than 20 sign-ins (right or wrong) to that email in 15 minutes; it clears by itself after 15 minutes. |
| The API restarts with `password authentication failed for user "santo_app"` | `DB_APP_PASS` in `.env` changed after the data load: run step 5 of the restore again with `{ printf "\\set app_pass '%s'\n" "<new password>"; cat restore/03-app-role.sql; } \| docker compose exec -T db psql -U santo -d santo_erp`, or put the old value back. |
