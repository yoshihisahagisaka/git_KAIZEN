# FACTACT D3-J2-R1 Grant Executor evidence

Date: 2026-12-12 (Asia/Tokyo)

## Scope and fixed boundary

This change adds forward Migration 75 only. Migrations 001–074, the Identity Executor,
application authentication, and the business Authority model are unchanged. No Hosted
database, IAM, Secret, Traffic, or application resource was modified.

The application source fixed into the runner is commit
`8e29db33130fe6d86c274535d4566161ced15a93`, tree
`0f0c1f57e87b3e55d1842c2442373a764d7876d9`. The migration manifest SHA-256 is
`11221a77efe665ab523244af7489f8de65d7d60ff7337aedb318527a10cf5fc6` and the ACL
ledger SHA-256 is `e89deb7041ce5f1d9f467b5da501772ad77dfe8566cb25cec5b4a898a16b8d53`.

## Migration 75

`20261212000100_grant_executor_finalization.sql` creates the NOLOGIN,
NOSUPERUSER, NOBYPASSRLS, NOINHERIT `factact_grant_executor`. Ownership is limited
to four functions:

- `factact_private.require_scoped_grant_approver`
- `factact_private.issue_scoped_actor_grant`
- `factact_private.revoke_scoped_actor_grant`
- `factact.audit_scoped_actor_grant_change`

Runtime EXECUTE is limited to issue and revoke. PUBLIC, OIDC Minter, and Migrator have
no unnecessary EXECUTE. Fourteen tenant-scoped policies and column-level privileges
support the closed function boundary; no table-level privilege is granted. Tenant context
comes from the verified session and is restored on success and exception. Cross-tenant
revoke does not disclose existence. Existing locks, idempotency, receipts, audit events,
and transaction rollback remain in place.

## PostgreSQL 17 and application acceptance

- Non-superuser Grant management: 11/11 PASS (the required ten cases plus explicit
  context/ACL boundary regression).
- HTTP Grant management: 4/4 PASS.
- Hosted Grant Approver bootstrap candidate: 3/3 PASS.
- Unit: 151/151 PASS.
- DB/Golden: 514/514 PASS across 53 files.
- Browser: 58/58 PASS.
- Typecheck and Build: PASS.
- `git diff --check`: PASS.

The database suite includes the existing Registry, SUPPORT, Procedure, JOIN, Device,
Authority, and audit paths. No test expectation was weakened.

## Migration Runner acceptance

The fixed Runner recognizes only EMPTY, exact BASELINE_74, and exact INSTALLED_75 for
this forward change. On disposable PostgreSQL 17 it passed:

- 0 -> 75 and 75 -> 75 no-op;
- exact 74 -> 75 and 75 -> 75 no-op;
- synthetic Migration 75 failure with rollback to exact BASELINE_74;
- FORCE RLS 57/57;
- existing Executor functions 49 and Runtime RPCs 27;
- Identity Executor functions 10;
- Grant Executor functions 4, policies 14, Runtime EXECUTE 2;
- PUBLIC/OIDC/Migrator unnecessary EXECUTE 0;
- ADMIN-only memberships and temporary SET privilege recovery;
- manifest, ACL ledger, target, principal, concurrency, CLI, proxy, and approval
  fail-closed cases.

The completed local image identity (not an Artifact Registry digest) was BuildKit index
`sha256:f25d42f07ba29546165e1feab524cd3f635faa9d6002a431f6f1419d97210dc2`,
linux/amd64 manifest `sha256:bcf420ecd33f0a3b752941271675c02707e635ad085596779ee670faea0fc90d`,
and config `sha256:1e6edcd413d1373090a11f6f261db4fce37b8b7d53290e0132ee69fda26fe605`.
It ran Node.js 24.23.0, Supabase CLI 3.5.0, and UID/GID 65532.

The current Trivy database reported CRITICAL 0 / HIGH 0. CycloneDX SBOM SHA-256 is
`a919a1521001dc9d822a3c4aa1740c25a91d85625249369bb49406c590fba0da`;
Trivy JSON SHA-256 is
`f612e75a13b6f39c0a55aad1345ac480919a20712c4c5f62027adad31b2d38f2`.
The evidence archive SHA-256 is
`18bd1463dad130edc6a9be798b0b757aaf7ef0a57adf07979498d421dad4046e`.

All D3-J2-R1 VM containers, networks, images, archives, and temporary directories were
removed. Independent read-back found no matching residual asset.

## Hosted Grant Approver candidate

`scripts/hosted-grant-approver-bootstrap.ts` is a Hosted-only candidate and does not
relax the local bootstrap. It requires an explicit approval record and a fresh (maximum
ten-minute) verified Google proof; issuer, subject, and email must match the existing
ACTIVE login-default Identity and ACTIVE Operator. It performs one transaction under an
advisory lock, creates only exact temporary policies, writes the approver plus bootstrap
audit atomically, and checks that no Role, Identity, Authority, or Scoped Grant was
created or changed. Exact replay is idempotent; mismatch and stale proof fail closed.

Before Hosted execution, Product Owner approval must fix the existing Identity,
Operator, tenant, approval ID, proof path, exact Runner registry digest, and exact
BASELINE_74 read-back. Hosted Apply must use the separately approved Migration Job,
Migration credential only, one task, parallelism one, retry zero, fixed timeout, backup,
and rollback STOP conditions. Approver registration is a separate approval after
Migration 75 read-back; no Grant issuance is included.

## Remaining gates

- Registering the Runner image, Hosted Migration 75 Apply, and Hosted Grant Approver
  registration are not performed and require separate Product Owner approval.
- SECURITY_NO_GO, Merge NO-GO, and formal service-start NO-GO remain in force.
