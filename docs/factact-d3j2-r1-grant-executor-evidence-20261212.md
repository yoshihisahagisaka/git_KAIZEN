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

- Hosted Grant Approver registration is not performed. It remains a separately approved
  operation after the fixed Identity, Operator, tenant and fresh Google proof are
  independently read back. No Scoped Grant issuance is included.
- SECURITY_NO_GO, Merge NO-GO, and formal service-start NO-GO remain in force.

## D3-J2-R2 Hosted Migration 75 acceptance

Product Owner approval covered immutable Runner publication, one Hosted preflight,
one Migration 75 Apply, independent read-back, one post-Apply SELECT-only preflight,
and cleanup. The fixed migration source remained commit
`8e29db33130fe6d86c274535d4566161ced15a93`, tree
`0f0c1f57e87b3e55d1842c2442373a764d7876d9`. Migration 75 SHA-256 was
`8d93745444253908b94743fdd99b6d4787dc17dd5a68a9497ca8f37cea7c6570`;
the 75-file manifest and ACL ledger remained
`11221a77efe665ab523244af7489f8de65d7d60ff7337aedb318527a10cf5fc6`
and `e89deb7041ce5f1d9f467b5da501772ad77dfe8566cb25cec5b4a898a16b8d53`.

The completed image ran Node.js 24.23.0, Supabase CLI 3.5.0 and UID/GID 65532.
Artifact Registry read-back fixed:

- OCI index `sha256:97fd0f778cf9b8b4232b1f464829463446255fb2d8506535585f7e28c90a1b6c`;
- linux/amd64 manifest `sha256:a4707c01d84af5916c21ee057c6df704b1f8e558e8bbc56d9a17d61c64da1577`;
- image config `sha256:1e6edcd413d1373090a11f6f261db4fce37b8b7d53290e0132ee69fda26fe605`.

The build archive SHA-256 was
`bd71369fc0734d700abc95928594bb02194f897d35179ef0c6e63c4b94bee882`.
CycloneDX SBOM SHA-256 was
`d0292bf327128227e68ae47f0444b17802de648f4526724c3c3ea19e3babd210`;
Trivy JSON SHA-256 was
`d8633b7965e046ec8af16150c04f35e6479e8511b96541f039f840b67dce0df0`,
with CRITICAL 0 and HIGH 0. Registry publication used the authenticated local gcloud
credential helper and pinned official `crane` v0.22.1. No credential or Docker config was
sent to the build VM.

Temporary preflight Job definition SHA-256 was
`14e344e1de38310ae33140c262d393b8f22fef5b90af7986e3de8b26d03a0a3c`.
Execution `factact-d3j2r2-preflight-8p8hx` returned runner PASS with exact
`BASELINE_74` before and after, FORCE RLS 57/57, business Executor functions 49,
Runtime RPCs 27, Identity Executor functions 10, Identity policies 2, existing
ADMIN-only memberships 5 in total, and zero unwanted PUBLIC/OIDC/Migrator EXECUTE.

On-demand backup ID `1797061675110` completed SUCCESSFUL from
`2026-12-12T07:47:55.120Z` to `2026-12-12T07:49:26.335Z`. Restore was not performed
and remains a separate destructive-operation approval.

Temporary Apply Job definition SHA-256 was
`5f7ca2ab4b052af1a55925e39db7d19dbe37905b0717d5f6ab5a2580e5d289e5`.
The one authorized execution `factact-d3j2r2-apply-glhv7`, approval ID
`PO-D3J2-R2-MIGRATION75-20261212`, returned runner PASS. It moved history from exact
74 to exact 75 and `BASELINE_74` to `INSTALLED_75`. It did not reapply migrations
001-074. Read-back confirmed the four Grant Executor functions, fourteen exact
tenant-scoped policies, two Runtime EXECUTE entries, zero table-level grants, the
column-level ledger, one Grant ADMIN-only membership, existing business/Identity
Executor contracts, and zero unwanted PUBLIC/OIDC/Migrator EXECUTE.

Post-Apply execution `factact-d3j2r2-preflight-gx7mh` returned runner PASS with
75 before and 75 after and exact `INSTALLED_75` no-op state. The Runner's fixed ACL
ledger performed the independent SELECT-only comparison of function ownership,
security-definer/search-path attributes, exact policies, table/column privileges,
Runtime allowlist and role memberships. No manual SQL, repair or ACL correction was
used.

Both temporary Jobs were deleted and independently confirmed absent. The temporary
OS Login key, IAP tunnel, VM image and VM files were removed without changing the
pre-existing SSH keys. The permanent preflight Job, Cloud SQL instance/database,
Migration Secret version 1, service accounts, private network, Registry image and
applied Migration 75 remain. The serving Application revision, Traffic, IAP, OAuth,
Identity, Operator and Grant state were not changed.

## D3-J2-R2 Hosted Grant Approver approval package

