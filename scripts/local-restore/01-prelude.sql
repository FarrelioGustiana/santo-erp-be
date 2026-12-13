-- Prepares an EMPTY database so the Supabase `public` schema can be restored
-- into plain PostgreSQL. Run by restore-local.ps1; needs a superuser.
--
-- The public schema depends on four Supabase things that plain Postgres lacks:
--   1. roles `anon`, `authenticated`, `service_role` (named in RLS policies)
--   2. `auth.users` (target of every created_by / actor foreign key)
--   3. `auth.uid()` and `auth.role()` (column defaults, policies, functions)
--   4. extensions: pgcrypto in schema `extensions`, pg_trgm in `public`
--
-- Used for local development (restore-local.ps1) and for the one-time load on the VPS
-- (deploy/restore/restore-into-vps.sh, which then hands the objects to the santo_app login).

\set ON_ERROR_STOP on

BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_tables WHERE schemaname IN ('public', 'auth')
  ) THEN
    RAISE EXCEPTION
      'Database % already has tables in public/auth. Restore only into an empty database.',
      current_database();
  END IF;
END
$$;

-- 1. Roles. Cluster-wide, NOLOGIN, no privileges: they exist only so that
--    policies written "TO authenticated" can be created.
DO $$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', role_name);
    END IF;
  END LOOP;
END
$$;

-- 4. Extensions, in the same schemas as on Supabase.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

-- 2. auth.users, column-for-column as Supabase defines it, so the rows in the
--    dump load unchanged (same ids, same bcrypt hashes).
CREATE SCHEMA auth;

CREATE TABLE auth.users (
    instance_id uuid,
    id uuid NOT NULL,
    aud character varying(255),
    role character varying(255),
    email character varying(255),
    encrypted_password character varying(255),
    email_confirmed_at timestamp with time zone,
    invited_at timestamp with time zone,
    confirmation_token character varying(255),
    confirmation_sent_at timestamp with time zone,
    recovery_token character varying(255),
    recovery_sent_at timestamp with time zone,
    email_change_token_new character varying(255),
    email_change character varying(255),
    email_change_sent_at timestamp with time zone,
    last_sign_in_at timestamp with time zone,
    raw_app_meta_data jsonb,
    raw_user_meta_data jsonb,
    is_super_admin boolean,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    phone text DEFAULT NULL::character varying,
    phone_confirmed_at timestamp with time zone,
    phone_change text DEFAULT ''::character varying,
    phone_change_token character varying(255) DEFAULT ''::character varying,
    phone_change_sent_at timestamp with time zone,
    confirmed_at timestamp with time zone GENERATED ALWAYS AS (LEAST(email_confirmed_at, phone_confirmed_at)) STORED,
    email_change_token_current character varying(255) DEFAULT ''::character varying,
    email_change_confirm_status smallint DEFAULT 0,
    banned_until timestamp with time zone,
    reauthentication_token character varying(255) DEFAULT ''::character varying,
    reauthentication_sent_at timestamp with time zone,
    is_sso_user boolean DEFAULT false NOT NULL,
    deleted_at timestamp with time zone,
    is_anonymous boolean DEFAULT false NOT NULL,
    CONSTRAINT users_pkey PRIMARY KEY (id),
    CONSTRAINT users_phone_key UNIQUE (phone),
    CONSTRAINT users_email_change_confirm_status_check CHECK (((email_change_confirm_status >= 0) AND (email_change_confirm_status <= 2)))
);

-- 3. Stand-ins for Supabase's JWT helpers. They read per-transaction settings
--    the backend can set with set_config('app.user_id', '<uuid>', true).
--    Unset means "nobody": auth.uid() and auth.role() return NULL.
CREATE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

CREATE FUNCTION auth.role() RETURNS text
    LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('app.role', true), '') $$;

-- Supabase connections resolve unqualified names through `extensions` too.
ALTER DATABASE :"DBNAME" SET search_path TO "$user", public, extensions;

COMMIT;
