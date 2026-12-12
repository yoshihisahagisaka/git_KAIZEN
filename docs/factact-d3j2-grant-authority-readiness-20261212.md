# FACTACT D3-J2 Grant Approver and Authority readiness (2026-12-12)

## Scope and fixed state

This record is preparation only. It does not authorize a Hosted Grant
Approver registration, a Scoped Grant issue/revocation, customer data,
external delivery, deployment, migration, merge or service launch.

- Source HEAD at investigation start: `f5900050cff237313a63da83fa15c03c0d36b289`.
- Hosted migration ledger remains 74; no Hosted asset was changed.
- D3-J1-R5 Google OIDC, identity resolution, verified session, SCOPED
  authority and logout acceptance remain accepted and were not repeated.
- FORCE RLS, Authority First and the existing single-human-approver contract
  remain mandatory. No new authority model or management service is proposed.

## Existing Grant management acceptance

The existing PostgreSQL 17 Golden suite
`tests/golden/scoped-grant-management.test.ts` contains ten cases covering the
verified approver, issue/revoke audit and idempotency, tenant/actor/scope
guards, SUPPORT beneficiary confirmation, revocation, compatibility-session
denial, rotated verified sessions, rollback, and Runtime direct-DML denial.

Measured results:

| Migration execution model | Result | Classification |
| --- | --- | --- |
| Existing test fixture | 10/10 PASS | Existing contract remains green in its historical fixture. |
| `migrationAsNonSuperuser=true`, PostgreSQL 17, all 74 migrations | 7/10 PASS; 3/10 FAIL | Hosted-equivalent positive Grant management is not accepted. |

Only the three positive management paths failed: issue by the verified
approver, revoke by the verified approver, and issue after verified-session
rotation. Each failed closed with SQLSTATE `42501` and the fixed message
classification `verified Grant approver required`. The seven negative and
rollback/direct-DML cases continued to pass. No test expectation was weakened
and the temporary fixture switch used to obtain this result was reverted.

## Root cause and Fit/Gap

Migration 74 introduced `factact_identity_executor` for exactly ten
Identity/Session SECURITY DEFINER functions. It did not transfer the Grant
management functions below:

- `factact_private.require_scoped_grant_approver`
- `factact_private.issue_scoped_actor_grant`
- `factact_private.revoke_scoped_actor_grant`
- the lifecycle trigger function `factact.audit_scoped_actor_grant_change`

Under non-SUPERUSER migration these functions remain owned by the Migration
Principal. Their queries and writes cross FORCE-RLS tables whose policies do
not make the required rows visible to that owner. Consequently the verified
session/identity/approver join returns no row before a valid management change
can be recorded. This is the same ownership/RLS class that Migration 74 fixed
for Identity/Session, but it is outside Migration 74's accepted boundary.

FIT:

- Existing business rules, verified-session requirement, single approver
  record, request idempotency, tenant/actor/scope guards, Audit and direct-DML
  denial are reusable.
- Existing PostgreSQL 17 non-SUPERUSER fixture reproduces the Hosted ownership
  model without changing Hosted assets.

GAP:

- Positive Grant issue/revoke cannot currently operate after all migrations
  are applied by the non-SUPERUSER Hosted Migration Principal.
- Hosted Grant Approver registration would create an unusable operational
  approval path until this gap is resolved and accepted.

## Forward-fix candidate boundary (not implemented)

A future, separately approved forward migration may reuse the bounded Executor
pattern from Migration 74. Its review boundary must include all four functions
listed above, exact table/column privileges, exact EXECUTE callers, fixed
search paths, no PUBLIC access, non-login/non-inheriting/non-BYPASSRLS role
attributes, and an ADMIN-only maintenance membership for the Migration
Principal. Runtime must retain no direct Grant DML or ability to SET ROLE.

The design review must explicitly resolve tenant-context policy behavior. The
current manager invokes issue/revoke directly on the Runtime pool, while the
functions derive tenant context internally; revoke also reads the Grant before
approver verification. A broad internal RLS policy or an implicit tenant-wide
read must not be introduced merely to make the tests pass. Exact ownership,
policy, tenant-context and trigger-write behavior therefore remains a Product
Owner/security design decision. Migrations 001-074 must remain unchanged.

## Hosted Grant Approver registration procedure

