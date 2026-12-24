# FACTACT D3-I production-premise fit/gap and private deployment package (2026-12-10)

## Decision boundary

This document prepares a production-premise, non-public FACTACT deployment. It does not authorize a Dockerfile change, Artifact Registry publication, Secret or IAM mutation, OAuth change, Cloud Run deployment, identity/fixture insertion, traffic, merge, or production release. D3-H's accepted Staging migration state remains unchanged. `SECURITY_NO_GO`, Application Deploy NO-GO, Merge NO-GO, and Production Release NO-GO remain in force.

The assessment reuses the product invariants in `99-ai-development-context.md`, the product operating principles, ADR 0002, the existing-resource audit, the G5 runbooks, D3-F image acceptance, D3-G6-R2 SCRAM evidence, D3-G7 Hosted preflight, and D3-H Hosted migration/read-back. The Assessment, Secure Send, Secure Guard, and Sales Tools evidence was used only for deployment and security patterns; their identities, exceptions, and release approvals are not inherited by FACTACT.

## Fixed state and read-only inventory

- PR #209 began this gate at commit `f61ca5f0d866d769bea6b70211cd1020e259acb1`, tree `ec627e96b1d59e9c2765139958e882f3dc0cc00c`, with Push run `48477830285` and PR run `48477837379` successful.
- Project `pj-factact` has no Cloud Run service, load balancer backend, URL map, SSL certificate, monitoring alert policy, or application Secret.
- Cloud SQL `factact-staging-pg17` is RUNNABLE on PostgreSQL 17.12, Enterprise zonal `db-custom-1-3840`, 20 GiB SSD, private IP `10.80.1.3` only, with automated backup, seven-backup retention, seven-day PITR, storage autoresize, and deletion protection.
- Database `factact_staging` remains the D3-H accepted database. Migration history is 73/73, FORCE RLS 57/57, executor functions 49, Runtime RPC 27, unwanted PUBLIC/OIDC/migrator EXECUTE zero, fixed search paths 49/49, ADMIN-only memberships 4/4, and Registry `RETURN_INSTALLED`.
- VPC `factact-staging-vpc`, subnet `factact-staging-run` (`10.80.0.0/26`), and the active Service Networking peering remain available.
- Artifact Registry `factact-staging` exists but contains only migration-runner images. Repository-native vulnerability scanning is disabled because the Container Scanning API is not enabled; independent Trivy remains mandatory.
- Dedicated Migration and Runtime service accounts exist. Both have the instance-conditioned Cloud SQL Client role. The Runtime service account has no user-managed key and no Secret access. The Default Compute service account still has Editor but is not selected for FACTACT.
- The only application-adjacent Secret is `factact-staging-migration-password`, version 1, accessible only by the Migration service account. No Runtime URL, OIDC Session URL, or OIDC client-secret Secret exists.
- Cloud DNS and Certificate Manager APIs are disabled. No project-owned DNS zone or managed certificate was established. Billing is enabled and the APIs already needed by Cloud SQL, Cloud Run, Artifact Registry, IAM, Secret Manager, logging, monitoring, and Service Networking are enabled.
- Logging has only the required/default sinks and no FACTACT alert policy. The D3-H on-demand backup `1796878797381` remains successful.

## REUSE / ADAPT / NEW / DEFER

