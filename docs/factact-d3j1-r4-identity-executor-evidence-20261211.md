# FACTACT D3-J1-R4 Identity Executor forward migration evidence

## Scope and decision

This record appends the D3-J1-R4 result. It does not replace the historical
D2-C, D3-C, D3-H, D3-I2 or D3-J1 evidence. The accepted fix is a forward-only
Migration 74. Migrations 001-073, the Application image, Hosted database and
Hosted traffic were not changed in this work.

The implementation continues to use FACT FIRST, Authority First, FORCE RLS,
the bounded Executor pattern and the existing Supabase migration ledger. It
does not add a parallel identity store or an administrative API.

## Fixed source

- Migration source commit: `464ace519be02931e86ed66ebc10399a213870b6`
- Migration source tree: `0e7af2036cee33e6589cf75754fe554ff135952a`
- Migration 74: `20261211000100_identity_session_executor_finalization.sql`
- Migration 74 canonical CRLF SHA-256:
  `5454e612b18d0dff3e844164bc388c7a68edccb4161c81a04bfc533b2d2ff91e`
- Migration manifest normalized-LF SHA-256:
  `5b872afad083dfed8cb26b9f39dfa5a53c9055819cf718a565e3e9532ed81e70`
- ACL ledger normalized-LF SHA-256:
  `383edd7dae21a65293fc32fdff5c313a05ec410eeec5aeb8cace8e224ac00bf5`

The existing 73 manifest entries, versions and canonical hashes remain
unchanged. The runner canonicalizes SQL line endings for hashing so the fixed
Windows-authored manifest is reproducible in its Linux image.

## Migration 74 boundary

Migration 74 creates the non-login, non-inheriting,
non-BYPASSRLS `factact_identity_executor`. It transfers exactly ten existing
Identity/Session SECURITY DEFINER functions, fixes their search path, removes
PUBLIC execution and gives only the existing callers their required EXECUTE:

- Runtime: nine Identity/Session functions.
- OIDC Session Minter: `create_verified_session` only.
- Migrator: no operational EXECUTE.

The Executor receives only the table/column privileges required by those ten
functions. Two ACTIVE-row SELECT policies cover `tenants` and `operators`.
Runtime and OIDC cannot inherit or SET ROLE to the Executor. The Migration
Principal retains only an ADMIN-only, SET-false, INHERIT-false maintenance
membership. No broad Tenant read, PUBLIC grant, BYPASSRLS or FORCE RLS
exception is introduced.

Static review found other SECURITY DEFINER functions, but their business
Executor finalization is already covered by the existing 49-function ledger.
No unrelated owner or policy change was mixed into Migration 74.

## Runner state and ledgers

The runner accepts only these exact histories:

- `EMPTY`: zero migrations and the existing empty-target contract.
- `BASELINE_73`: exactly the original 73 versions plus the existing business
  RLS/ACL/role contract, with no partial Identity Executor residue.
- `INSTALLED_74`: exactly all 74 versions and both business and identity
  ledgers.

Hosted apply is permitted only from exact `BASELINE_73`. Partial history,
same-count/different-version history and partial Identity Executor objects
fail closed.

The existing business ledger remains 49 Executor-owned functions, 27 Runtime
RPCs and four ADMIN-only memberships. The added identity ledger requires ten
functions, nine Runtime calls, one OIDC call, two policies, one ADMIN-only
membership and exact table/column ACLs.

## Isolated PostgreSQL 17 acceptance

Final run marker:

`D3D_ACCEPTANCE_PASS run_id=d3d-20261211080319-516674`

The fixed PostgreSQL 17 container and Supabase CLI 3.5.0 exercised:

1. Empty non-SUPERUSER database `0 -> 74` and exact `74 -> 74` no-op.
2. Fresh independent cluster with exactly migrations 1-73.
3. Synthetic Hosted-equivalent ACTIVE Tenant, SCOPED Operator, login-default
   Google identity and bootstrap Audit, with temporary policies removed before
   commit and no Grant.
4. Pre-fix reproduction: administrative identity exists, Runtime resolves
   zero rows under FORCE RLS, and OIDC verified-session creation fails closed.
5. Exact `BASELINE_73` preflight with 57/57 FORCE RLS, 49 Executor functions,
   27 Runtime RPCs, no unwanted EXECUTE and four business ADMIN-only
   memberships.
