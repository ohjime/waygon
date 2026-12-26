-- Run against the dedicated local Open Wagon cluster, including existing volumes.
-- First initialization only. Never reset an existing role's password or tables.
\getenv password KC_DB_PASSWORD
SELECT length(:'password') > 0 AS configured \gset
\if :configured
\else
  DO $$ BEGIN RAISE EXCEPTION 'Missing local database password. Run make keycloak.'; END $$;
\endif

-- Decline to adopt a pre-existing role or database on its own.
DO $$
BEGIN
  IF (EXISTS (SELECT FROM pg_roles WHERE rolname = 'wagon_identity')
      OR EXISTS (SELECT FROM pg_database WHERE datname = 'open_wagon_identity'))
    AND NOT EXISTS (
      SELECT FROM pg_database d JOIN pg_roles r ON d.datdba = r.oid
      WHERE d.datname = 'open_wagon_identity' AND r.rolname = 'wagon_identity'
        AND r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole
  ) THEN
    RAISE EXCEPTION 'Unexpected identity database owner or role privileges';
  END IF;
END $$;

SELECT NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'wagon_identity') AS new_role \gset
\if :new_role
  CREATE ROLE wagon_identity LOGIN PASSWORD :'password';
  CREATE DATABASE open_wagon_identity OWNER wagon_identity;
\endif

-- Verify credentials over TCP before changing either database's permissions.
\getenv app_db PGDATABASE
\getenv admin PGUSER
\getenv admin_password PGPASSWORD
\setenv PGPASSWORD :password
\connect open_wagon_identity wagon_identity
\setenv PGPASSWORD :admin_password
\connect :app_db :admin

BEGIN;
GRANT CONNECT ON DATABASE :"DBNAME" TO wagon;
REVOKE CONNECT ON DATABASE :"DBNAME" FROM PUBLIC;
REVOKE CONNECT ON DATABASE open_wagon_identity FROM PUBLIC;
COMMIT;