| Area | Classification | Evidence and required boundary |
| --- | --- | --- |
| Cloud SQL instance and `factact_staging` | REUSE, conditional | D3-H accepted the exact database. Reuse avoids repeating migration. The Staging single-owner compensating control does not become a Production segregation-of-duties control. |
| Migration state, RLS, ACL and Role catalog | REUSE | Exact D3-H read-back. Do not reapply or repair the 73 migrations. |
| VPC, subnet and PSA | REUSE | Private connectivity is active and accepted. |
| Runtime service account | ADAPT | Keep the existing identity and conditioned Cloud SQL Client grant; add only exact future Secret access after approval. Never use the Default Compute service account. |
| Migration service account and Secret | REUSE, migration only | Must not be mounted in a serving revision. |
| Artifact Registry | REUSE | Add an immutable application package only after the Dockerfile security correction is reviewed. Never overwrite the migration image. |
| Application image | ADAPT / blocked | No application image is registered. The current Dockerfile digest now has one fixed HIGH finding. A one-line official Distroless digest update, CI, completed-image scan, and isolated startup acceptance are required first. |
| Auth Proxy image | REUSE | Fixed digest `sha256:66c84ac0dbbe2bb75fd0c7fcd28af52c0de2eadf7ae94fa37e9e7f17d75d6098`; fresh scan remained CRITICAL 0 / HIGH 0. |
| Runtime/OIDC DB credentials and Secrets | NEW | Roles exist, but migrations intentionally set no password and no serving Secret exists. Create two distinct credentials through a separately approved, non-logging bootstrap; never expose them in command arguments. |
| OAuth client and HTTPS origin | ADAPT or NEW, unresolved | Repository evidence proves localhost OIDC only. An owned Web client and exact approved HTTPS callback have not been read back. Do not assume another system's client is reusable. |
| Cloud Run service | NEW | No service exists. First deployment must remain non-public and use the fixed image and sidecar digests. |
| Strict browser access perimeter | NEW / decision required | No IAP/load balancer/domain/certificate exists. A direct authenticated Cloud Run service is not automatically a browser-compatible OIDC perimeter. |
| Synthetic identities/data | DEFER | Prepare only. Insertion needs separate approval and must use existing authority and audit contracts. |
| Teams, public intake, push worker, Assessment integration | DEFER | Keep disabled or undeployed before service-in. |

## Application image security gate

The current Dockerfile pins official Distroless index `sha256:205ca5a5517c7c6177471aa27774daa918e87e291796688877eded3b01e3f8b6`. A fresh fixed-source build from the starting commit produced local OCI index/image ID `sha256:7a0307b524bf30154918d5ff3e0a1a3a3d263e46a77dddeb979614f5c458dd09`, linux/amd64 manifest `sha256:dd8edc99d6bcab4cb65f50b8052f1d78c2d0193020e06d233b165def0258e686`, and config `sha256:6cb87ab9bc38220dc863af571d5ef00a4c2edb06959cfc54a046a1a29e474be0`. It ran as Node.js 24.23.0 and UID/GID 65532, contained neither shell nor npm, and its production npm audit was zero. The fixed Auth Proxy remained CRITICAL 0 / HIGH 0.

The fresh application scan found one HIGH: `CVE-2026-136270` in `libc6 2.41-12+deb13u5`; Debian's fixed version is `2.41-12+deb13u6`. Therefore the previously accepted application digest is no longer releasable.

Official `gcr.io/distroless/nodejs24-debian13:latest` now resolves to index `sha256:51e7a46572a894c9c7be64145d557fc3f9ae167d52b86aa9dcf8daea99d06e55`, whose linux/amd64 manifest is `sha256:7ebc9e3300f8d9905c3822340645ca9e7213af5d7d71f781cef46b28e7065f87`. Cosign verified the official keyless signature, certificate authority, and transparency-log claims for the index.

An isolation-only build changed only the final base digest. It produced local OCI index/image ID `sha256:a9d621db59cf65644fd544ad136b1fde451503d4b0f68966d8da0d72cf271a8b`, linux/amd64 manifest `sha256:2039af057a64899b3384d41bce160225527bddad94317880bca2b4bd6ffe324a`, and config `sha256:2e8273ef5e055aff453f113e485e7241c4b16d358e254045a92b658f9792db5a`. It ran Node.js 24.24.0 as UID/GID 65532. Its SBOM contained `libc6 2.41-12+deb13u6` and `libssl3t64 3.5.10-1~deb13u1`; completed-image Trivy returned CRITICAL 0 / HIGH 0. SBOM SHA-256 was `414ec1cf8911906562f1b01c7ae8528e27ce7014649752f2514d1272998ea6da`; Trivy JSON SHA-256 was `49a8b8b0d9aa55699d4c51fc862edafd1a6a548599a400731590195b834ee24e`.

These are local validation identities, not registry digests. The exact Dockerfile update must be committed and reviewed, normal CI must succeed, and the completed image must pass the existing D3-F smoke/startup gate before Registry publication. No vulnerability ignore or risk acceptance is permitted.

## Startup, SCRAM and credential contract

The unchanged server starts in this fail-closed order: configuration; distinct Runtime/OIDC credentials; restricted Runtime Role; restricted OIDC Session Minter Role; schema readiness; Google discovery/provider; HTTP listen. Runtime and OIDC pools remain maximum five and one connections. Local-proxy mode requires explicit `127.0.0.1:<port>`, no URL TLS override, and `DATABASE_SSL=false` because the loopback hop is terminated by the Auth Proxy.

