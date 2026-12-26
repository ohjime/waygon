#!/bin/sh
# Sourced by the official Postgres entrypoint only on an empty data volume.
# The Go service never receives the database administrator password.
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v ON_ERROR_STOP=1 <<'SQL'
\getenv app_password POSTGRES_APP_PASSWORD
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE ROLE wagon LOGIN PASSWORD :'app_password';
GRANT USAGE, CREATE ON SCHEMA public TO wagon;
SQL
