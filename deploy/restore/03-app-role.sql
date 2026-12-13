-- Run by restore-into-vps.sh after the data is loaded, as the superuser `santo`.
-- Creates `santo_app`, the login the API uses, and hands it the shop's objects, so the API never
-- runs as a superuser (a bug or injection then cannot run programs or read the server's files).
-- `santo` stays for the restore, backups and maintenance. Expects `\set app_pass '<password>'`.
-- Safe to run again: it only creates what is missing and re-applies ownership and the password.

\set ON_ERROR_STOP on

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'santo_app') THEN
    CREATE ROLE santo_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
END
$$;

SELECT format('ALTER ROLE santo_app WITH LOGIN PASSWORD %L', :'app_pass') \gexec

GRANT CONNECT, TEMPORARY ON DATABASE santo_erp TO santo_app;
ALTER SCHEMA public OWNER TO santo_app;
ALTER SCHEMA auth OWNER TO santo_app;
-- pgcrypto lives in `extensions` (owned by santo); the shop's functions call it.
GRANT USAGE ON SCHEMA extensions TO santo_app;

DO $$
DECLARE
  item record;
BEGIN
  -- Tables, views, materialized views (their own sequences and indexes follow the table).
  FOR item IN
    SELECT c.oid::regclass AS name,
           CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END AS kind
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'auth')
       AND c.relkind IN ('r', 'p', 'v', 'm')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO santo_app', item.kind, item.name);
  END LOOP;

  -- Stand-alone sequences (not owned by a table column).
  FOR item IN
    SELECT c.oid::regclass AS name
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'auth')
       AND c.relkind = 'S'
       AND NOT EXISTS (
         SELECT 1 FROM pg_depend d
          WHERE d.objid = c.oid AND d.deptype IN ('a', 'i', 'e')
       )
  LOOP
    EXECUTE format('ALTER SEQUENCE %s OWNER TO santo_app', item.name);
  END LOOP;

  -- Functions and procedures, except those that belong to an extension (pg_trgm).
  FOR item IN
    SELECT p.oid::regprocedure AS name,
           CASE p.prokind WHEN 'p' THEN 'PROCEDURE' WHEN 'a' THEN 'AGGREGATE' ELSE 'FUNCTION' END AS kind
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('public', 'auth')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO santo_app', item.kind, item.name);
  END LOOP;
END
$$;

COMMIT;