D3-F already accepted PostgreSQL 17 application smoke, distinct Role checks, schema readiness, protected-API 401 behavior, disabled delivery, and credential-redacted logging. D3-G6-R2's migration-Runner SCRAM defect does not mechanically apply: the Application connection URLs contain their own passwords and do not combine a password-free URL with a separately supplied non-enumerable Pool password. Unit/golden evidence rejects equal credentials, swapped Roles, wrong Role ownership/membership, missing schema/ACL, and Role switching. The runtime code is unchanged in the isolation-only base candidate.

Hosted positive SCRAM cannot yet be run: the two serving Secrets do not exist and the Role passwords were not provisioned for serving. This is a deployment-input gap, not permission to reuse the Migration credential. The approved credential bootstrap must:

1. generate two independent high-entropy values without logging;
2. set each Cloud SQL user's password through an approved interactive/non-echo path (the official CLI supports `--prompt-for-password`);
3. create full local-proxy URLs as separate Secret payloads without command-line or evidence exposure;
4. grant the Runtime service account access only to those two URL Secrets and the OIDC client-secret Secret;
5. prove wrong credential, swapped Role, same credential, missing schema, and Migration credential absence fail before HTTP listen;
6. retain only pass/fail markers and SQLSTATE classifications.

No existing production-safe identity-binding command exists. `scripts/bind-operator.ts` is deliberately development/loopback only. Hosted identity provisioning therefore needs a separately approved audited administrative procedure; the script must not be weakened or reused.

## Proposed non-public Cloud Run package

The immutable candidate definition, pending the security correction and access decision, is:

- service candidate: `factact-private` in `asia-northeast1`;
- existing Runtime service account, never Default Compute or Migration SA;
- application container: 1 vCPU, 512 MiB, port 8080;
- Auth Proxy sidecar: fixed digest above, loopback `127.0.0.1:5432`, private-IP mode;
- Direct VPC through `factact-staging-vpc` / `factact-staging-run`, private-ranges-only;
- request-based billing, minimum instances 0, maximum instances 1, concurrency 20 initially;
- task/revision retries are Cloud Run request behavior only; no migration or notification worker is included;
- `NODE_ENV=production`, `DATABASE_CONNECTION_MODE=local-proxy`, `DATABASE_SSL=false`, Google issuer fixed, Teams and public intake disabled;
- exact same-origin HTTPS `APP_ORIGIN` and `/auth/callback`; no redirect wildcard;
- three exact serving Secrets: Runtime URL, OIDC Session URL, OIDC client secret; Migration/Admin credential absent;
- Startup probe targets the application only after the Proxy sidecar is available; failed Role/schema/OIDC discovery leaves the revision unready;
- no push-delivery worker, public-intake exposure, external notification, Assessment connection, or synthetic/real data.

With maximum one instance, the application contributes at most six pooled DB connections. D3-H independently observed no competing application session. The exact hosted `max_connections` and reserved/admin usage were not queried in D3-I because no new read-back Job was authorized; a SELECT-only read-back must confirm at least six serving slots plus migration/maintenance headroom immediately before deployment. Increasing Cloud SQL size without that evidence is prohibited.

Strict non-public browser access is not yet constructible from current assets. No Cloud Run service, IAP, load balancer, domain, or certificate exists. A generated `run.app` URL with unauthenticated invocation would expose the login surface even though FACTACT rejects unbound identities; 0% traffic is also not an access boundary. Conversely, Cloud Run IAM alone is not assumed to provide the normal browser/OIDC callback contract. The deployment approval must select and test one explicit perimeter. The strict candidate is external HTTPS load balancing plus IAP, restricted reviewer membership, Cloud Run ingress `internal-and-cloud-load-balancing`, and no direct public invoker. It requires a domain/DNS/certificate and IAP client configuration, and must prove the nested FACTACT `/auth/callback` flow succeeds while an unapproved browser receives no application access. This is a new approved-resource package, not an inherited decision.

## Cost envelope

The existing Cloud SQL, backups/PITR, VPC/PSA, Registry, logs, and stored migration image continue their current charges regardless of application deployment. The incremental Cloud Run service at minimum zero uses request-based billing and scales to zero; for limited acceptance its compute/request charge should remain usage-driven and small. The fixed application image adds Artifact Registry storage. Three Secret payloads add low per-version/access charges.

