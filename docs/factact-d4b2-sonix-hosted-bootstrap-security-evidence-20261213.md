# FACTACT D4-B2 SONIX Hosted bootstrap residual and security evidence

Date: 2026-12-13 (Asia/Tokyo)

## Scope and fixed boundary

D4-B2 changes only the D4-B1 Hosted bootstrap assets and their tests. It does not change the
application, Migration 001-075, authentication, Authority, Hosted database, IAM, IAP, traffic,
or external delivery configuration. The starting commit/tree are
`c4b9109dd2ce3a10697ef171495ca82646c3bc63` /
`bf8c291057c402e6869f47366048cd0c6652f6dc`.

## Residual correction

The prerequisite bootstrap is split into two explicit transactions:

- Phase A creates only the three synthetic Organizations, two Caller Persons, Service,
  Contract Profile, and the two Organization Recipients. It requires the already registered
  Reception Operator and does not require or create Partner.
- Phase B creates only the Service Request channel and its exact Reception/Partner participants.
  It requires exact Phase A state plus the already registered portal-only Partner Operator.

Each phase has a distinct approval ID, audit event, advisory-lock transaction, temporary
tenant policy set, exact replay check, rollback, and policy-removal check. Customer A is the
provider Organization and the fixed Partner Organization is the channel partner. Participant
actor IDs, party roles, and permissions must match the approved manifest exactly.

The execution wrapper now fails closed before proxy startup unless all of these are exact:

- fixed Project, Project Number, Cloud SQL instance/connection name, and database;
- credential-free `factact_migrator` URL on `127.0.0.1` for `factact_staging`;
- PostgreSQL 17, non-superuser/no-inherit/non-bypass-RLS Migration Principal;
- exact ordered Migration 75 ledger and FORCE RLS 57/57;
- approved prerequisite manifest SHA-256.

Additional Operator registration rechecks the Google proof freshness after the advisory lock,
requires the active login-default Identity of the active registered Product Owner approver,
and accepts an exact replay only when the zero-role audit contract also matches.

## Regression evidence

- Typecheck: PASS.
- Unit: 155/155 PASS; the D4-B target/manifest gate has 4 focused cases.
- D4-B focused Golden: 7/7 PASS under non-superuser PostgreSQL 17.
- DB/Golden full regression: 523/523 PASS, 55 files; process and Embedded PostgreSQL exited normally.
- Browser full regression: 58/58 PASS.
- Build: PASS as the Browser suite prerequisite.
- `git diff --check`: PASS before commit.

The reviewed code commit is `57ae17e2db967ea9cb69c1b869121a30aa3a2436`, tree
`d31ba95d54285e972fc2d37dc4b2a9c597cdf9b0`.

## Completed image security gate

The completed image was built from the reviewed code commit on the existing
`atlib-test-runner`; no Windows Docker/Trivy installation, Cloud Build, registry push, Hosted
credential, or Hosted database was used. The fixed base and Cloud SQL Auth Proxy digests were
unchanged.

- Local OCI index: `sha256:288f7332bae0d1ed30d9e3f8f49aff426e4b915dd6e9227108ca5a5b1fd6c2c7`
- linux/amd64 manifest: `sha256:e33b89ece70671c4293047895c940fdc93d15798e1a748c8fe69f534939cdebd`
- Config: `sha256:6fd7bbaf90d77b0cfd5a520599c968c33b121ede5ea520917d373f6f8b245ffb`
- Node.js: `24.23.0`; UID/GID: `65532:65532`; entrypoint: `node /app/bootstrap.mjs`
- Unapproved startup: rejected before any connection.
- Config environment contains only PATH, Node/Yarn versions, NODE_ENV, and HOME; no credential
  or database URL is embedded. Image inspect SHA-256 is
  `6215ed2fbe880e6f76e62f99c69c15d90ea0b667a3f0672777d519ec48096405`; image history
  SHA-256 is `08bdf93a0d6dc0396591da293dc977a6be2288ecc29ab99801eb499bdffd639c`.
- CycloneDX: 227 components; SHA-256
  `97fcc10340a761c89a7f7adcc0c5027cd20ae7406d3f182072ecc1d00580238b`.
- Trivy 0.76.2 with the database refreshed at scan time: CRITICAL 0 / HIGH 0; JSON SHA-256
  `07864e2a661715ee236ed8db8ea57c1301f842f5a32ac5511aaced8380040de9`.
- Production npm audit: 0 vulnerabilities.

The non-superuser PostgreSQL 17 behavior was exercised by the completed TypeScript assets in the
523-test DB/Golden suite. The image's runtime identity, entrypoint, fixed target gate, manifest
gate, and unapproved-start rejection were exercised from the completed image. A real Hosted
connection was intentionally not used, and no Hosted write occurred.

The first silent full DB run was interrupted after the PostgreSQL child had exited but Vitest
did not emit its completion summary. The unchanged test command was rerun with the verbose
reporter only; it completed normally with 523/523 PASS. No test condition was weakened.

## First Reception Hosted acceptance package

The executing Product Owner must still supply and approve one Reception Google account. Its
issuer/subject must come from the existing verifier; email alone, a synthetic subject, shared
account, or injected Session is not accepted. The account must first be denied by IAP, then only
that account may be added temporarily, verified, and registered as one SCOPED Operator with no
Role. The fixed manifest SHA-256, fixed IDs/counts, backup/PITR state, image digest, and exact
approval record are required before either Phase runs.

The approved sequence is:

1. register Reception and independently read back Identity, Operator, zero Roles, audit, and no
   residual temporary policy;
2. run Phase A and exact replay; Partner is not required;
3. prepare non-empty Customer A and B Work through existing normal Commands only;
4. issue one Customer-A SUPPORT READ Grant through the normal API, verify non-empty A access and
   an indistinguishable denial for B, then revoke and verify immediate denial;
5. register Partner only when Phase B is approved, then run Phase B and exact replay;
6. retain audit evidence, revoke/expire all synthetic Grants, and remove the temporary IAP grant
   according to the separately approved end procedure.

There is one execution-time decision still required before step 3. A READ-only Grant cannot
create the non-empty A/B verification records. The normal intake and beneficiary-confirmation
path needs narrowly scoped temporary SUPPORT CREATE/UPDATE and REGISTRY READ authority for both
synthetic recipients (and only the operations actually exercised), followed by revocation before
the READ-only isolation check. No bootstrap Work insertion or direct SQL Grant is authorized.
The exact temporary Grant list and approval IDs therefore remain part of the Product Owner's
Hosted execution approval package; Hosted execution must STOP until they are fixed.

No Hosted write, registry push, Identity/IAP change, Grant operation, migration, deployment,
traffic change, real customer data, or external notification occurred in D4-B2.

SECURITY_NO_GO, Merge NO-GO, and formal service-start NO-GO remain in force.
