# FACTACT D4-B3-R4 Hosted acceptance evidence

Date: 2026-12-14 (Asia/Tokyo)

Status: STOP / safely recovered / SECURITY_NO_GO maintained

## Fixed source and validation

- Source commit after the fixed browser asset import: `3fcb091bfd0db48167a074b1d245ede555d61d25`
- Source tree: `e031107dc3ed8a811e54fea92d5277fcc7134bfc`
- The approved archive and its three embedded source hashes matched the supplied values.
- Typecheck passed.
- Browser asset syntax check passed.
- Manual browser-asset tests passed: 8/8.
- Fixed grant-plan unit tests passed: 4/4.
- `git diff --check` passed.
- Push CI `49207334737` and pull-request CI `49207339846` passed, including unit, database, and browser regression suites.

## Hosted execution result

The accepted Cloud Run revision, application image, Secret version 2, IAP boundary, and disabled external delivery settings were read back unchanged before execution. A two-hour fixed grant plan was generated exactly once. The Product Owner issued the three approved temporary grants and transferred the protected preparation receipt to the Reception browser profile.

The first synthetic Customer A existing-caller intake was rejected with HTTP 409 and the fixed error classification `INVALID_CONTRACT_CONFIGURATION`. No retry was performed. The failing request was the approved existing-caller intake endpoint; it was not a request-ID conflict.

Code-level read-back established the mismatch:

- the Phase A synthetic Contract configuration contains `support` and the D4-B marker;
- the existing shared JOIN repository validates all Contract configurations against the canonical structure and also requires `requirements.COMPANY_PC` and `deviceAssignment`;
- therefore the fixed Phase A Contract cannot be read by the existing SUPPORT/JOIN path used by the scoped intake command.

No Contract, Core, Application, Migration, Authority, or test expectation was changed to bypass this mismatch. A Canonical decision and a separately approved fixed Phase A asset are required before another Hosted attempt.

## Safe recovery

- The Reception page entered fail-closed STOP and was not reloaded or retried.
- The Product Owner used the fixed STOP cleanup action.
- Read-only Cloud Run request evidence confirmed three successful revoke responses and zero revoke failures.
- The temporary `test@atlib.jp` IAP accessor binding was removed.
- Independent IAP policy read-back confirmed that only the pre-existing Product Owner accessor remains.
- No isolation grant was issued.
- No Phase B operation, Migration, Application build/deploy, traffic change, external notification, or real-customer-data operation occurred.

## Remaining gate

D4-B3-R4 remains NO-GO until the Phase A Contract configuration and the existing canonical Contract validator are made consistent by an approved fixed asset. Existing audit and synthetic prerequisite records are retained. SECURITY_NO_GO, Merge NO-GO, and production service-start NO-GO remain in force.
