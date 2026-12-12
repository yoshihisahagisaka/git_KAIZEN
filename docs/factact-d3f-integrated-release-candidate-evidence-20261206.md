# FACTACT D3-F Integrated Release Candidate Evidence (2026-12-06)

## Decision boundary

D3-F prepares a Security Gate release candidate. It does not authorize Hosted Migration, application deployment, production merge, GCP/IAM changes, external notification delivery or risk acceptance. `SECURITY_NO_GO` remains until the Product Owner makes the final decision from the completed evidence.

## Reused evidence and implementation

- Product and security invariants: `docs/99-ai-development-context.md`, `docs/factact-product-operating-principles-v1.md`, and `docs/16-existing-resource-reuse-audit.md`.
- D2-C/D2-D: fixed-source VM transfer, PostgreSQL 17 migration and application smoke procedure.
- D3-C: Cloud SQL PostgreSQL 17 Role Probe and private connectivity result.
- D3-D/D3-E: migration manifest, ACL ledger, official Supabase CLI packaging, fail-closed runner and isolated acceptance.
- Secure Guard PR #21: digest-only Distroless update pattern.
- Secure Guard PR #26: immutable migration Job identity and approval boundary.
- Assessment PR #167: completed-image SBOM, vulnerability scan and runtime-contract evidence.

The only application-image source change is the final Distroless index digest. The only runner behavior change is bounded child termination before advisory-lock and database cleanup. No business code, migration, data model, package manifest, package lock, authority contract or migration asset was changed.

## Fixed identities

Migration assets remain fixed to:

- PR #203 commit `d2ef290a4a186423fba85d5b7e06e7ff2ecec273`;
- PR #203 tree `b65b236389959524e92b3b6b46aa27f10f7ac19e`;
- 73 migrations;
- manifest SHA-256 `70943ab50b1f7e96e3e323ce4c964e7f416133170f157d0ca3f2485e2332546e`;
- ACL ledger SHA-256 `0326baedd82e2e33f023caae3df8466eab34bfac7c86f3e255f5dadfcc787899`.

D3-F is based on PR #208 commit `0b7b24534e2a0c4c5f1cef7285968ec27d95de1c`, tree `5e1833e585d9b6741f2d2f3541941422a5e04d3b`. The final integrated commit/tree, application image digest, runner image digest, SBOM hashes, scan database timestamps and CI runs are recorded in the Draft PR and final execution report after validation. They do not replace the migration identity above.

## Distroless candidate

- index digest `sha256:205ca5a5517c7c6177471aa27774daa918e87e291796688877eded3b01e3f8b6`;
- linux/amd64 manifest `sha256:dfb1dfa6967ad1bfebb2a2a15eeff95b30a6ff5609d443e96c667f9c52a854af`;
- expected `libssl3t64` `3.5.10-1~deb13u1`;
- expected Node.js major 24 and UID/GID 65532;
- CVE-2026-107494 and CVE-2026-124709 must not remain as HIGH findings.

The image is accepted only after official signature verification, index-to-platform read-back, package SBOM inspection and a completed application-image scan. A base-image result alone is not an application-image result.

## Runner termination contract

On timeout or interruption the runner records failure, sends SIGTERM to the CLI child, waits a bounded five-second grace period, sends SIGKILL if required, and resolves the child promise only after the child `close` event. The existing `finally` block therefore cannot release the advisory lock or database pool while that CLI child remains alive. A lost lock-owning connection still fails closed and stops the CLI; it cannot claim continued ownership of a server-side lock after the connection is gone.

Acceptance includes normal apply/no-op and ACL read-back plus delayed SIGTERM, ignored SIGTERM, lock-connection loss and existing proxy/interruption cases. No automatic retry, repair, down migration, role cleanup or database deletion is added.

## Hosted target read-back

Read-only `gcloud sql instances describe` on 2026-12-06 confirmed `pj-factact:asia-northeast1:factact-staging-pg17` is RUNNABLE on PostgreSQL 17.11, Enterprise zonal `db-custom-1-3840`, 20 GiB SSD, private IP only, with backup, PITR and deletion protection enabled. D3-F did not create or alter the instance, database, network, IAM, Secrets or Jobs.

## Gate results

The isolated VM acceptance completed on 2026-12-06 with these measured local image identities:

