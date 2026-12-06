# FACTACT D3-D Hosted Migration Runner (2026-12-06)

## Boundary and decision

This runbook prepares a fail-closed migration path for the approved FACTACT candidate only. It does not authorize a Hosted Migration or application deployment. `SECURITY_NO_GO`, Hosted Migration No-Go and FACTACT Application Deploy No-Go remain in force.

Fixed application identity:

- commit `d2ef290a4a186423fba85d5b7e06e7ff2ecec273`
- tree `b65b236389959524e92b3b6b46aa27f10f7ac19e`
- 73 ordered migrations, individually pinned by SHA-256
- Supabase CLI `2.117.0`
- PostgreSQL 17
- 57 FORCE RLS tables
- 49 executor-owned functions
- 27 runtime RPCs

The runner reuses `supabase_migrations.schema_migrations`; it does not create a second migration ledger. It never runs `migration repair`, an automatic down migration, database deletion, or broad role cleanup.

## Separation of duties

Provisioning is a separate, administrator-approved operation. Before a hosted run, an administrator creates only the approved database and the exact login role. The normal runner receives neither the administrative credential nor permission to create/drop a database.

`factact_migrator` must be LOGIN, CREATEROLE, NOINHERIT, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB and NOREPLICATION. Runtime and OIDC credentials are not supplied to the Job. The migration credential is not supplied to a serving revision.

Future GCP resources require a separate Go:

- Migration SA with instance-limited Cloud SQL Client and access to only the migration password Secret.
- Runtime SA with instance-limited Cloud SQL Client and only runtime/OIDC Secrets; no migration Secret.
- Artifact Registry repository containing an immutable, scanned runner digest.
- Cloud Run Job using Direct VPC egress through `factact-staging-run` and no automatic retry.
- Secret Manager versions pinned in the execution definition; values never appear in arguments or evidence.

## Fixed target

- project `pj-factact`
- region `asia-northeast1`
- instance `factact-staging-pg17`
- connection name `pj-factact:asia-northeast1:factact-staging-pg17`
- proposed database `factact_staging` (not created by this change)
- private IP only; existing `factact-staging-vpc`, `factact-staging-run`, and PSA

Current instance read-back: PostgreSQL 17.11, Enterprise zonal, `db-custom-1-3840`, 20 GiB SSD, backup/PITR/deletion protection enabled.

## Execution modes

The default is `MIGRATION_MODE=preflight`. It verifies the fixed target, immutable manifest, CLI version, principal, PostgreSQL version, row security, migration history and unexpected objects. It performs no business write.

Apply additionally requires all of:

- `MIGRATION_MODE=apply`
- `MIGRATION_APPLY_APPROVED=true`
- a unique approved `MIGRATION_APPROVAL_ID`
- `MIGRATION_SECURITY_GATE=APPROVED` (hosted) or `ISOLATED_TEST_APPROVED` (disposable acceptance only)
- exact commit/tree/manifest/target values

An advisory lock prevents concurrent execution. A second exact run is a Supabase-managed no-op and must still pass the complete post-read-back.

## Hosted command contract

The Job entrypoint is `scripts/cloud-sql-migration-runner.ts`. Supply the following as environment or Secret-backed values; never place the password in `MIGRATION_DATABASE_URL`:

```text
MIGRATION_ENVIRONMENT=hosted
MIGRATION_DATABASE_URL=postgresql://factact_migrator@127.0.0.1:<explicit-port>/factact_staging
MIGRATION_DATABASE_PASSWORD=<Secret value>
MIGRATION_TARGET_PROJECT=pj-factact
MIGRATION_TARGET_INSTANCE=factact-staging-pg17
INSTANCE_CONNECTION_NAME=pj-factact:asia-northeast1:factact-staging-pg17
MIGRATION_APPLICATION_COMMIT=d2ef290a4a186423fba85d5b7e06e7ff2ecec273
MIGRATION_APPLICATION_TREE=b65b236389959524e92b3b6b46aa27f10f7ac19e
```

The embedded, digest-pinned Cloud SQL Auth Proxy binds `127.0.0.1`, uses `--private-ip`, and terminates when the runner exits. The Job timeout and max retries must be explicitly configured as `1` execution / `0` retries at GCP creation time.

## Fail-closed STOP conditions

Stop without cleanup of business objects, repair or retry when any of these differ:

- server is not PostgreSQL 17;
- target project, instance, connection name or database differs;
- principal attributes differ;
- migration files, hashes, count, order or existing history differ;
- an empty target contains unexpected business schemas or roles;
- backup/PITR/recovery evidence or independent security approval is absent;
- a concurrent migration holds the gate;
- image/SBOM/Trivy/CI/digest evidence is not the approved evidence;
- runtime, OIDC or migration credential separation cannot be independently read back.

After migration, require 73/73 history, 57/57 FORCE RLS, 49 executor functions, 27 runtime RPCs, zero PUBLIC/OIDC/migrator executor EXECUTE, fixed search paths, exact ADMIN-only memberships and Registry preflight `RETURN_INSTALLED`.

## Failure and rollback

Each existing migration retains its own transaction boundary. On interruption, record the exact committed ledger and unapplied suffix. Do not automatically retry, delete the database, remove roles, run a down migration or repair history. Recovery is a separate decision based on the pre-run backup/PITR point and captured ledger. Destructive restore requires separate approval.

Evidence excludes passwords, tokens, personal identifiers and full connection strings. Preserve timestamps, image/manifest digest, approval ID, target identity, before/after history counts, read-back counts, exit status and cleanup status.

## D3-D isolated acceptance

`scripts/cloud-sql-migration-runner-acceptance.sh` uses uniquely named disposable Docker resources and PostgreSQL 17. It validates empty preflight, explicit approval, 73 migrations, exact no-op replay, concurrency denial, principal drift, unexpected schema and wrong target. It removes only its own container and network. It must run on `atlib-test-runner` with an immutable PostgreSQL digest and a scanned runner image.