Registration is a distinct, one-shot administrative operation; it is not
Operator bootstrap and it does not issue a Grant or add a Role/Authority.
The local-only `db:provision-grant-approver` entry point must not have its
localhost/development restriction removed.

The Hosted procedure must reuse these accepted contracts:

1. A Product Owner approval names the one existing ACTIVE Tenant, existing
   ACTIVE Operator and exact registered Google issuer/subject. Email alone is
   never an identity key.
2. The existing production Google OIDC verifier produces a fresh proof on the
   trusted workstation. Issuer, subject, signature, state, nonce, PKCE and
   verified email are checked; the proof is accepted for at most ten minutes.
3. A dedicated one-shot administrative process receives only the Migration
   credential and the approved/proof files. Runtime/OIDC credentials, a public
   endpoint and a generic administrative API are prohibited.
4. One connection, one transaction and an advisory transaction lock verify
   the existing ACTIVE identity/operator/tenant binding, lock/read any existing
   approver, and either return exact `EXISTS` or insert exactly one ACTIVE
   approver plus exactly one bootstrap Audit event.
5. Any different, partial, revoked, stale or mismatched state fails closed.
   Failure rolls back the approver and Audit together. Existing identity,
   Operator, Roles and Authority are never updated or replaced.
6. Independent read-back reports only counts and fixed match/mismatch
   classifications: one ACTIVE approver, exact existing identity binding, one
   bootstrap Audit, zero Scoped Grants and zero management requests. It also
   confirms no temporary policy and no credential/log residue.

Actual Hosted registration is NO-GO until the Grant Executor gap is fixed and
accepted, the concrete approver approval record/execution window is approved,
and the one-shot Hosted implementation and rollback tests pass in isolation.

## SONIX ONE synthetic business acceptance package

Use existing G4/G5 fixtures, Golden/Browser tests and the D4 checklist. Do not
load SONIX customer data. Keep proposer, reviewer, no-authority and cross-tenant
actors separate, and keep Teams, public intake and Web Push delivery disabled.

| Area | Existing capability to accept | Required input/gate |
| --- | --- | --- |
| Registry | Customer/person/device facts and Change -> Verify -> Commit | Approved synthetic import shape and correction ownership |
| Inquiry and support | Intake, target-company confirmation, continuation, waiting/follow-up, escalation and explicit close/reopen | Approved scripts, escalation contacts and synthetic cases |
| Procedure/knowledge | Existing procedure lookup and knowledge review | SONIX-approved procedures, FAQ, publisher and reviewer |
| MOT/TEL | Existing deep-link and withheld/unknown handling | SONIX test tenant/device; confirm zero telephone-number log leakage |
| Excel | Existing export boundary | Approved columns, custody, retention and access review |
| Customer isolation | Existing Scoped Authority and Tenant separation | Grant Executor gap fixed; synthetic A/B tenants and revocation test |
| Notifications | Existing intent/storage paths only | Remain disabled until a separate real-send approval |

Staging real-device acceptance remains necessary for MOT/TEL, desktop export,
mobile browsers, procedure lookup during an unsaved response, customer A/B
isolation, revoked Grant behavior and recovery rehearsal.

## Residual gates

- New Identity Executor policy/ACL read-back is already covered by the
  Migration 74 post-apply evidence; do not repeat it without a changed asset.
- Logout UI return and server logout succeeded. A separately correlated,
  same-browser protected-API request immediately after logout is not yet an
  independent recorded assertion and remains pending.
- OIDC Client Secret version 1 remains enabled; disable/destroy requires its
  own rollback and evidence gate.
- Callback request-query logging remains a credential-minimization concern;
  no authorization code, state, nonce or verifier may be retained in evidence.
- An actual IAP-authenticated but application-unauthorized user denial remains
  UNKNOWN unless an existing approved negative-account artifact is located.
- Named operational separation (approver, operator, reviewer, incident owner),
  final Security Gate and formal service Go/No-Go remain outstanding.

## Decision and next authorization

D3-J2 non-SUPERUSER Grant management acceptance is **FAIL / NO-GO** for
Hosted use. Existing negative controls remain effective, but the positive
issue/revoke path requires a separately reviewed forward migration candidate.
No Hosted resource, database row, Secret, IAM binding, traffic, image or
application revision was changed by this investigation. `SECURITY_NO_GO` and
formal service-launch NO-GO remain in force.