- application image ID `sha256:1e54c635c8f4e5a2ec1bfbbf72971fbaca14ecc80c8e345f3fd9d74e7eced760`;
- migration-runner image ID `sha256:a97bec005b076a361b4e917310e261378e59eb9d841a833fd0b237177191a075`.

Both completed images produced CycloneDX SBOM evidence and current Trivy results with CRITICAL 0 / HIGH 0. Production npm audit reported zero findings. The application ran as Node.js 24.23.0 and UID/GID 65532 without shell or npm. Application smoke returned `/healthz` 200, `/` 200 and `/support/cti` 200; protected APIs returned 401, the synthetic telephone number did not appear in logs, and external delivery remained disabled.

The updated runner passed empty preflight, 73 migration apply, exact no-op replay, 57/57 FORCE RLS, 49 executor functions, 27 runtime RPCs, zero PUBLIC/OIDC/migrator executor EXECUTE, 49 fixed search paths, four ADMIN-only memberships and Registry `RETURN_INSTALLED`. It also passed the fail-closed fixtures, including delayed SIGTERM, ignored SIGTERM with bounded SIGKILL, and loss of the lock-owning connection. Its disposable containers and network were absent in the independent cleanup read-back.

Local typecheck, 143 unit tests, build and 58 browser tests passed. The first full 501-test database run occurred while an unrelated repository's large test process was active: 500 tests passed and one existing 15-second migration test completed its work in 16.367 seconds and was reported as a timeout. The unchanged test file then passed all four tests when rerun alone. GitHub CI is the final full regression authority for the reviewed commit.

The image IDs above are local immutable build identities, not hosted registry digests. Artifact Registry does not yet exist in `pj-factact`; creation and publication remain outside D3-F. A Hosted execution package must replace them with reviewed registry manifest digests without changing the migration identity.

Until GitHub CI succeeds and the Product Owner independently approves the completed evidence, Application Security Gate and Migration Runner Security Gate remain candidates only and `SECURITY_NO_GO` remains in force.

## D3-G3 hosted preflight result (2026-12-07)

Staging-only construction used PR #209 HEAD `54fe942c96f850799e1d9f3e2c3c94c13c02a756`, tree `7e050f902359d0759c4c8c3188d9f247b4c2be68`, and the fixed PR #203 migration identity. The registry OCI index is `sha256:395e34e76ca0bfd71d69ddb0de257dd8ecdcfb67b54c7ddce741102147377e4d`; its selected linux/amd64 manifest is `sha256:71ddbc3432ee7e6af9aeef06ab0d5865067e2bf559634f2bedb9cbcf8970f9be`. Existing SBOM and Trivy CRITICAL 0 / HIGH 0 evidence was reused; no application image was deployed.

The empty hosted database and Migration Principal were created without applying a business migration. Read-back reported the exact seven required principal attributes, zero custom schemas, zero migration history, zero public business objects, zero residual memberships and a free advisory lock. Backup `1796619324829` is SUCCESSFUL. Bootstrap execution `factact-staging-bootstrap-f6j9w` succeeded after aligning database creation with the previously accepted D3-C privilege pattern; read-back execution `factact-staging-bootstrap-4qq95` succeeded. All temporary bootstrap GCP assets and VM/local build assets were then removed.

The immutable preflight Job was created with normalized definition SHA-256 `03a773633d6bb105faba676633702ac73d377a5d1e0ad441a486cf4139b28889`. Execution `factact-staging-migration-preflight-8vlsq` failed before connection with `MIGRATION_GATE_HOSTED_PATH_OVERRIDE`: the image Dockerfile exports `SUPABASE_BIN`, but Hosted configuration rejects that variable's presence. Migration history remains zero and no business DDL/DML ran. This is an integrated runner-image contract gap, not a target-database, IAM, network or credential failure. Hosted Migration Apply, application deployment, merge and release remain NO-GO, and `SECURITY_NO_GO` remains in force pending a separately reviewed fix and rebuilt/scanned image.

## D3-G4 runner correction evidence (2026-12-07)

The minimal candidate removes the image-level `SUPABASE_BIN` injection and leaves all Hosted fail-closed gates intact. Isolated runners provide the fixed CLI path explicitly. Unit coverage verifies a normal Hosted configuration selects preflight, `/usr/local/bin/supabase` and the fixed timeout, rejects each non-empty Hosted path/timeout override (including the same CLI path), and retains isolated test overrides.

