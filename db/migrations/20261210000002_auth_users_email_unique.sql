-- One account per email, whatever its case. Supabase's GoTrue kept emails unique itself; the
-- restored database has no such index, and the backend now creates accounts (POST /users) and
-- signs in by `lower(email)`. With two rows for one email, sign-in would silently pick the older.
-- Fails (and changes nothing) if duplicates already exist: resolve them first.

create unique index if not exists users_email_lower_unique_idx
  on auth.users (lower(email))
  where email is not null and deleted_at is null;
