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