The completed image gate ran offline with no GCP or database credential. It verified no `SUPABASE_BIN` in image Config.Env, UID/GID `65532:65532`, Node.js `24.23.0`, Supabase CLI `3.5.0`, migration manifest 73, ACL ledger 49 executor functions / 27 runtime RPCs, external Hosted override rejection and real-entrypoint rejection of unapproved Apply. Disposable PostgreSQL 17 acceptance passed 73/73 plus exact no-op replay, FORCE RLS 57/57, ACL/read-back gates and cleanup. Trivy reported CRITICAL 0 / HIGH 0. SBOM SHA-256 is `2ed4ac5d15118d176b729c788eddb3dee1e78f5ede6ef8cfd92a5561818c4186`; Trivy JSON SHA-256 is `5dd57318a7ef2c7b21d5f0d81aef35af976efcdeae04a03e88bcbbb7cd6ce815`.

Local BuildKit produced OCI index/image ID `sha256:ea93fbbb6ab713a727b61750128e75555e123c4276f13dbe5379b34d272039ff` and linux/amd64 platform manifest `sha256:a6a3ecc1db9feb89026400fa236c3ea3b0ad40357a3e5b5eada86b1c9830f9ef`. Neither is reported as an Artifact Registry digest. The hosted Job and all GCP IAM, database, Secret, VPC, SA and Registry resources remain unchanged. Registry publication, image-only Job update and one Hosted preflight are the next separately approved actions; Apply, application deployment, merge, release and security-gate release remain NO-GO.

## D3-G5 hosted preflight re-entry evidence (2026-12-07)

The fixed runner was registered without overwriting the old tag. Artifact Registry independently returned OCI index `sha256:59dd63fcacab37bd06ec3aabdbd06487a09d536887ad604469f0f53de2e4155f`, linux/amd64 manifest `sha256:a6a3ecc1db9feb89026400fa236c3ea3b0ad40357a3e5b5eada86b1c9830f9ef`, and config `sha256:b47054be2014843ce1c9b44269f2ba7f48ffe2b510d99f9af79a7ac3a89d560d`. The completed image remained Node.js 24, UID/GID 65532, Supabase CLI 3.5.0 and free of `SUPABASE_BIN` in Config.Env. The rebuilt SBOM has 227 components and SHA-256 `1bc5e390684a9d55bfa4ce3e61592e2b8569be1bb68d901be1d1ea6a08c165be`; Trivy JSON SHA-256 `e7d79bbe1779dbdb4f5e96949b1b674364455bf276f17beb9cc4ae208632e15f` reports CRITICAL 0 / HIGH 0.

The old normalized Job hash was reproduced as `03a773633d6bb105faba676633702ac73d377a5d1e0ad441a486cf4139b28889`. The image-only update produced and read back `b4ad5ee55bda116ff2e87ab591244758b0d6d05a34607554371832a31b430b20`; all other normalized fields remained fixed. Execution `factact-staging-migration-preflight-698jt` was invoked once with no override and no retry.

The execution failed closed after successful fixed-path validation, Auth Proxy startup and private endpoint connection, but before any migration or business DDL/DML. The Hosted PostgreSQL SCRAM path exposed that `pg` discards the separately supplied password when parsing the password-free `connectionString`, leaving a non-string password. The disposable trust-authentication acceptance had not exercised this path. No automatic retry or rollback was performed. The updated generation-2 Job and new immutable registry image remain unchanged for review. `SECURITY_NO_GO`, Hosted Migration Apply NO-GO, Application Deploy NO-GO, Merge NO-GO and Production Release NO-GO remain in force pending a separately reviewed correction and a new explicit authorization.

## D3-G6-R2 SCRAM correction candidate evidence (2026-12-08)

D3-G6-R1 traced the exact D3-G5 failure to the installed pg implementation, not to Cloud SQL, Secret contents or Auth Proxy. `ConnectionParameters` loses the Pool's non-enumerable explicit password while combining options with the parsed password-free URL; absent `PGPASSWORD` then yields `null` at SASL. The accepted minimal correction uses discrete Pool connection fields and does not change pg packages, lockfiles, migrations, application pools, proxy behavior, Secret delivery or Hosted gates.

