-- 0000_app_role: the database role the running app uses.
--
-- Two roles, two jobs:
--   * the OWNER (whoever runs migrations) creates and owns every table;
--   * hisaab_app (the app) owns nothing and cannot bypass row-level security.
-- Postgres skips RLS for a table's owner and for BYPASSRLS/superuser roles, so
-- the app must be none of those or every policy we write in M2 is decoration.
--
-- The role is created NOLOGIN here. Each environment gives it a password once,
-- outside migrations (scripts/db/provision-app-login.ts), so no secret ever
-- lands in git.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hisaab_app') THEN
    CREATE ROLE hisaab_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
END
$$;
--> statement-breakpoint

-- The app may use objects in the schema but never create or alter them.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO hisaab_app;
--> statement-breakpoint

-- Least privilege by default: future tables created by the owner are readable
-- and insertable by the app, and nothing more. UPDATE and DELETE must be
-- granted table by table, on purpose. The append-only ledger (M3) relies on
-- this default, with a trigger as a second line of defence.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT ON TABLES TO hisaab_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO hisaab_app;
