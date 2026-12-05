# FACTACT D3-A Cloud SQL Role Probe approval package

Status: **PREPARED / CLOUD SQL CREATE NO-GO / HOSTED MIGRATION NO-GO**

Date: 2026-12-05

Canonical candidate: PR #203, commit `d2ef290a4a186423fba85d5b7e06e7ff2ecec273`, tree `b65b236389959524e92b3b6b46aa27f10f7ac19e`.

## 1. Source Fit/Gap

PostgreSQL 17 documents that a non-superuser `CREATEROLE` creator receives an
automatic membership in the new role with `ADMIN TRUE / SET FALSE / INHERIT
FALSE`, granted by the bootstrap superuser. FACTACT intentionally relies on
that relationship and does not relax it for Cloud SQL.

The same Cloud SQL-dependent invariant occurs in exactly these current files:

| File | Dependency |
|---|---|
| `20261110001100_registry_executor_finalization.sql` | Creates the first Executor, removes the temporary self-grant, and requires one bootstrap-superuser-granted ADMIN-only membership. |
| `20261205000100_executor_function_acl_finalization.sql` | Requires the same relationship for all four Executors before ACL repair and in the final catalog gate. |
| `scripts/registry-migration-preflight.ts` | Reports installed state as GO only when the relationship has the same options and a `rolsuper` grantor. |

No other current migration or script contains the grantor-`rolsuper` predicate.
Cloud SQL exposes `cloudsqlsuperuser` to the customer administrator but retains
internal system roles including a superuser. Documentation alone does not prove
which role appears as `pg_auth_members.grantor`; D3-A must measure it before any
FACTACT migration.

## 2. Probe contract

Run `scripts/cloud-sql-role-probe.sql` with `psql -X -v ON_ERROR_STOP=1` only on
the separately approved empty probe database. The script:

1. requires PostgreSQL 17;
2. requires a LOGIN, CREATEROLE, NOSUPERUSER, NOCREATEDB, NOREPLICATION,
   NOBYPASSRLS, NOINHERIT principal;
3. uses collision-resistant probe-only role and schema names;
4. confirms the automatic membership and its superuser grantor;
5. reproduces temporary self-grant, `SET LOCAL ROLE`, Executor-owned function,
   deny-by-default ACL and exact Runtime RPC grant;
6. rejects Runtime/OIDC Executor switching and OIDC RPC execution;
7. removes the temporary self-grant and verifies the final ADMIN-only relation;
8. always rolls back, then proves that no role, schema or function remains.

The probe does not apply any of the 73 migrations, create FACTACT schemas, seed
data, use customer data or weaken a role condition. Connection failure, catalog
drift, unexpected grantor, cleanup residue or any SQL warning/error is STOP.

### Local PostgreSQL 17 rehearsal

The final script was executed against a fresh Embedded PostgreSQL 17.10 cluster
using a LOGIN/CREATEROLE/non-superuser migration principal. The normal probe,
explicit `P0001` failure injection, connection-close rollback and independent
zero-residue read-back passed. ACL changes are deliberately executed while the
Executor owner role is active; attempting them after `RESET ROLE` reproduces the
non-owner warning and unsafe default PUBLIC grant that Migration 73 repairs.

## 3. Proposed dedicated instance

These values are a request for the next explicit approval, not executed state.

| Item | Proposed value |
|---|---|
| Project / region | `pj-factact` / `asia-northeast1` |
| Instance | `factact-staging-pg17` |
| Database version | PostgreSQL 17 |
| Edition / availability | Enterprise / zonal (Synthetic Staging) |
| Machine | dedicated-core, 1 vCPU / 3.75 GiB (`--cpu=1 --memory=3840MiB`) |
| Storage | 20 GiB SSD, automatic storage increase enabled |
| Network | private IP only, `factact-staging-vpc`, PSA `factact-staging-psa` |
| Public IP | disabled |
| Backup | automated daily backup enabled |
| PITR | enabled explicitly; 7-day transaction-log retention candidate |
| Deletion protection | enabled at Cloud SQL API and IaC layers |
| Probe database | `factact_role_probe` |
| Future staging database | separate `factact_staging`; not created during probe |

The same instance may later host Synthetic Staging only if post-probe read-back
shows zero probe roles, schemas, functions and databases other than the approved
empty targets. Probe failure, ambiguous cleanup or unexpected pre-existing
objects makes the instance non-reusable until a separately approved recovery.

## 4. Identity and connection boundary

Required dedicated identities:

- infrastructure administrator: creates approved resources only;
- migration service account: Cloud SQL Client access for the migration job;
- runtime service account: Cloud SQL Client access for the serving revision;
- no Default Compute Service Account dependency;
- PostgreSQL migration principal separate from `factact_runtime` and
  `factact_oidc_session_minter`.

