# SONIX customer import — Fit/Gap and first preview slice

Status: draft implementation, no registry write or production activation. Base PR #176, commit 8ac424c978145f8c127caa0fffd10a4fc26e718c.

## Existing assets
- Organization, Person, typed Organization Service Recipient, ensureOrganizationRecipient, scoped service/contract/registry authorization already exist. Customer organizations are recipients, not tenants.
- Contact Points migration 20261126000900 already supports organization/person owners, normalized phone, source, observed time and UNVERIFIED/VERIFIED. Runtime currently SELECT only. Shared phones are permitted across owners.
- scopedMemberCandidates already resolves authorized, active Organization Recipients and contact hints; 5000-recipient directory ceiling and 20 displayed candidates. Do not silently truncate a larger roster or bypass authority.
- No customer-specific master, generic import engine, automatic contract/grant creation or new Core Object.

## Slice A1
Pure application preview for a standardized UTF-8 CSV (optional BOM), exact headers 企業名,電話番号. Company required; phone optional; no person import in this slice. Actual supplied column layout/encoding and roster size are UNKNOWN; map to this template after reviewing a representative sanitized file. No real customer data in Git or tests.
- Bounded 2 MiB / 5000 source records, strict CSV quoting, row validation (logical record number), name/phone hints use existing domain functions. Duplicate name and shared phone hints are separate and never determine identity. Up to 20 related source row references per hint; not an exhaustive duplicate report.
- No source data in error messages, no logging, persistence, network, grant or verification. A successful parse is not an authorization or permission to commit; valid rows alongside invalid rows are for review only.

## Next slice (design boundary; not implemented)
1. Authenticated, authorized service-scoped import preview, with independent current effective Contract and REGISTRY READ plus explicit import/write authority; exact role/operation policy must be reconciled with provisioning and Registry accepted implementation contract. No broad internal-read fallback. Never accept actor/tenant from input.
2. Compare against permitted existing Organizations/Recipients with normalized name/phone as hints. Show ambiguity and directory limit; no auto-match, auto-enrollment, merge, overwrite, or implicit grant. Existing Organization outside service may require separate authorized provisioning resolution; do not disclose other customer records.
3. Explicit human selection of existing Organization or confirmed new Organization, and explicit authorized service enrollment. Record source reference, row, actor, time, decision and provenance using existing audit/evidence boundaries. Adopting supplied data is not verification of reality (docs/92); preserve existing verified values and mark imported phone UNVERIFIED. Contact Point writing requires its own contract and narrowly scoped permission design; do not broaden runtime grants as a shortcut.
4. Re-resolve current authority, effective service/contract and target under transaction at commit; idempotency, stale preview rejection, concurrency/duplicate protections, append-only history and rollback. No silent partial write. No Work from upload alone. Never create Person or grant from a phone.
5. Browser acceptance with synthetic source, duplicate names/shared phones, unknown phone, malformed file, replay, revocation, cross-tenant/service, and correction. Verify existing CTI and web intake still consume the same roster. Confirm actual customer roster size before release (existing 5000 recipient search limit).
6. Security NO-GO from PR #175/#176 unchanged. No production data, database migration, deployment, risk acceptance or merge.

Decisions for this slice: CSV as minimal interchange, company and optional phone only; final SONIX source mapping and enrollment/authority write contract remain unconfirmed. This is a preview library, not a usable import screen or completed import feature.