The existing Hosted bootstrap candidate remains the only proposed registration path.
Before a later execution, an approval record must fix the Hosted target, immutable
bootstrap asset, existing tenant/Operator/Identity, approval ID and fresh Google proof.
The proof must be within ten minutes and its issuer, subject and email must exactly match
the existing ACTIVE login-default Identity and ACTIVE Operator. The execution must use
one connection and one transaction, an advisory lock, exact temporary tenant policies,
atomic approver/audit insertion, rollback on every failure and post-transaction policy
cleanup read-back. Exact replay is idempotent; stale proof, mismatch, second approver,
unexpected pre-existing receipt or changed Identity fails closed.

Registration must not create or modify an Operator, Identity, Role, Authority, Scoped
Grant or management receipt. Credentials and personal identifiers must not be written
to logs or evidence. Registration and any later Grant issuance remain separate approval
gates.

## D3-J2-R3 registration residual gate

The existing one-shot bootstrap transaction was retained and minimally hardened before
Hosted execution. The executable wrapper now fixes the exact GCP project, project
number, Cloud SQL instance/connection and `factact_staging` database; starts the pinned
Cloud SQL Auth Proxy on the private path; and requires PostgreSQL 17, exact Migration
history 75 with latest version `20261212000100`, FORCE RLS 57/57 and the dedicated
`factact_migrator` attributes (non-SUPERUSER, CREATEROLE, non-BYPASSRLS).

Inside the transaction, the proof freshness and exact issuer/subject are rechecked only
after the advisory lock is acquired. The live principal is rechecked before temporary
policies are created. A residual bootstrap policy fails closed. Exact `EXISTS` requires
the same ACTIVE issuer/subject plus one Audit whose actor, approval ID and source all
match; a partial or altered Audit fails closed. Proxy termination is bounded on both
success and failure.

The isolated PostgreSQL 17 acceptance now contains five cases. They cover create plus
exact idempotent replay, stale/mismatched proof, injected-failure rollback and policy
cleanup, fixed Hosted target/Migration Principal rejection, exact existing Audit
validation, and invariance of Operator, Role, Identity, Scoped Grant and management
request counts. Typecheck and all five cases pass. This preparation does not itself
register the Hosted Grant Approver or issue a Grant; the concrete one-shot execution
still requires the Product Owner's explicit consolidated execution approval and a fresh
interactive Google proof.

## D3-J2-R3 Hosted single Grant Approver registration

The Product Owner approved execution record
`PO-D3J2-R3-GRANT-APPROVER-20261212` against fixed preparation HEAD
`1581b80a85717be960a88fa7038a4dede9205ed9`. The final one-shot wrapper commit was
`962e15018a62d0efac034b489c220fe1c899617d`; both GitHub CI runs
`48963793875` and `48963798165` completed successfully. Its isolated image was
accepted as nonroot `65532:65532`, Node.js 24.23.0, npm audit zero, and Trivy
CRITICAL 0 / HIGH 0. The temporary Registry digest was
`sha256:f3a6f2760177d3b28f1600c84dcd3dbcb86c8e398706810332fb281784f63cc1`.

The existing localhost Google verifier completed signature, issuer/subject, state,
nonce, PKCE and verified-email checks. No token or personal identifier was recorded in
logs or evidence. The fresh proof and existing Migration credential were passed to one
temporary Private-VPC Cloud Run Job through a single-use version of the existing
Migration Secret. Job execution `factact-d3j2r3-grant-approver-qfxqc` completed with
the fixed `CREATED` marker. The transaction rechecked proof freshness after the
advisory lock, resolved exactly one existing ACTIVE login-default Identity, retained
the atLIB Tenant and existing ACTIVE Operator, created one ACTIVE approver and one
bootstrap Audit, and issued no Scoped Grant.

Independent read-back initially demonstrated the intended FORCE RLS boundary: the
private approver row was visible to the Migration Principal while Audit and joined
Tenant/Operator rows were not. A final SELECT-only read-back used Tenant-limited
policies inside one transaction and rolled the transaction back. Execution
`factact-d3j2r3-grant-readback-r3-b4czp` confirmed ACTIVE approvers 1, bootstrap Audits
1, exact Identity/Operator/Audit binding 1, Scoped Grants 0, management requests 0,
Migration history 75 with latest `20261212000100`, FORCE RLS 57/57 and residual
temporary policies 0. No Operator, Identity, Role or Authority mutation statement was
part of the bootstrap transaction.

All four temporary Cloud Run Jobs were deleted, the single-use Migration Secret
version 2 was destroyed, the temporary Registry image/tag was deleted, the Google
proof was deleted, and the VM image/build/archive assets were removed. Both temporary
OS Login public keys were removed and independently read back as absent. The permanent
Cloud SQL instance/database, Migration Secret version 1, serving Application revision,
Traffic, IAP, OAuth, Tenant, Operator, Identity, Role and Authority remained unchanged.
The Auth Proxy metrics warning remains the accepted least-privilege observability gap;
no monitoring IAM was added.

This registration does not accept Grant issuance or formal service start.
`SECURITY_NO_GO`, merge NO-GO and formal service-start NO-GO remain in force.