The currently validated proxy candidate is
`gcr.io/cloud-sql-connectors/cloud-sql-proxy@sha256:d3e789e2d9fab9a3fdcb7c177dec9d42f76ccab97dd488e252290f3f3010a116`
(v2.28.0, linux/amd64, UID 65532, HIGH 0, CRITICAL 0). Re-scan it immediately
before use. Connect through private IP; do not add an authorized public network.
Credentials are process-scoped Secret Manager inputs and are never written to
Git, evidence, command history or the Cloud Run revision for the migrator.

## 5. Execution outline after approval

Resource commands below are documentary and must not be run without a new Go.
Exact flags must be checked against the installed `gcloud` version first.

```text
gcloud sql instances create factact-staging-pg17 \
  --project=pj-factact --region=asia-northeast1 \
  --database-version=POSTGRES_17 --edition=ENTERPRISE \
  --cpu=1 --memory=3840MiB --storage-type=SSD --storage-size=20 \
  --storage-auto-increase --availability-type=ZONAL \
  --network=projects/pj-factact/global/networks/factact-staging-vpc \
  --no-assign-ip --deletion-protection \
  --backup-start-time=18:00 --enable-point-in-time-recovery \
  --retained-transaction-log-days=7

psql -X "$PROBE_DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f scripts/cloud-sql-role-probe.sql

psql -X "$PROBE_DATABASE_URL" -v ON_ERROR_STOP=1 \
  -v d3a_inject_failure=true -f scripts/cloud-sql-role-probe.sql
```

Before connection, read back the project, region, instance connection name,
private IP, public-IP absence, PostgreSQL version, backups, PITR, deletion
protection, service-account IAM and pinned proxy digest. Never print URLs or
passwords. After the probe, independently query `pg_roles`, `pg_auth_members`,
`pg_namespace` and `pg_proc`; all probe names must be absent.
The failure-injection invocation is expected to exit nonzero. That nonzero exit
is PASS only when a new connection proves the same zero-residue condition.

## 6. Cost and lifecycle

Cloud SQL bills CPU, memory, storage, backups and network separately by region.
For planning, one continuously running zonal 1-vCPU/3.75-GiB Enterprise instance
plus 20 GiB SSD and modest backups is expected to be approximately USD 55-90 per
month before tax and currency conversion. This is not a quote; obtain the Tokyo
SKU/Calculator read-back immediately before the creation approval.

- Probe-only alternative: create, validate, retain evidence and delete after a
  separately approved final backup/export decision.
- Shared staging alternative: keep the instance only after zero-residue proof,
  then create the staging database under a separate Go.
- Cloud SQL cannot be stopped indefinitely without storage/backup charges;
  deletion is destructive and always requires separate approval.

## 7. STOP conditions

- target project, network, region or database is not exact;
- PostgreSQL is not version 17;
- principal attributes differ from the probe contract;
- automatic membership has no superuser grantor or has unexpected options;
- temporary `SET` membership cannot be removed independently;
- Runtime or OIDC can switch to Executor or execute an unapproved function;
- transaction rollback leaves any probe object;
- private-only connectivity, backups, PITR or deletion protection cannot be
  read back;
- any actual FACTACT migration, seed, deploy or external notification would be
  required to complete the probe;
- current Distroless security gate remains NO-GO.

## 8. D4 SONIX operational readiness

| Owner | Remaining work |
|---|---|
| Development | Reconcile existing customer-import preview, Procedure/FAQ publication, MOT/TEL adapter, Teams intent, reporting/XLSX, monitoring and recovery assets; do not add a parallel ledger. |
| SONIX | Supply the actual customer/person files and encoding/columns; MOT/TEL Windows URL-expansion behavior; approved scripts/manuals/FAQ; test accounts and the intended Teams recipients. |
| atLIB operations | Approve service roster, Operator/Reviewer roles, Knowledge review owners, training completion, escalation/handoff, backup/restore and incident procedures. |
| Hosted Staging acceptance | Private Cloud SQL/Run connectivity, OIDC identities, MOT/TEL real-device reception and redaction, Teams channel/guest mention, browser push, Excel desktop, restore and revision rollback rehearsal. |

No placeholder document is an approved operational procedure. No real customer
data or external notification is permitted during D3-A.

## 9. Current decision

- Role Probe package: prepared, not executed on Cloud SQL.
- Cloud SQL instance/IAM/resource creation: **NO-GO pending explicit approval**.
- Hosted Migration/seed/deploy: **NO-GO**.
- Distroless: `libssl3t64 3.5.9-1~deb13u1`; Debian fixed version is
  `3.5.10-1~deb13u1`; **SECURITY_NO_GO remains**.

## 10. References

- PostgreSQL 17 role attributes and automatic creator membership:
  <https://www.postgresql.org/docs/17/role-attributes.html>
- Cloud SQL PostgreSQL users and managed roles:
  <https://docs.cloud.google.com/sql/docs/postgres/users>
- Cloud SQL pricing:
  <https://cloud.google.com/sql/pricing>
- Cloud SQL PITR:
  <https://docs.cloud.google.com/sql/docs/postgres/backup-recovery/configure-pitr>
- Cloud SQL deletion protection:
  <https://docs.cloud.google.com/sql/docs/postgres/deletion-protection>