IAP itself has no base charge for Google Cloud-hosted resources, but the required external HTTPS load balancer, forwarding rule, requests, and data processing are billable. Current published Global Front End pricing lists an instance charge of USD 0.20/hour (about USD 146/month before request/data charges); the exact selected load-balancer SKU and Tokyo-region calculator result must be approved before creation. This perimeter cost, domain/DNS cost, and existing Cloud SQL monthly cost dominate the non-public acceptance budget. No cost estimate authorizes creation.

## Fixed execution order and STOP gates

1. Commit only the official Distroless index update; run repository CI and D3-F completed-image/security/startup acceptance.
2. Register the reviewed application OCI index under a new immutable tag; independently read back index, amd64 manifest, config, SBOM and Trivy hashes.
3. Product Owner selects the HTTPS/OIDC/IAP perimeter, exact origin, reviewer group, OAuth ownership, and cost.
4. Create the approved Runtime/OIDC/OIDC-client Secrets and Role credentials with no value in Git, arguments, logs, or evidence; apply exact-secret access to the existing Runtime SA.
5. Perform SELECT-only DB capacity/readiness read-back. STOP on Role/ACL/schema/history deviation or insufficient connection headroom.
6. Create the reviewed load-balancer/IAP/domain/certificate assets if selected. STOP if the callback cannot be protected without weakening canonical OIDC.
7. Deploy one non-public revision by immutable application and Proxy digests with min 0, max 1, no external sends, and no serving traffic bypass. Never mount Migration/Admin credentials.
8. Verify startup Role/schema gates, `/healthz`, FACTACT OIDC callback, registered-identity login, unregistered-identity denial, CSRF/origin/cookie boundaries, direct service denial, no credential/phone leakage, and zero external delivery.
9. On failure, stop traffic or delete only the unaccepted revision. Do not modify D3-H schema, RLS, ACL, Role membership, or migration history; do not automatically restore.
10. Synthetic identity/data insertion, service-in traffic, merge, and production release remain separate approvals.

STOP before deployment if the Dockerfile correction is unreviewed; any HIGH/CRITICAL remains; Registry identity differs; exact OAuth origin/client is unavailable; strict access perimeter is undecided; Secrets or Role credentials are missing/equal; Runtime SA gains broad access; DB capacity is not read back; startup tests fail; or any external-delivery flag is enabled.

## Current decision

The existing Cloud SQL/database/network/migration foundation is technically reusable as the initial production foundation, subject to governance accepting the resource naming and replacing the Staging-only approval control with Production segregation. Application deployment is not ready today. The blocking gaps are the newly fixed Distroless HIGH, absent immutable application registry image, absent serving credentials/Secrets, absent approved OAuth HTTPS origin, absent strict browser perimeter, absent hosted identity-provisioning procedure, and missing final DB capacity read-back.

## D3-I2 non-public deployment acceptance addendum (2026-12-10)

Product Owner approval authorized the D3-I2 non-public acceptance deployment without authorizing service-in, Operator provisioning, business-data insertion, merge, or Production release. The Dockerfile-only security correction is commit `0914275f67f498ab25c8cc9fc94d9dc7ad9fb25e`; push CI `48488227143` and PR CI `48488233882` completed successfully.

The completed application image is fixed by OCI index `sha256:0553079f5a09d5d5ba7ed6663f3fbbe7c4b63967abfc45d6650390f43f857a1a`, linux/amd64 manifest `sha256:2039af057a64899b3384d41bce160225527bddad94317880bca2b4bd6ffe324a`, and config `sha256:2e8273ef5e055aff453f113e485e7241c4b16d358e254045a92b658f9792db5a`. It runs Node.js 24.24.0 as UID/GID 65532, contains `libc6 2.41-12+deb13u6` and `libssl3t64 3.5.10-1~deb13u1`, and returned Trivy CRITICAL 0 / HIGH 0 plus npm production audit 0. SBOM SHA-256 is `d3eabee32196a2a7dce55c018b6b3a93f886758d045f323716f06429669d99a9`; Trivy JSON SHA-256 is `f278e95ec14b0d5c7e8dddd4cefa7e140e3ae9378907fed5a9544ec03cf4ef96`.

The existing OAuth Web client was updated additively. Read-back preserved `http://localhost:5173/auth/callback` and confirmed the exact FACTACT callback `https://factact-private-778611433109.asia-northeast1.run.app/auth/callback`. No wildcard redirect was added. Three serving Secrets were created at version 1 and granted only to the existing Runtime SA; Migration/Admin credentials are absent from the service.

