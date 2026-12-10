-- The backend tells the existing SQL functions who is calling through two settings, instead of
-- Supabase's JWT: `select set_config('app.user_id', <uuid>, true)` inside the request's transaction
-- (see AuthUsersService.ensureProfile). Same definitions as scripts/local-restore/01-prelude.sql;
-- kept here too so any database the backend runs on gets them from the migrations, whatever
-- created it. `create or replace` makes this a no-op on a database restored with the prelude.

create or replace function auth.uid() returns uuid
  language sql stable
  as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create or replace function auth.role() returns text
  language sql stable
  as $$ select nullif(current_setting('app.role', true), '') $$;
