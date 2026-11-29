# A4 synthetic initial Organization import acceptance
Base PR #184 b111ffdd8b4a49b809e572c159880bffda3992ee, CI #782 SUCCESS.
- Browser scenario uses actual repository organizations.csv, existing React UI, authenticated HTTP and disposable PostgreSQL; two distinct synthetic actors, explicit review select-all. Hold duplicate/shared-phone rows, adopt two companies, verify no Work during import and contact remains UNVERIFIED.
- Simulate MOT/TEL URL /support/cti?tel=...; expect URL stripped, matching imported contact, no Work from opening or candidate selection. Receive new person in existing company, explicitly confirm beneficiary, retain original prior Work.
- Create synthetic public receipt using existing persistence entry (not live Turnstile), select from Web queue, exact company/phone match and prior authorized history. No auto-link/Work. This is application acceptance, not actual Windows MOT/TEL, live public endpoint, real customer source, hosted or release acceptance.
- No implementation or migration change; CI must execute before acceptance PASS. Employee registration and broad non-recipient reconciliation, independent security gate and actual environment acceptance remain. SECURITY_NO_GO retained.

## A4 blocker evidence
Run #807 (46265459006): typecheck, unit, DB PASS; browser 50 PASS / 1 FAIL. Exact DOM section selector detected 4 Web受付 sections in a fresh authenticated browser context, not merely a fuzzy accessibility locator. Root cause not established. Keep unique-section assertion; add bounded structural diagnostics and synthetic failure trace artifact, do not bypass duplicate rendering by first()/nth(). No application behavior altered by this diagnostic. No real customer data or hosted credentials in browser fixtures.

## A4 root-cause candidate and repair
Run #817 (46265949975): rootCount=1, supportCount=1, same-parent Web receipt sections=4. Code review identified colliding React sibling keys: WebReceiptList and ScopedSupportIntake both used service.id + ':' + version with initial version=0. Namespace component keys independently (web-receipts, support-intake, member-lookup), preserve service/version remount semantics and exact unique-section assertion. Add explicit before/open/close cardinality assertions. No authorization, API, database, or lock bypass. This is a code-supported root-cause candidate; full CI confirmation pending.
