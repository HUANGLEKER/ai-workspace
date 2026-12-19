#!/bin/sh
set -eu

# Initialize PostgreSQL 18 dual-database topology with strict role isolation.
# Runs automatically only when a fresh postgres-data volume is initialized.
# Required environment variables (fail fast if unset):
#   POSTGRES_USER
#   PG_CORE_MIGRATOR_PASSWORD
#   PG_CORE_APP_PASSWORD
#   PG_VECTOR_MIGRATOR_PASSWORD
#   PG_VECTOR_APP_PASSWORD

: "${POSTGRES_USER:?POSTGRES_USER is required}"
: "${PG_CORE_MIGRATOR_PASSWORD:?PG_CORE_MIGRATOR_PASSWORD is required}"
: "${PG_CORE_APP_PASSWORD:?PG_CORE_APP_PASSWORD is required}"
: "${PG_VECTOR_MIGRATOR_PASSWORD:?PG_VECTOR_MIGRATOR_PASSWORD is required}"
: "${PG_VECTOR_APP_PASSWORD:?PG_VECTOR_APP_PASSWORD is required}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v core_migrator_pw="$PG_CORE_MIGRATOR_PASSWORD" \
  -v core_app_pw="$PG_CORE_APP_PASSWORD" \
  -v vector_migrator_pw="$PG_VECTOR_MIGRATOR_PASSWORD" \
  -v vector_app_pw="$PG_VECTOR_APP_PASSWORD" <<'EOSQL'
-- 1. Create least-privilege roles (no SUPERUSER, CREATEDB, CREATEROLE, or BYPASSRLS).
SELECT format('CREATE ROLE core_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'core_owner') \gexec

SELECT format('CREATE ROLE core_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', :'core_migrator_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'core_migrator') \gexec

SELECT format('CREATE ROLE core_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', :'core_app_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'core_app') \gexec

SELECT format('CREATE ROLE vector_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vector_owner') \gexec

SELECT format('CREATE ROLE vector_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', :'vector_migrator_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vector_migrator') \gexec

SELECT format('CREATE ROLE vector_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', :'vector_app_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vector_app') \gexec

GRANT core_owner TO core_migrator;
GRANT vector_owner TO vector_migrator;

-- Lock down default postgres database so app/migrator roles cannot connect to it.
REVOKE ALL ON DATABASE postgres FROM PUBLIC;

-- 2. Create isolated databases.
SELECT 'CREATE DATABASE workspace_core OWNER core_owner'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'workspace_core') \gexec

SELECT 'CREATE DATABASE workspace_vector OWNER vector_owner'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'workspace_vector') \gexec

REVOKE ALL ON DATABASE workspace_core FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE workspace_core TO core_migrator;
GRANT CONNECT ON DATABASE workspace_core TO core_app;

REVOKE ALL ON DATABASE workspace_vector FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE workspace_vector TO vector_migrator;
GRANT CONNECT ON DATABASE workspace_vector TO vector_app;

-- Lock database- and role-level search_path and UTC timezone.
ALTER DATABASE workspace_core SET search_path TO core;
ALTER DATABASE workspace_core SET timezone TO 'UTC';
ALTER ROLE core_migrator SET search_path TO core;
ALTER ROLE core_app SET search_path TO core;

ALTER DATABASE workspace_vector SET search_path TO vector_store, public;
ALTER DATABASE workspace_vector SET timezone TO 'UTC';
ALTER ROLE vector_migrator SET search_path TO vector_store, public;
ALTER ROLE vector_app SET search_path TO vector_store, public;
EOSQL

# 3. Configure workspace_core schema and default privileges (NO pgvector extension here).
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname workspace_core <<'EOSQL'
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

CREATE SCHEMA IF NOT EXISTS core AUTHORIZATION core_owner;
REVOKE ALL ON SCHEMA core FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA core TO core_migrator;
GRANT USAGE ON SCHEMA core TO core_app;

ALTER DEFAULT PRIVILEGES FOR ROLE core_migrator IN SCHEMA core
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO core_app;
ALTER DEFAULT PRIVILEGES FOR ROLE core_migrator IN SCHEMA core
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO core_app;

ALTER DEFAULT PRIVILEGES FOR ROLE core_owner IN SCHEMA core
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO core_app;
ALTER DEFAULT PRIVILEGES FOR ROLE core_owner IN SCHEMA core
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO core_app;
EOSQL

# 4. Configure workspace_vector schema, default privileges, and pgvector extension ONLY here.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname workspace_vector <<'EOSQL'
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO vector_migrator, vector_app;

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

CREATE SCHEMA IF NOT EXISTS vector_store AUTHORIZATION vector_owner;
REVOKE ALL ON SCHEMA vector_store FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA vector_store TO vector_migrator;
GRANT USAGE ON SCHEMA vector_store TO vector_app;

ALTER DEFAULT PRIVILEGES FOR ROLE vector_migrator IN SCHEMA vector_store
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO vector_app;
ALTER DEFAULT PRIVILEGES FOR ROLE vector_migrator IN SCHEMA vector_store
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO vector_app;

ALTER DEFAULT PRIVILEGES FOR ROLE vector_owner IN SCHEMA vector_store
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO vector_app;
ALTER DEFAULT PRIVILEGES FOR ROLE vector_owner IN SCHEMA vector_store
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO vector_app;
EOSQL