Cloud Run service `factact-private` is Ready on revision `factact-private-d3i2-0914275c`, with 100% of its service traffic on that revision behind direct IAP. It uses the immutable application image above, Auth Proxy digest `sha256:66c84ac0dbbe2bb75fd0c7fcd28af52c0de2eadf7ae94fa37e9e7f17d75d6098`, the dedicated Runtime SA, Direct VPC, private-ranges-only egress, minimum zero, maximum one, concurrency 20, and disabled Teams/public-intake delivery. The Cloud Run invoker policy contains only the IAP service identity; no `allUsers` or `allAuthenticatedUsers` binding exists. IAP access is limited to the approved tester.

The first revision encoded Proxy arguments as one Windows-delimited argument and failed before database/application access. The corrected revision split the fixed arguments. A subsequent optional metrics permission warning was resolved by disabling built-in Proxy metrics instead of broadening Runtime IAM. The accepted revision produced zero ERROR/CRITICAL log entries, accepted hosted DB connections, and passed the application `/healthz` startup probe. A bounded log scan found zero credential-bearing URL, secret-value marker, or phone-like matches.

Browser acceptance confirmed that unauthenticated canonical access redirects to Google IAP, the alternate generated URL does not expose the application, the approved tester passes IAP, and the nested FACTACT Google OIDC flow returns through the exact callback. Because no Operator or identity binding was created, the authenticated but unbound Google identity was rejected by FACTACT; login did not auto-provision or elevate authority.

A temporary SELECT-only read-back Job was attempted only to supplement capacity evidence. Its two executions failed at container exec before database access because the diagnostic command used a Node path absent from the fixed Migration Runner image. No SQL ran and no target state changed. The Job was deleted and independently confirmed absent. Hosted runtime and OIDC database authentication remain evidenced by the accepted application startup and Proxy connections, while exact capacity figures remain an explicit service-in Gate.

D3-I2 therefore accepts the non-public deployment and startup boundary only. Formal service-in, Operator registration, business-data insertion, merge, Production release, and risk acceptance remain NO-GO. `SECURITY_NO_GO` remains in force pending the Product Owner's separate release decision and completion of the remaining service-in Gates.

## D3-I2 residual gates and D3-J preparation (2026-12-11)

A single temporary SELECT-only Job reused the accepted D3-H migration-runner image and private connection. Execution `factact-staging-d3i2-capacity-readback-p4zhg` succeeded once. Independent read-back returned PostgreSQL 17.12, migration history 73, FORCE RLS 57/57, executor functions 49, runtime RPC 27, unwanted PUBLIC/OIDC/migrator EXECUTE zero, ADMIN-only memberships 4 and Registry `RETURN_INSTALLED`.

Capacity read-back returned `max_connections=100`, `superuser_reserved_connections=3`, `reserved_connections=0`, 97 usable slots, 11 current connections and 86 remaining slots. Runtime/OIDC configured maxima are 5/1. A conservative revision switch requires 12 serving slots plus 2 maintenance slots, for 14 total; 86 remained. Maximum Cloud Run instances 1 is therefore accepted without resizing or pool changes. The temporary Job was deleted and confirmed absent; no SQL mutation, migration, ACL change or database privilege change occurred.

The IAP policy contains only the approved tester and no public principal. Existing D3-I2 evidence proves unauthenticated denial. No independent real request from an authenticated Google identity lacking IAP access was found, so that distinct negative case remains `UNKNOWN`; no IAM membership was added merely to manufacture evidence.

Hosted initial registration is prepared in `factact-d3j-hosted-initial-registration-runbook-20261211.md` and `scripts/hosted-initial-operator-bootstrap.ts`. It preserves FORCE RLS and creates the approved Tenant, SCOPED Operator, explicit Roles, Google issuer/subject binding and Audit in one transaction. It does not create a Grant Approver, issue a Grant, expose an API or reuse development seed authority. Isolated acceptance covers create, exact duplicate no-op, stale/mismatched input, non-Migration principal rejection and complete rollback. Concrete registration remains separately approval-gated.

`SECURITY_NO_GO`, service-in, real Operator/identity registration, Hosted business-data insertion, application redeployment, migration replay, merge and Production release remain NO-GO.
