# 0003. One Postgres, one schema and role per service, Drizzle

Status: Accepted

## Context
Services must not share tables, but running six Postgres servers locally is wasteful.

## Decision
- **One Postgres 17 instance.**
- **A schema and a login role per service.** Each role can use only its own schema.
  - Locally the roles come from `deploy/compose/postgres-init.sql`.
  - In Kubernetes they come from the chart's `10-roles.sh`, which `make db-roles` re-applies to an existing database.
- **Drizzle for schemas.** Migrations are generated SQL files, committed under each service's `drizzle/` folder.
- **Migrations run as the service's own role** before the service starts. In Kubernetes they run in an init container, holding an advisory lock.

## Consequences
- **Postgres enforces ownership,** not convention. Each service's migration test runs as its own role, created from the same role SQL, with four replicas migrating at once. It checks that the role can apply every migration and owns every table.
- **Roles can create schemas.** Drizzle's migrator runs `CREATE SCHEMA IF NOT EXISTS`, and Postgres checks the database-level CREATE privilege before it checks whether the schema exists. So each role holds CREATE on the database. A role can add schemas, but it still has no access to another service's.
- **A values switch** can point any service at its own managed database later, with no code changes.
- **No cross-service joins,** by design. The gateway composes data instead.
