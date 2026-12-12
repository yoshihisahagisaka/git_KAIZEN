# FACTACT D4 — SONIX operational readiness (2026-12-06)

This checklist organizes existing assets for service acceptance. It does not authorize production data, external delivery, deployment, or new functionality. Synthetic data remains mandatory until an explicit customer-data approval.

Current Hosted Synthetic execution package: `docs/factact-d4b-sonix-hosted-synthetic-acceptance-package-20261213.md`.
It fixes the current 75-migration contract, synthetic IDs, object-kind-specific Grants, Identity/IAP prerequisites,
transaction boundaries and STOP conditions. The package is preparation evidence only; Hosted writes remain unapproved.

## Development-side completion

- Reconcile the current migration/security evidence with the final immutable release digest.
- Exercise MOT/TEL URL expansion, withheld/unknown calls and telephone-log redaction in hosted Staging.
- Exercise authenticated SUPPORT, scoped customer isolation, procedures, bilateral service requests, Excel export and explicit lifecycle operations with synthetic identities.
- Verify Teams intent and Web Push storage without enabling production delivery.
- Produce Android/iPhone setup manuals only after actual device acceptance; do not use mock screenshots as released evidence.
- Preserve existing Work, Evidence, Registry, Change→Verify→Commit and Authority models; no SONIX-specific ledger.

## Inputs required from SONIX

- Approved customer/person source files, exact encoding, columns and ownership of corrections.
- Approved call scripts, operator procedures, FAQ and escalation contacts/availability.
- MOT/TEL test tenant/account/device and accepted URL-expansion behavior, including withheld and unknown numbers.
- Synthetic or explicitly approved test accounts for the intended external responder roles.
- Intended Teams channel and exact recipient roster for acceptance; no real delivery before a send-specific Go.
- Actual Android/iPhone models and supported browser/OS matrix for device acceptance.

## Decisions required from atLIB operations

- Named service owner, operator roster, knowledge publisher/reviewer and incident commander/deputy.
- Shift coverage, response targets, handoff/escalation rules and responsibility for unresolved items.
- Import approval, duplicate review, corrections and reconciliation procedure.
- Procedure publication/review cadence and emergency withdrawal process.
- Teams/Web Push recipient administration and explicit real-send approval boundary.
- Export custody, retention, access review and deletion rules.
- Monitoring thresholds, support contact, backup/restore decision authority and incident communications.
- Training completion evidence and final operational Go/No-Go signatories.

## Staging-only real-device acceptance

- Cloud SQL private-path, Runtime/OIDC/Migration separation, startup fail-closed and customer-scope isolation.
- Incoming/outgoing MOT/TEL deep link behavior, withheld/unknown caller handling and zero telephone-number leakage in logs.
- Procedure lookup while preserving an unsaved response.
- Customer A/B isolation for list/search/direct ID/export and revoked Grant behavior.
- Teams channel plus selected-recipient behavior using an approved test workflow; no production channel.
- Android/iPhone installed-web behavior, authentication, deep links, notification receipt and documented platform limitations.
- Desktop Excel export with the approved columns and no request-body leakage.
- Explicit close/reopen/reclose, waiting/follow-up, specialist handoff and incident recovery rehearsal.

## Release evidence and STOP conditions

Retain the immutable Git/tree/image digests, CI, migration ledger, RLS/ACL read-back, synthetic identity matrix, device/OS/browser matrix, screenshots without secrets, logs with redaction proof, training attendance, recovery rehearsal and named approvals.

STOP if approved source material or identity mapping is missing; customer isolation is uncertain; security gate is not approved; a real notification/customer record would be used without approval; backup/recovery cannot be demonstrated; or any acceptance uses a placeholder as an approved procedure.

Outstanding operational readiness is not equivalent to a request for new Core objects. Any discovered product gap returns to the normal Canonical/Decision process.
