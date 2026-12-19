# PostgreSQL 18 Initialization Scripts

These scripts run automatically **only once** when a new `postgres-data` volume is initialized by the `pgvector/pgvector:1.0.0-pg18-trixie` container.

## Topology

| Database | Schema | Owner (NOLOGIN) | Migrator Role | App Role | Extension |
| --- | --- | --- | --- | --- | --- |
| `workspace_core` | `core` | `core_owner` | `core_migrator` | `core_app` (Go Gateway) | None |
| `workspace_vector` | `vector_store` | `vector_owner` | `vector_migrator` | `vector_app` (Python Runtime) | `vector` (in `public`) |

## Security Invariants

- `PUBLIC` `CONNECT` is revoked on `postgres`, `workspace_core`, and `workspace_vector`.
- `CREATE` on schema `public` is revoked from `PUBLIC` in both databases.
- App and migrator roles have no `SUPERUSER`, `CREATEDB`, `CREATEROLE`, or `BYPASSRLS`.
- `search_path` is locked to `core` for core roles and `vector_store, public` for vector roles.
- Default privileges grant DML (`SELECT, INSERT, UPDATE, DELETE`) and sequence (`USAGE, SELECT, UPDATE`) access to app roles for objects created by migrators or owners.