The completed migration-runner image passed real PostgreSQL 17 TCP SCRAM authentication with a special-character synthetic credential, rejected an incorrect explicit credential with `28P01`, proved fallback precedence in both directions, and returned the expected migration principal/database identities. Supabase CLI 3.5.0 also authenticated with its existing password-free URL plus `PGPASSWORD`, rejected the wrong credential, applied all 73 migrations and performed an exact no-op replay. The full read-back remained FORCE RLS 57/57, executor functions 49, runtime RPCs 27, zero unwanted PUBLIC/OIDC/migrator EXECUTE, fixed search path 49/49, four ADMIN-only memberships and Registry `RETURN_INSTALLED`.

BuildKit produced local OCI index/image ID `sha256:dd1f81f397fb049547763fc0ac59d31a71b24942b5605f7c3326e449ecd19238`, linux/amd64 manifest `sha256:8ff00dca6c2495b1f7ac73c07a7437dee1e8f7c6074a580fb7ab71b02031b001`, and config `sha256:e4fdd5d096b1a826bacae01739e819d0f46824ff08d01291563b8bdb883e9d7d`. The image is Node.js 24.23.0, UID/GID 65532 and Supabase CLI 3.5.0. The 227-component CycloneDX SBOM SHA-256 is `6736821936e85606d26737e12e791fe42ce0f186d6812614372f6a9595e3d0f5`; Trivy JSON SHA-256 is `72770d8d056042f7a3898d4d2f3a2a1537904e7d994a0889d4212dea75e9da5e` and reports CRITICAL 0 / HIGH 0 at `2026-12-08T05:49:39Z`. The completed acceptance log SHA-256 is `850e59bd07114a84086d75a5cbcf8a61b6985311c32884286bca55fea80dd7db`. All are local evidence and are not reported as Registry identities.

Credential-safe acceptance passes only variable names to Docker and psql process arguments; values remain in parent/container environments, and no verifier or raw object/environment dump is retained. Disposable containers and networks were independently absent after the run. The existing Hosted Job generation 2, current Registry index/manifest, Secret version 1, Cloud SQL, IAM, service accounts, VPC and database were not modified. Registry publication, Job mutation, Hosted preflight, Apply, application deployment, merge and release remain separately unapproved; `SECURITY_NO_GO` remains in force.

## D3-G7 hosted preflight final acceptance evidence (2026-12-10)

The credential-scan harness fix is commit `d2c1da2537817a8ba13b885c4136e352c7b53ec9`, tree `e13a417dd3e5909e67c46c148ec1920df0cc6ef7`. Its exact five-case check passed clean evidence and failed closed for exposure, unreadable evidence, missing evidence and an empty credential. CI runs `48469629982` and `48469639037` succeeded. This harness-only commit is recorded separately from the unchanged D3-G6-R2 runner image source and immutable migration identity.

Artifact Registry read-back returned OCI index `sha256:dd1f81f397fb049547763fc0ac59d31a71b24942b5605f7c3326e449ecd19238`, linux/amd64 manifest `sha256:8ff00dca6c2495b1f7ac73c07a7437dee1e8f7c6074a580fb7ab71b02031b001`, and config `sha256:e4fdd5d096b1a826bacae01739e819d0f46824ff08d01291563b8bdb883e9d7d`. The image remained Node.js 24.23.0, UID/GID 65532, Supabase CLI 3.5.0 and free of Hosted path overrides. Its accepted 227-component SBOM SHA-256 is `6736821936e85606d26737e12e791fe42ce0f186d6812614372f6a9595e3d0f5`. A fresh exact-digest scan produced Trivy JSON SHA-256 `b47ae8e02c5143e0f775ee44169ce570dd6fea37bda130f66a00459169ed0756`, CRITICAL 0 / HIGH 0.

The existing Job normalized to `b4ad5ee55bda116ff2e87ab591244758b0d6d05a34607554371832a31b430b20`. The image-only update normalized and read back as `569d1cbdf06b8e4d3fe0f7fadcc9befad259117e07e0c185f709f8aa153df6a6`; the Job became generation 3 without changes to SA, network, Secret, task, retry, timeout, mode or approval variables. The one authorized execution `factact-staging-migration-preflight-789s7` succeeded without retry, selected manifest `sha256:8ff00dca6c2495b1f7ac73c07a7437dee1e8f7c6074a580fb7ab71b02031b001`, authenticated to private Cloud SQL using SCRAM and returned Hosted preflight `PASS`. Migration history remained 0 before and after, so no business migration or DDL/DML was applied.

