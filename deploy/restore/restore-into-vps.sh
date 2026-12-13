#!/bin/sh
# ONE TIME, on the VPS: loads a Supabase backup (full-database.dump) into the EMPTY database.
# Same steps as scripts/local-restore/restore-local.ps1, run inside the db container.
#
#   cd ~/santo
#   sh restore/restore-into-vps.sh /path/to/full-database.dump [/path/to/00-row-counts.txt]
#
# Stops the API first. Each step is one transaction, but steps 2 and 3 are separate: if a later
# step fails, start over with an empty database (deploy/README.md, "Start the database over").
# The prelude refuses a database that already has tables, so this can never overwrite live data.
set -eu

dump=${1:?usage: restore-into-vps.sh <full-database.dump> [00-row-counts.txt]}
expected=${2:-}
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/.."

[ -f "$dump" ] || { echo "not found: $dump" >&2; exit 1; }

# The API's own database login (santo_app); letters and digits only, so it is safe to pass on.
app_pass=$(grep -E '^DB_APP_PASS=' .env | cut -d= -f2- || true)
case "$app_pass" in
  '' | *[!A-Za-z0-9]*)
    echo 'Set DB_APP_PASS in .env first (letters and digits only, see deploy/.env.example).' >&2
    exit 1 ;;
esac
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

db() { docker compose exec -T db "$@"; }
flags='--no-owner --no-privileges --single-transaction -U santo -d santo_erp'

echo '==> stop the API while loading'
docker compose stop api || true
docker compose up -d db
until db pg_isready -U santo -d santo_erp >/dev/null 2>&1; do sleep 2; done

echo '==> 1/5 roles, extensions, auth.users'
db psql -U santo -d santo_erp -v ON_ERROR_STOP=1 -q < "$here/01-prelude.sql"

echo '==> 2/5 user accounts'
# shellcheck disable=SC2086
db pg_restore $flags --data-only -n auth -t users < "$dump"

echo '==> 3/5 public schema and data (a few minutes)'
# shellcheck disable=SC2086
db pg_restore $flags -n public < "$dump"

echo '==> 4/5 row counts'
db psql -U santo -d santo_erp -v ON_ERROR_STOP=1 -At < "$here/02-row-counts.sql" > "$work/counts.txt"
if [ -n "$expected" ] && [ -f "$expected" ]; then
  # Compare with the backup's own counts (public tables and auth.users only).
  grep -E '^(public\.|auth\.users )' "$expected" | tr -d ' ' | sort > "$work/expected.txt"
  tr -d ' ' < "$work/counts.txt" | sort > "$work/actual.txt"
  if diff "$work/expected.txt" "$work/actual.txt"; then
    echo "all $(wc -l < "$work/expected.txt") tables match the backup"
  else
    echo 'MISMATCH (lines above: < backup, > database)' >&2
    exit 1
  fi
else
  cat "$work/counts.txt"
fi

echo '==> 5/5 the API login santo_app (owns the shop tables; not a superuser)'
{ printf "\\set app_pass '%s'\n" "$app_pass"; cat "$here/03-app-role.sql"; } \
  | db psql -U santo -d santo_erp -v ON_ERROR_STOP=1 -q

echo '==> start the API (it runs the backend migrations, then serves)'
docker compose up -d