6. A synthetic failure inside Migration 74 through the real Supabase CLI.
   The ledger remained 73; the Executor role, policies and owner changes were
   rolled back. No migration repair or manual ACL repair was used.
7. Runner apply of Migration 74 only: `BASELINE_73 -> INSTALLED_74`.
8. Tenant, Operator, identity and bootstrap Audit remained unchanged.
9. Runtime identity/context resolution; OIDC verified-session mint; Runtime
   session read, context list and logout all succeeded.
10. Exact `INSTALLED_74 -> INSTALLED_74` no-op.

Final read-back: 74 migrations, 57/57 FORCE RLS, 49 business Executor
functions, 27 Runtime RPCs, PUBLIC/OIDC/Migrator unwanted business EXECUTE 0,
49 fixed search paths, four business ADMIN-only memberships, ten Identity
Executor functions, two identity policies and one identity ADMIN-only
membership.

## Completed image security evidence

- Local linux/amd64 manifest:
  `sha256:c9c922fd2138833159d7bbcfeeaf2ca582cbd3a79862897bf4429c111729956f`
- Image config:
  `sha256:73e51dbaa1a923d2d60cd948e82051760d096783cbad886693cabeba66f2569b`
- SBOM SHA-256:
  `db00a60ce92ed0658f57d191f80c0cd127d623de0c1fafbc279bb8e2f4f39018`
- Trivy JSON SHA-256:
  `dce93e378876de77ae020903e11e58fce7df329b94a37bf29b2c0b23ce41e9dd`
- Trivy: CRITICAL 0, HIGH 0.
- Node.js: 24.23.0.
- Supabase CLI: 3.5.0.
- Runtime UID/GID: 65532/65532.

The local manifest list produced by Docker is not a Registry OCI index and
must not be used as the Hosted image reference. Registry registration and
independent Registry digest read-back remain part of the separately approved
Hosted apply execution.

## Hosted single-apply approval package

Fixed target remains:

- Project: `pj-factact`
- Cloud SQL: `factact-staging-pg17`
- Database: `factact_staging`
- Expected start: exact `BASELINE_73`
- Current traffic: 100% `factact-private-d3i2-0914275c`
- Secret-v2 revision: 0% `factact-private-d3j1r2-oidc`
- Application OCI index:
  `sha256:0553079f5a09d5d5ba7ed6663f3fbbe7c4b63967abfc45d6650390f43f857a1a`

Before any Hosted apply, the approval must fix the final Runner commit/tree,
Registry OCI index and amd64 manifest, Registry security read-back, immutable
Job definition hash and an approval ID. The existing safe Cloud Shell Registry
path is to be reused; Cloud Build API is not required.

The apply Job must use task 1, parallelism 1, retry 0, the existing Migration
SA and migration-only credential, Private IP/Direct VPC, fixed manifest and
ledger, and a single explicitly approved apply. A successful apply requires
independent read-back and one no-op verification. The one-time Job is removed
after evidence capture; the old 73-migration preflight Job is not repurposed.

Backup and PITR must be healthy and the latest recoverable point recorded
before apply. Recovery is stop-and-assess first: no automatic down migration,
repair, database deletion, role sweep or destructive restore. Application
traffic remains on the existing revision until the separately approved Google
SSO and logout acceptance after Migration 74.

STOP on any target, principal, history, manifest, ledger, backup/PITR, image,
Job hash, lock, proxy, CLI, ACL/RLS or security mismatch. Hosted apply,
traffic change, Application rebuild/deploy, Merge and service-in were not
performed by D3-J1-R4.

## Test status and retained gates

- Typecheck: PASS.
- Unit: 27 files / 151 tests PASS.
- Build: PASS.
- Isolated Migration Runner acceptance: PASS.
- Local Windows Browser attempt: environment FAIL before application setup
  (`uv_os_get_passwd` returned `ENOMEM`); no Browser assertion executed.
  GitHub CI is the authoritative clean environment result for Browser/DB.
- `git diff --check`: PASS.

`SECURITY_NO_GO` and formal service-in `NO-GO` remain in force. Hosted
Migration 74 requires a separate explicit approval after all immutable image,
Job, backup and read-back values are fixed.

## D3-J1-R5 Hosted single apply and SSO acceptance — 2026-12-12

Product Owner approval fixed the D3-J1-R5 execution to one Hosted application
of Migration 74, followed by SELECT-only read-back. Migrations 001-073 were not
reapplied, the Application image was not rebuilt, and no Operator, Identity or
Grant record was changed.