Independent SELECT-only read-back execution `factact-staging-d3g7-readback-66mgg` confirmed PostgreSQL 17.12, the exact non-SUPERUSER Migration Principal attributes, zero migration history, zero custom schemas, zero public business objects, no residual Migration-Principal membership, no competing session and a free advisory lock. Two earlier temporary diagnostic executions failed before database access due only to the diagnostic command's module-loading form; neither changed the database. The temporary Job was removed and confirmed absent.

Cloud SQL remained RUNNABLE, private-IP only, with backup, PITR and deletion protection. Secret version 1 remained enabled and both dedicated service accounts retained zero user-managed keys. Temporary OS Login, IAP and VM/local diagnostic assets were removed; the existing SSH keys were unchanged. The non-fatal Auth Proxy metrics warning reflects the intentionally minimal Migration SA lacking `monitoring.timeSeries.create`; no IAM change was made.

Hosted preflight is accepted. Hosted Migration Apply, application deployment, merge, production release and the overall security release remain unapproved; `SECURITY_NO_GO` remains in force.

## D3-H staging Hosted Migration Apply evidence (2026-12-10)

Product Owner approval record `FACTACT-D3H-STG-20261210-01` authorized the fixed Staging target, image, 73 migrations, one initial Apply, one accepted-state no-op replay, independent read-back and cleanup. The staging single-owner compensating control is explicitly not Production segregation of duties. Pre-Apply identities remained HEAD/tree `c8a242c42478290057633bc6304ff9eac1948018` / `dae42da749b7e27f92d7d3a20f7554927a4e5a48`, registry index `sha256:dd1f81f397fb049547763fc0ac59d31a71b24942b5605f7c3326e449ecd19238`, amd64 manifest `sha256:8ff00dca6c2495b1f7ac73c07a7437dee1e8f7c6074a580fb7ab71b02031b001`, manifest hash `70943ab50b1f7e96e3e323ce4c964e7f416133170f157d0ca3f2485e2332546e` and ACL-ledger hash `0326baedd82e2e33f023caae3df8466eab34bfac7c86f3e255f5dadfcc787899`.

On-demand backup `1796878797381` completed `SUCCESSFUL` immediately before Apply. Cloud SQL was PostgreSQL 17.12, RUNNABLE, private-IP only, with backup, PITR and deletion protection enabled. Secret version 1 was enabled, dedicated SA user-managed keys were zero, and no competing operation/execution existed. The temporary Apply Job normalized to SHA-256 `3ba40f1a87efaa72b3605c1815f9cfbac37ff031ab4947b1165a9bb5ee10d9fc`; the existing preflight Job remained generation 3 with normalized hash `569d1cbdf06b8e4d3fe0f7fadcc9befad259117e07e0c185f709f8aa153df6a6`.

Initial execution `factact-staging-migration-apply-d3h-cjmmd` completed Cloud Run SUCCESS and runner PASS: migrations 0 to 73, FORCE RLS 57/57, executor functions 49, runtime RPC 27, unwanted PUBLIC/OIDC/migrator EXECUTE zero, fixed search paths 49, ADMIN-only memberships 4 and Registry `RETURN_INSTALLED`. Independent execution `factact-staging-d3h-readback-v29ff` confirmed database owner `postgres`, current user `factact_migrator`, the exact principal and privilege contract, history 73, the same RLS/ACL/Role counts, no competing session and an available advisory lock. Two diagnostic command-form failures occurred before database access and made no change.

The authorized idempotency execution `factact-staging-migration-apply-d3h-npjcc` returned PASS with migrations 73 to 73 and no reapplication. Post-no-op independent read-back `factact-staging-d3h-readback-k8956` returned PASS with the same accepted catalog, Role, ACL, Registry and session state. No repair, manual SQL, manual ACL correction, retry-on-failure, database deletion or restore occurred.

