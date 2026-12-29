# FACTACT D3-J Hosted initial registration runbook candidate

Status: preparation only. This document does not authorize an Operator, identity binding, Grant approver, business data, deployment, migration, merge or release.

## Fixed boundary

- Reuse the production Google OIDC verifier: issuer, signature, state, nonce and PKCE must be verified interactively. Email is never the identity key.
- Product Owner approval must name the exact Tenant UUID/name, Operator UUID/display/contact email, explicit Role set, Google issuer/subject and approval ID.
- `read_authority_mode` is `SCOPED`; `INTERNAL_V1`, `request_portal_only=true`, development multi-role seed defaults and `allowSelfReview=true` are not copied.
- The dedicated Migration Principal performs the one-shot transaction. Runtime/OIDC credentials, a public API and BYPASSRLS are never used.
- Grant Approver bootstrap is a separate operation. This procedure neither creates an approver nor issues a Scoped Grant.

## Inputs and approval package

Create two ignored, mode-restricted local JSON files on the trusted administrative workstation. Do not put values in Git, command arguments, logs or evidence.

The approval file contains exactly `approvalId`, `tenantId`, `tenantName`, `operatorId`, `operatorEmail`, `operatorDisplayName`, `roles`, `readAuthorityMode`, `issuer`, and `subject`. `readAuthorityMode` must be `SCOPED`; roles are an explicit non-empty subset of `ADMIN`, `OPERATOR`, `REVIEWER`.

The proof file is the immediate output of the existing Google OIDC verification and contains verified `issuer`, `subject`, and `verifiedAt`. It is accepted for ten minutes and must exactly match the approved issuer/subject. The JSON file is an operational handoff artifact, not a cryptographic signature: the administrator must preserve it on the same trusted workstation from verification through execution. Actual Hosted registration remains NO-GO until the concrete approval record, target identity, file custody and execution window are independently confirmed.

The process environment supplies only `MIGRATION_DATABASE_URL`, `HOSTED_INITIAL_OPERATOR_APPROVAL_FILE`, `HOSTED_IDENTITY_PROOF_FILE`, and `HOSTED_INITIAL_OPERATOR_BOOTSTRAP_APPROVED=true`. The target database must read back as `factact_staging`. Then execute `npm run db:bootstrap-hosted-operator`. The command prints only `CREATED`, `EXISTS`, or a fixed fail-closed message.

## Transaction contract

`scripts/hosted-initial-operator-bootstrap.ts` validates strict fields, proof freshness and exact issuer/subject; uses one Migration-Principal connection and a transaction advisory lock; creates transaction-local exact-Tenant policies on the four FORCE-RLS business tables; rejects every partial/different state; inserts the ACTIVE Tenant, ACTIVE SCOPED Operator, only the approved Roles, one ACTIVE login-default identity binding and one Audit event; drops the policies and commits. Any failure rolls back rows, Audit and policies together.

An exact already-completed registration returns `EXISTS` without another Audit. Existing identities are never overwritten. Runtime and OIDC principals cannot invoke the procedure.

## Required preflight/read-back

Before execution: fixed commit/tree and 73-migration ledger; PostgreSQL 17; FORCE RLS 57/57; executor 49; Runtime RPC 27; unwanted EXECUTE zero; ADMIN-only membership 4; target DB `factact_staging`; no concurrent bootstrap; fresh Google proof; explicit approval values; backup/recovery readiness.

After execution: exact one Tenant and Operator; exact Role set; exact ACTIVE login-default issuer/subject mapping; one bootstrap Audit with the approval ID; zero temporary policies; zero new Grant Approver or Scoped Grant; no Runtime/OIDC privilege change. Never record or report the subject, credential or proof contents.

## Synthetic business acceptance package

Use separate synthetic identities and existing G4/G5/Golden/Browser fixtures. Keep proposer, reviewer, no-authority Actor and cross-Tenant Actor distinct. Validate inquiry intake, recipient-company confirmation, support lifecycle, escalation, Registry, procedures, Authority, Audit and Tenant isolation. Teams, public intake and push delivery remain disabled; do not send external notifications. Development seed defaults are not production defaults.

STOP on any target/catalog mismatch, stale or mismatched proof, partial existing registration, unexpected identity, policy collision, insufficient permission, rollback residue, external-delivery enablement, or need to weaken RLS/Authority. Do not repair, overwrite, auto-create another identity, or broaden Roles.