### Immutable runner and backup

- Runner source commit/tree:
  `44f5d3b39cb1588dbc6e12d608dc143f895e9263` /
  `3d46838d2aca99b39c9ca1d17c90af9099636e4a`.
- Registry image:
  `asia-northeast1-docker.pkg.dev/pj-factact/factact-staging/migration-runner@sha256:b45207c6e3676b4be0736899bee07a19c203c336d1d87c44c0a570d78ea73249`.
- Registry image config:
  `sha256:2ffecd0ed88e60b6c0b0a36b7df99ec29613ddbe8c7d8924620f828b6a03c5f5`.
- SBOM SHA-256:
  `b2f659dcfef384f92abe10b9e7842c0952677b3d0b3ae05605a24ebaaabbd98a`.
- Trivy JSON SHA-256:
  `64595d71eddc7193d12800bdc688635d37f9d714fa1b7bfda40689789face901`;
  CRITICAL 0 / HIGH 0 with a fresh database.
- Runtime: Node.js 24.23.0, Supabase CLI 3.5.0, UID/GID 65532/65532.
- On-demand Cloud SQL backup `1797014254895` completed `SUCCESSFUL` before
  apply (2026-12-12 03:37-03:39 JST). Existing backup/PITR and deletion
  protection remained enabled.

### Hosted execution

Temporary Jobs used the existing Migration SA, Secret version 1, Direct VPC,
Private IP, task 1, parallelism 1, retry 0 and 1200-second timeout. The
existing `factact-staging-migration-preflight` Job remained generation 3 and
was not repurposed.

1. Preflight execution `factact-d3j1r5-preflight-7zshx` returned `PASS` with
   exact `BASELINE_73`, migrations 73 to 73, 57/57 FORCE RLS, 49 business
   Executor functions, 27 Runtime RPCs, zero unwanted EXECUTE and four
   business ADMIN-only memberships.
2. Apply execution `factact-d3j1r5-apply-5z7vr` ran once with approval ID
   `PO-D3J1-R5-MIGRATION74-20261212`. It returned `PASS`, exact
   `BASELINE_73 -> INSTALLED_74`, ten Identity Executor functions, two
   identity policies and one identity ADMIN-only membership in addition to
   the unchanged business ledger.
3. Post-apply SELECT-only execution `factact-d3j1r5-preflight-hd8ln` returned
   `PASS`, exact `INSTALLED_74 -> INSTALLED_74`, and the same RLS/ACL/Role
   read-back. Apply was not rerun as a no-op.

Both temporary Jobs were deleted after evidence capture. The Registry image
was retained as the immutable execution artifact. The temporary Cloud Shell
OCI archive, local Docker tag and temporary `skopeo` package were removed;
the host-file pin used only during Registry transfer was restored and its
backup removed.

### Google SSO, Session and logout

After all database gates passed, canonical traffic was moved from
`factact-private-d3i2-0914275c` to the already-ready
`factact-private-d3j1r2-oidc` revision. This changed traffic only; the accepted
Application OCI index
`sha256:0553079f5a09d5d5ba7ed6663f3fbbe7c4b63967abfc45d6650390f43f857a1a`
was not rebuilt. The revision continued to reference OIDC client Secret
version 2, Runtime/OIDC database Secret version 1 and the fixed Cloud SQL
Proxy digest. IAP remained enabled and the only Cloud Run Invoker was the IAP
service agent.

The Product Owner performed one new Google login. The callback returned 302,
`GET /api/session` and scoped Session/Support/Knowledge APIs returned 200, and
the ADMIN-only operator-policy API returned 403. This proves the registered
Identity resolved, an authenticated DB Session was created, SCOPED authority
was retained and no automatic ADMIN elevation occurred. The Product Owner
then logged out; `POST /auth/logout` returned 200 and the UI returned to the
login screen. Pre-login `GET /api/session` returned 401, preserving the
protected unauthenticated boundary. Tokens, Google subject and credentials
were not recorded in this evidence.

Migration 74, Google SSO, Session creation, SCOPED authority and logout are
accepted for this Hosted staging candidate. `SECURITY_NO_GO`, formal
service-in `NO-GO`, Merge `NO-GO`, production data input `NO-GO` and external
notification `NO-GO` remain in force.