The Apply-capable Job and read-back Job were deleted and confirmed absent. Final read-back preserved the generation-3 preflight Job, immutable image, Cloud SQL, database, 73 applied migrations, Secret, service accounts, private network and backup. There were no new permanent IAM/SA/Secret/VPC assets. The accepted Auth Proxy metrics warning remains without IAM expansion. Only backup storage and short Job-execution usage were added; exact cost awaits provider accounting.

D3-H accepts the fixed Staging Hosted Migration only. Application deployment, merge, production release and overall security release remain unapproved; `SECURITY_NO_GO` remains in force.

## D3-I production-premise fit/gap and application gate (2026-12-10)

Read-only GCP inventory and fixed-source image validation are recorded in `factact-d3i-production-fit-gap-20261210.md`. The D3-H Cloud SQL/database/network/migration foundation is reusable, but no Cloud Run service, application image, serving Secret, approved HTTPS/OAuth origin, or strict browser access perimeter exists.

A fresh scan of the currently pinned application base found HIGH `CVE-2026-136270` in `libc6 2.41-12+deb13u5`, fixed in `2.41-12+deb13u6`. The official signed Distroless index `sha256:51e7a46572a894c9c7be64145d557fc3f9ae167d52b86aa9dcf8daea99d06e55` contains the fixed libc and OpenSSL packages. An isolation-only completed build using only that base change returned CRITICAL 0 / HIGH 0, Node.js 24.24.0 and UID/GID 65532. The repository Dockerfile was not changed in D3-I. It requires a separately reviewed digest-only commit, CI, image acceptance, immutable Registry publication and Hosted startup acceptance.

Application deployment remains NO-GO. `SECURITY_NO_GO`, Merge NO-GO and Production Release NO-GO remain in force.

## D3-I2 non-public application deployment acceptance (2026-12-10)

Product Owner approval authorized an additive OAuth callback update and non-public Cloud Run acceptance only. Dockerfile security commit `0914275f67f498ab25c8cc9fc94d9dc7ad9fb25e` passed push CI `48488227143` and PR CI `48488233882`. The completed application OCI index is `sha256:0553079f5a09d5d5ba7ed6663f3fbbe7c4b63967abfc45d6650390f43f857a1a`; Trivy returned CRITICAL 0 / HIGH 0 and npm production audit returned zero findings.

OAuth read-back preserved the localhost callback and added only the exact FACTACT HTTPS callback. Cloud Run `factact-private` revision `factact-private-d3i2-0914275c` is Ready behind direct IAP with no public invoker, the fixed Runtime SA, Direct VPC/private Cloud SQL path, three serving Secrets only, immutable application and Proxy digests, external delivery disabled, min 0/max 1 and concurrency 20. Startup accepted real Runtime/OIDC database connections and passed `/healthz`. The approved tester passed IAP and the inner Google OIDC callback; the unbound identity was then rejected without Operator creation or privilege escalation. Direct unauthenticated access did not expose the application.

An additional temporary capacity read-back Job failed before database access because its diagnostic exec path did not exist in the fixed Migration Runner image; it was removed and confirmed absent. No SQL, migration, Operator, identity binding, business data, external notification, merge, or release was performed. D3-I2 accepts only the non-public deployment/startup boundary. Formal service-in, exact capacity read-back, Operator registration, merge, Production release, risk acceptance, and the overall security release remain NO-GO; `SECURITY_NO_GO` remains in force.

## D3-I2 residual-gate evidence (2026-12-11)

SELECT-only execution `factact-staging-d3i2-capacity-readback-p4zhg` passed the accepted Hosted catalog contract (73 migrations, FORCE RLS 57/57, executor 49, Runtime RPC 27, unwanted EXECUTE zero, ADMIN-only membership 4) and capacity contract. PostgreSQL exposed 97 usable connection slots, 11 current and 86 remaining; the conservative one-instance revision-switch requirement is 14 including maintenance headroom. The temporary Job was removed.

Unauthenticated IAP denial remains accepted. An authenticated but non-IAP-authorized real-user denial has no retained execution evidence and remains `UNKNOWN`; IAM was not changed. A one-transaction Hosted initial-registration candidate and isolated tests were added without executing a real binding or seed. See `factact-d3j-hosted-initial-registration-runbook-20261211.md`. `SECURITY_NO_GO` and all release/deployment/registration prohibitions remain.
