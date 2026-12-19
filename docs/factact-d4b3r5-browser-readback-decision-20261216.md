# FACTACT D4-B3-R5 — Independent browser acceptance readback candidate

Baseline: 787f2acadedbf77c19911349b721525b7da2e082, tree d96220e870e166c448fea20d624fe442c47dd8ee.
The Hosted Contract recovery is complete per PR #209 comment 7759250870. Do not replay it. No additional Contract, Application, Core, Authority, Migration, browser template, Grant Plan or fixture changes.

The existing R5 browser panel requires authoritative independent work/beneficiary confirmation before T01–T03 revocation, and ACTIVE=0 confirmation before R01 issuance. The already completed contract-readback-r5 rejects any later Work or R5 Grant; it is not a post-intake readback. HTTP status logs alone cannot establish the expected durable rows. The added module uses the fixed existing migration principal, existing credential-free loopback, target contract check and same transaction-local RLS policy pattern, limited to SELECT. Transaction DDL is rolled back. It emits only fixed success labels. No persistent policy, business DML, credential/ID output, or new permission. One new Bootstrap image is required because the executable modes change; no Application build/publish/deploy. Do not override the completed recovery image entrypoint to inject arbitrary code.

| Mode | Expected | Synthetic grants total/active | Receipts | Grant audit |
| --- | --- | --- | --- | --- |
| browser-work-readback-r5 | BROWSER_WORK_READY | 6/3 | 9 | 18 |
| browser-prep-revoked-readback-r5 | BROWSER_PREP_REVOKED | 6/0 | 12 | 24 |
| browser-final-readback-r5 | BROWSER_FINAL_PASS | 7/0 | 14 | 28 |

The approved present-time UTC Grant window, frozen by the existing generator, must be passed unchanged in D4B_R5_GRANT_FROM and D4B_R5_GRANT_UNTIL. All four new Grant IDs and rights are unchanged. R4 histories retained; v1/v2 and correction audit exact; 2 intake events, 2 Work, 2 beneficiary decisions, 0 support work records, 0 JOIN, 0 Phase B. The source work recipient remains Caller Person, while beneficiary is Organization. No business grants for the later operational matrix. The browser needs the original approved verified two profiles, explicit user button confirmations, negative probe and logout. Reuse the R4 browser execution route, never extract Cookie/CSRF/session. A/B Work IDs are not emitted to logs.

Approval gate for future Hosted readback: D4B_BOOTSTRAP_APPROVED=true and D4B_R5_BROWSER_APPROVAL_ID=PO-D4B3-R5-BROWSER-READBACK-20261216. This document does not authorize execution. For now only exact patch integration, focused isolation, normal CI and single Bootstrap candidate build/scan are permitted when instructed. No Registry registration, new IAP allowance, Hosted DB connection, grant issuance or work operation until separate explicit owner approval. Use existing R5 successful job settings; no new IAM or Secret, no credentials outside existing runner injection.

A STOP is not a retry authorization. On a later authorized full browser run, do not proceed through an uncertain outcome. Use existing STOP button for positively acknowledged grants, remove temporary IAP allowance, preserve audit, and report uncertainty. Any unresolved Grant needs approved independent reconciliation; never guess a new request ID or use SQL to revoke. If STOP during DB readback, the readback transaction rolls back; do not treat the label as PASS unless normal execution and label agree. Keep SECURITY_NO_GO, Merge NO-GO and service-start NO-GO.
