# FACTACT D3-D Hosted Migration Runner (2026-12-06)

## Boundary and decision

This runbook prepares a fail-closed migration path for the approved FACTACT candidate only. It does not authorize a Hosted Migration or application deployment. `SECURITY_NO_GO`, Hosted Migration No-Go and FACTACT Application Deploy No-Go remain in force.

Fixed application identity:

- commit `d2ef290a4a186423fba85d5b7e06e7ff2ecec273`
- tree `b65b236389959524e92b3b6b46aa27f10f7ac19e`
- 73 ordered migrations, individually pinned by SHA-256
- Supabase CLI `3.5.0` installed from the official checksum-pinned x86_64 APK
- PostgreSQL 17
- 57 FORCE RLS tables
- 49 executor-owned functions
- 27 runtime RPCs

The runner reuses `supabase_migrations.schema_migrations`; it does not create a second migration ledger. It never runs `migration repair`, an automatic down migration, database deletion, or broad role cleanup.

The exact executor/RPC contract is also pinned in `scripts/cloud-sql-migration-acl-ledger.json`. Its compiled SHA-256 and the normalized-LF manifest SHA-256 are verified before any database action. Hosted execution does not accept path or timeout overrides.

## Separation of duties

Provisioning is a separate, administrator-approved operation. Before a hosted run, an administrator creates only the approved database and the exact login role. The normal runner receives neither the administrative credential nor permission to create/drop a database.

`factact_migrator` must be LOGIN, CREATEROLE, NOINHERIT, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB and NOREPLICATION. Runtime and OIDC credentials are not supplied to the Job. The migration credential is not supplied to a serving revision.

Future GCP resources require a separate Go:

- Migration SA with instance-limited Cloud SQL Client and access to only the migration password Secret.
- Runtime SA with instance-limited Cloud SQL Client and only runtime/OIDC Secrets; no migration Secret.
- Artifact Registry repository containing an immutable, scanned runner digest.
- Cloud Run Job using Direct VPC egress through `factact-staging-run` and no automatic retry.
- Secret Manager versions pinned in the execution definition; values never appear in arguments or evidence.

The principals allowed to build/update the Job, execute the Job, and approve a migration must be separately reviewed. An environment value such as `MIGRATION_APPLY_APPROVED=true` is not approval by itself. The approved Job must pin the reviewed image digest, command, target values, timeout, zero retries, Direct VPC path, Migration SA, and only the migration credential Secret. The Runtime SA and ordinary operators must not be able to update that definition or read the migration Secret. The isolated-test security gate is accepted only by the runner's isolated environment contract and must not be configured on a Hosted Job.

## Fixed target

- project `pj-factact`
- region `asia-northeast1`
- instance `factact-staging-pg17`
- connection name `pj-factact:asia-northeast1:factact-staging-pg17`
- proposed database `factact_staging` (not created by this change)
- private IP only; existing `factact-staging-vpc`, `factact-staging-run`, and PSA

Current instance read-back: PostgreSQL 17.11, Enterprise zonal, `db-custom-1-3840`, 20 GiB SSD, backup/PITR/deletion protection enabled.

## Execution modes

The default is `MIGRATION_MODE=preflight`. It verifies the fixed target, immutable manifest, CLI version, principal, PostgreSQL version, row security, migration history and unexpected objects. It performs no business write.

Apply additionally requires all of:

- `MIGRATION_MODE=apply`
- `MIGRATION_APPLY_APPROVED=true`
- a unique approved `MIGRATION_APPROVAL_ID`
- `MIGRATION_SECURITY_GATE=APPROVED` (hosted) or `ISOLATED_TEST_APPROVED` (disposable acceptance only)
- exact commit/tree/manifest/target values

An advisory lock prevents concurrent execution. A second exact run is a Supabase-managed no-op and must still pass the complete post-read-back.

## Hosted command contract

The Job entrypoint is `scripts/cloud-sql-migration-runner.ts`. Supply the following as environment or Secret-backed values; never place the password in `MIGRATION_DATABASE_URL`:

```text
MIGRATION_ENVIRONMENT=hosted
MIGRATION_DATABASE_URL=postgresql://factact_migrator@127.0.0.1:<explicit-port>/factact_staging
MIGRATION_DATABASE_PASSWORD=<Secret value>
MIGRATION_TARGET_PROJECT=pj-factact
MIGRATION_TARGET_INSTANCE=factact-staging-pg17
INSTANCE_CONNECTION_NAME=pj-factact:asia-northeast1:factact-staging-pg17
MIGRATION_APPLICATION_COMMIT=d2ef290a4a186423fba85d5b7e06e7ff2ecec273
MIGRATION_APPLICATION_TREE=b65b236389959524e92b3b6b46aa27f10f7ac19e
```

The embedded, digest-pinned Cloud SQL Auth Proxy binds `127.0.0.1`, uses `--private-ip`, and terminates when the runner exits. The Job timeout and max retries must be explicitly configured as `1` execution / `0` retries at GCP creation time.

The runner invokes Supabase CLI v3 with `--remote=<password-free local proxy URL>`. `PGPASSWORD` is supplied only to the process environment. The fixed work directory must contain the verified `supabase/migrations` path; the runner rejects symlinks or alternate Hosted paths.

## Fail-closed STOP conditions

Stop without cleanup of business objects, repair or retry when any of these differ:

- server is not PostgreSQL 17;
- target project, instance, connection name or database differs;
- principal attributes differ;
- migration files, hashes, count, order or existing history differ;
- an empty target contains unexpected business schemas or roles;
- backup/PITR/recovery evidence or independent security approval is absent;
- a concurrent migration holds the gate;
- image/SBOM/Trivy/CI/digest evidence is not the approved evidence;
- runtime, OIDC or migration credential separation cannot be independently read back.

After migration, require 73/73 history, 57/57 FORCE RLS, 49 executor functions, 27 runtime RPCs, zero PUBLIC/OIDC/migrator executor EXECUTE, fixed search paths, exact ADMIN-only memberships and Registry preflight `RETURN_INSTALLED`.

## Failure and rollback

Each existing migration retains its own transaction boundary. On interruption, record the exact committed ledger and unapplied suffix. Do not automatically retry, delete the database, remove roles, run a down migration or repair history. Recovery is a separate decision based on the pre-run backup/PITR point and captured ledger. Destructive restore requires separate approval.

Evidence excludes passwords, tokens, personal identifiers and full connection strings. Preserve timestamps, image/manifest digest, approval ID, target identity, before/after history counts, read-back counts, exit status and cleanup status.

## D3-D isolated acceptance

`scripts/cloud-sql-migration-runner-acceptance.sh` uses uniquely named disposable Docker resources and PostgreSQL 17. It validates empty preflight, explicit approval, 73 migrations, exact no-op replay, concurrency denial, principal drift, unexpected schema/public objects, same-count RPC substitution, wrong target, CLI failure/timeout, lock-connection loss and credential non-exposure. `scripts/cloud-sql-migration-cli-compatibility.sh` separately verifies v2-full-to-v3-no-op and v2-partial-to-v3-resume behavior. The harness removes only its own container, network and temporary directory. It must run on `atlib-test-runner` with an immutable PostgreSQL digest and a scanned runner image.

## D3-E hosted execution gate

The D3-E runner may be proposed for Hosted use only after all of the following are independently read back:

- repository HEAD/tree, migration manifest and ACL ledger match the reviewed commit;
- the deployed Job references the reviewed immutable runner image digest and no mutable tag;
- runner SBOM and current Trivy database report CRITICAL 0 / HIGH 0;
- the Job uses the dedicated Migration SA, private network path, zero retries and an explicit timeout;
- only the Migration SA can access the pinned migration Secret version, and the Job has no administrator credential;
- the execution caller cannot mutate the Job or Secret and has the separately approved migration execution authority;
- PostgreSQL 17 target identity, backup/PITR/recovery point, empty-target preflight, Migration Principal attributes and advisory lock all pass;
- Hosted security approval is recorded separately from the environment variables passed to the Job.

Any mismatch is STOP. Do not update the Job, repair history, initialize the target, broaden IAM/SQL privileges, or retry automatically to make the gate pass. D3-E does not itself authorize creation of the Job, Database, roles, Secrets, IAM bindings, Hosted Migration, application deployment, or production merge.

## D3-F release identity mapping

The business schema and migration identity remains the reviewed PR #203 asset, independently of a later application or runner commit:

- migration source commit `d2ef290a4a186423fba85d5b7e06e7ff2ecec273`;
- migration source tree `b65b236389959524e92b3b6b46aa27f10f7ac19e`;
- 73-file normalized-LF manifest SHA-256 `70943ab50b1f7e96e3e323ce4c964e7f416133170f157d0ca3f2485e2332546e`;
- ACL ledger SHA-256 `0326baedd82e2e33f023caae3df8466eab34bfac7c86f3e255f5dadfcc787899`.

The D3-F integrated Git commit/tree identifies the reviewed application Dockerfile, the hardened migration-runner termination behavior, and the documentation that maps them to those immutable migration assets. It does not replace or regenerate the migration manifest. The Hosted Migration Job must pin the reviewed D3-F runner image digest. A later application-serving revision must separately pin the reviewed D3-F application image digest. Neither image may be inferred from a mutable tag or from the other image's Git identity.

Before any Hosted execution, the approval record must therefore contain all of the following as separate fields: migration source commit/tree, manifest hash, ACL-ledger hash, integrated D3-F commit/tree, runner image digest, application image digest, CI runs, SBOM hashes and scan timestamps. A mismatch in any field is STOP.

The read-only Cloud SQL configuration confirmed on 2026-12-06 remains: project `pj-factact`, instance `factact-staging-pg17`, PostgreSQL 17.11, Enterprise zonal `db-custom-1-3840`, 20 GiB SSD, private IP only on `factact-staging-vpc`, backup and PITR enabled, and deletion protection enabled. The proposed `factact_staging` database and its database roles are not created by D3-F.

Creation or update of Artifact Registry, Service Accounts, IAM, Secrets, a Cloud Run Job, the database, SQL roles, Direct VPC configuration, Hosted Migration, or an application-serving revision remains a separate approval. Read-only preflight must precede apply. Apply must use a separately approved execution record, a fixed Job definition, zero retries, an explicit timeout, a pinned Secret version and immutable runner digest. Post-run acceptance requires the full migration ledger, RLS and ACL read-back and a second exact no-op run. Failure never authorizes automatic repair, retry, restore or cleanup of business objects.

## D3-G3 staging construction read-back (2026-12-07)

The Product Owner approved a staging-only initial-construction exception using one existing administrator, fixed assets, before/after read-back, audit evidence and fail-closed execution. This is not independent human segregation of duties and must not be reused for Production. Hosted Migration Apply, application deployment, merge and release remain unapproved.

The approved construction created the dedicated Artifact Registry repository, Migration and Runtime service accounts, an instance-scoped `roles/cloudsql.client` binding, the `factact_staging` empty database, the non-SUPERUSER `factact_migrator` principal and a Migration-SA-only password Secret. The registry image is the OCI index `sha256:395e34e76ca0bfd71d69ddb0de257dd8ecdcfb67b54c7ddce741102147377e4d`; Cloud Run selected its linux/amd64 manifest `sha256:71ddbc3432ee7e6af9aeef06ab0d5865067e2bf559634f2bedb9cbcf8970f9be`. The fixed preflight Job definition has normalized SHA-256 `03a773633d6bb105faba676633702ac73d377a5d1e0ad441a486cf4139b28889`, retry zero, one task, one parallel task, a 1200-second timeout, Direct VPC egress and Secret version 1. It has no Apply approval ID or Hosted security-approval value.

The independent empty-database read-back found no custom schema, no migration history, no public business object, no residual membership and an available migration advisory lock. The Migration Principal was LOGIN, CREATEROLE, NOINHERIT, NOSUPERUSER, NOCREATEDB, NOREPLICATION and NOBYPASSRLS. On-demand backup `1796619324829` completed successfully before the preflight attempt. Temporary bootstrap Job, service account, administrator Secret and their IAM bindings were removed after read-back.

Hosted preflight execution `factact-staging-migration-preflight-8vlsq` failed closed before database connection with `MIGRATION_GATE_HOSTED_PATH_OVERRIDE`. The fixed Dockerfile sets `SUPABASE_BIN=/usr/local/bin/supabase`, while `loadRunnerConfig()` rejects the presence of `SUPABASE_BIN` in Hosted mode even when it equals the compiled fixed path. No migration or business DDL/DML ran. Do not retry or weaken the gate. A separately reviewed runner fix, rebuilt immutable image, security scan, CI and updated Job-definition hash are required before the Hosted preflight can be executed again.

## D3-G4 hosted runner contract correction candidate (2026-12-07)

The failure was caused by a contract mismatch between the completed image configuration and the existing fail-closed Hosted configuration loader. The Dockerfile injected `SUPABASE_BIN` into every runtime, while Hosted mode intentionally rejects every non-empty path override, including a value equal to the compiled fixed path. The candidate correction removes only that image-level environment variable. Isolated acceptance continues to inject the same fixed CLI path explicitly; the Hosted override rejection, fixed paths, fixed timeout, manifest and ACL-ledger hashes, Apply approval gate, proxy monitoring and advisory lock are unchanged.

The completed candidate image passed an offline Hosted-startup contract gate with `--network none`: its image environment does not contain `SUPABASE_BIN`, its user is `65532:65532`, Node.js is `24.23.0`, and `/usr/local/bin/supabase` is version `3.5.0`. The image-internal runner selected `preflight`, the fixed CLI path and the fixed 900000-ms CLI timeout, and verified the 73-file migration manifest plus the 49-function/27-RPC ACL ledger. Supplying `SUPABASE_BIN` externally in Hosted mode and invoking the real entrypoint for an unapproved Apply both failed closed.

Disposable PostgreSQL 17 acceptance then passed empty preflight, 73/73 apply, exact second-run no-op, FORCE RLS 57/57, 49 executor functions, 27 runtime RPCs, zero PUBLIC/OIDC/migrator executor EXECUTE, fixed search path 49/49, four ADMIN-only memberships and Registry `RETURN_INSTALLED`. No manual ACL correction was used. The current Trivy database reported CRITICAL 0 / HIGH 0. CycloneDX SBOM SHA-256 is `2ed4ac5d15118d176b729c788eddb3dee1e78f5ede6ef8cfd92a5561818c4186`; Trivy JSON SHA-256 is `5dd57318a7ef2c7b21d5f0d81aef35af976efcdeae04a03e88bcbbb7cd6ce815`.

The local BuildKit identities are OCI index/image ID `sha256:ea93fbbb6ab713a727b61750128e75555e123c4276f13dbe5379b34d272039ff` and linux/amd64 platform manifest `sha256:a6a3ecc1db9feb89026400fa236c3ea3b0ad40357a3e5b5eada86b1c9830f9ef`. They are local candidate identities, not Artifact Registry digests. A registry push remains separately unapproved; after a reviewed push, both registry OCI index and selected linux/amd64 manifest must be independently read back before Job mutation.

The existing Job was read back unchanged: one task, parallelism one, retry zero, 1200-second timeout, dedicated Migration SA, Direct VPC, private-range egress, Secret version 1, `MIGRATION_MODE=preflight`, `MIGRATION_APPLY_APPROVED=false`, and no Apply approval ID. The only proposed Job mutation is replacing the old immutable image reference with the newly read-back registry OCI index. The updated normalized Job SHA-256 cannot be finalized from a local image ID. After registry publication, obtain the current Job JSON, replace only `spec.template.spec.template.spec.containers[0].image`, remove server-generated metadata/status and volatile client labels exactly as in the D3-G3 normalization, serialize canonical JSON with recursively sorted object keys, and calculate SHA-256. A diff containing any other semantic field is STOP.

Hosted re-entry remains a separate approval: publish the reviewed image, verify both registry digests and scans, calculate and review the new normalized Job hash, update only the image digest, read the Job back, and execute preflight once. Do not Apply, retry automatically, change IAM/DB/Secret/VPC/SA/Registry, deploy the application, merge, or release. `SECURITY_NO_GO` remains in force.

## D3-G5 hosted preflight re-entry result (2026-12-07)

The approved re-entry registered a new uniquely tagged OCI image and independently read back registry index `sha256:59dd63fcacab37bd06ec3aabdbd06487a09d536887ad604469f0f53de2e4155f`, linux/amd64 manifest `sha256:a6a3ecc1db9feb89026400fa236c3ea3b0ad40357a3e5b5eada86b1c9830f9ef`, and config `sha256:b47054be2014843ce1c9b44269f2ba7f48ffe2b510d99f9af79a7ac3a89d560d`. The executable manifest and config match the D3-G4 candidate. The rebuild SBOM retained the same 227 components; its SHA-256 is `1bc5e390684a9d55bfa4ce3e61592e2b8569be1bb68d901be1d1ea6a08c165be`. Trivy JSON SHA-256 is `e7d79bbe1779dbdb4f5e96949b1b674364455bf276f17beb9cc4ae208632e15f`, with CRITICAL 0 and HIGH 0.

The D3-G3 normalization was reproduced exactly: the live old Job calculated `03a773633d6bb105faba676633702ac73d377a5d1e0ad441a486cf4139b28889`. Replacing only the image reference produced and read back normalized SHA-256 `b4ad5ee55bda116ff2e87ab591244758b0d6d05a34607554371832a31b430b20`. Job generation 2 retains one task, parallelism one, retry zero, a 1200-second timeout, the dedicated Migration SA, Direct VPC, Secret version 1, preflight mode, Apply false, and no approval variables.

The one authorized execution, `factact-staging-migration-preflight-698jt`, failed closed with zero successful tasks. It proved the D3-G4 path correction was active: the runner passed configuration and fixed-asset checks, started the Auth Proxy, and reached the private Cloud SQL endpoint. PostgreSQL SCRAM authentication then failed with `client password must be a string`. The runner uses `new Pool({connectionString, password})`; the installed `pg` connection-parameter parser replaces the explicit password with `null` when the password-free `connectionString` is parsed. Disposable acceptance used trust authentication and therefore did not exercise this Hosted SCRAM condition.

No migration CLI or business DDL/DML ran. There was no automatic retry. The updated Job and the new registry image remain for review as required; no rollback or old-image deletion was performed. Cloud SQL remains RUNNABLE on PostgreSQL 17 with no public IP, backup/PITR and deletion protection enabled. Secret version 1 remains enabled and both dedicated service accounts still have zero user-managed keys. The STOP condition prevents a second preflight and prevents the temporary administrator read-back workflow. A separately reviewed minimal runner correction and an authentication-enforcing acceptance case are required before another Hosted preflight. Apply, application deployment, merge, release and security-gate release remain NO-GO.

## D3-G6-R1/R2 SCRAM correction and mandatory image gate (2026-12-08)

Inspection of the exact D3-G5 image confirmed `pg` 8.23.0, `pg-pool` 3.14.0 and `pg-connection-string` 2.14.0. The password loss occurs inside `ConnectionParameters`: the Pool's password property is non-enumerable, so copying the Pool options omits it; parsing the password-free connection string then supplies an empty password and the `val('password')` fallback uses absent `PGPASSWORD`, producing `null` immediately before SASL. A direct `pg.Client({connectionString, password})` has the same overwrite behavior. The prior D3-G6 fixture did not reproduce Hosted because it set `PGPASSWORD` to a wrong string, changing the observed failure from non-string to ordinary authentication rejection.

The accepted correction constructs the migration lock Pool only from discrete `host`, `port`, decoded `user`, `database` and explicit `password` fields. The password-free URL remains the Supabase CLI input and `PGPASSWORD` remains confined to that child process. The fixed dependency versions, Secret contract, proxy monitoring, advisory lock, path/timeout override rejection and approval gates are unchanged.

Every completed migration-runner image must now pass the SCRAM image gate against PostgreSQL 17 TCP `scram-sha-256`: verify a SCRAM verifier without printing it; reproduce the old failure with `PGPASSWORD` absent; authenticate the corrected Pool with a special-character synthetic password; reject a wrong password with SQLSTATE `28P01`; prove an incorrect fallback cannot override the explicit password and a correct fallback cannot rescue an explicitly wrong password; verify `current_user` and `current_database`; and exercise Supabase CLI 3.5.0 with a password-free URL plus `PGPASSWORD` for both positive and negative authentication. Synthetic credentials are supplied through parent environments and Docker `-e NAME`, never as command arguments, psql variables, logs or evidence.

The 2026-12-08 isolated run passed that gate and the complete existing acceptance: preflight, 73/73 apply, exact no-op replay, FORCE RLS 57/57, 49 executor functions, 27 runtime RPCs, zero PUBLIC/OIDC/migrator executor EXECUTE, fixed search paths 49/49, four ADMIN-only memberships and Registry `RETURN_INSTALLED`. It also passed the existing override, unapproved Apply, manifest, ACL, timeout, connection-loss, concurrency and principal-drift failures. Disposable PostgreSQL/container/network resources were absent after cleanup.

The completed local image identity is BuildKit OCI index/image ID `sha256:dd1f81f397fb049547763fc0ac59d31a71b24942b5605f7c3326e449ecd19238`, linux/amd64 manifest `sha256:8ff00dca6c2495b1f7ac73c07a7437dee1e8f7c6074a580fb7ab71b02031b001`, and config `sha256:e4fdd5d096b1a826bacae01739e819d0f46824ff08d01291563b8bdb883e9d7d`. It ran as UID/GID `65532:65532` with Node.js 24.23.0 and Supabase CLI 3.5.0. Its 227-component CycloneDX SBOM SHA-256 is `6736821936e85606d26737e12e791fe42ce0f186d6812614372f6a9595e3d0f5`; Trivy JSON SHA-256 is `72770d8d056042f7a3898d4d2f3a2a1537904e7d994a0889d4212dea75e9da5e`, scanned at `2026-12-08T05:49:39Z` with CRITICAL 0 and HIGH 0. The acceptance log SHA-256 is `850e59bd07114a84086d75a5cbcf8a61b6985311c32884286bca55fea80dd7db`. These are local identities, not Artifact Registry digests.

The existing generation-2 Hosted Job, Registry image, Secret version 1, Cloud SQL, service accounts, IAM, VPC and database remain unchanged. Registry publication, an image-only Job update and one Hosted preflight require separate authorization. `SECURITY_NO_GO`, Hosted Apply NO-GO, application deployment NO-GO, merge NO-GO and production release NO-GO remain in force.

## D3-G7 hosted preflight final acceptance (2026-12-10)

The Product Owner authorized the credential-scan correction, immutable image publication, an image-only update of the existing preflight Job, one Hosted preflight execution, independent read-back and cleanup. The acceptance harness correction is commit `d2c1da2537817a8ba13b885c4136e352c7b53ec9`, tree `e13a417dd3e5909e67c46c148ec1920df0cc6ef7`. It replaces process-argument credential matching with a fail-closed in-image buffer scan: clean evidence passes, while credential exposure, unreadable evidence, missing evidence and an empty credential all fail closed. The completed runner image itself remains the previously accepted D3-G6-R2 artifact built from the reviewed runner source; the harness commit does not change its executable contents.

The image was published under a unique tag and independently read back as Artifact Registry OCI index `sha256:dd1f81f397fb049547763fc0ac59d31a71b24942b5605f7c3326e449ecd19238`, linux/amd64 manifest `sha256:8ff00dca6c2495b1f7ac73c07a7437dee1e8f7c6074a580fb7ab71b02031b001`, and config `sha256:e4fdd5d096b1a826bacae01739e819d0f46824ff08d01291563b8bdb883e9d7d`. The image remains Node.js 24.23.0, UID/GID `65532:65532`, Supabase CLI 3.5.0, and has no `SUPABASE_BIN` in Config.Env. The D3-G6-R2 CycloneDX SBOM remains 227 components with SHA-256 `6736821936e85606d26737e12e791fe42ce0f186d6812614372f6a9595e3d0f5`. A new scan of the exact registry digest with the 2026-12-10 Trivy database reported CRITICAL 0 / HIGH 0; Trivy JSON SHA-256 is `b47ae8e02c5143e0f775ee44169ce570dd6fea37bda130f66a00459169ed0756`.

The generation-2 Job normalized to the previously recorded SHA-256 `b4ad5ee55bda116ff2e87ab591244758b0d6d05a34607554371832a31b430b20`. Replacing only its immutable image reference produced generation 3 and normalized SHA-256 `569d1cbdf06b8e4d3fe0f7fadcc9befad259117e07e0c185f709f8aa153df6a6`. Read-back preserved one task, parallelism one, retry zero, 1200-second timeout, the dedicated Migration SA, Direct VPC private-range egress, Secret version 1, preflight mode, Apply false, and no Apply/security approval values or Hosted overrides.

The single authorized execution `factact-staging-migration-preflight-789s7` succeeded without retry. Cloud Run selected the linux/amd64 manifest above. The runner verified the fixed PR #203 migration commit/tree, 73-file manifest, ACL ledger, target project/instance/database and Supabase CLI, started the Auth Proxy, authenticated over private Cloud SQL with SCRAM, and returned `PASS` in preflight mode. Migration history remained 0 before and 0 after; no migration Apply, business DDL or business DML ran. Auth Proxy metrics export emitted a non-fatal warning because the dedicated Migration SA lacks `monitoring.timeSeries.create`; no IAM broadening was performed or is required for this preflight result.

An independent SELECT-only read-back used a temporary Job with the same immutable image, Migration SA, Secret version and private network. Its first two diagnostic starts failed before database access because the temporary Node command used unsupported module-loading forms; the fixed-path third execution `factact-staging-d3g7-readback-66mgg` succeeded. It confirmed PostgreSQL 17.12, `factact_migrator` on `factact_staging`, the exact non-SUPERUSER principal attributes, database owner `postgres`, zero migration history, zero custom schemas, zero public business objects, zero residual Migration-Principal memberships, no other sessions, and successful acquire/release of the advisory lock. The temporary Job was deleted and independently confirmed absent.

The Cloud SQL instance remains private-IP only, RUNNABLE, with backup, PITR and deletion protection enabled. Secret version 1 remains enabled; the dedicated Migration and Runtime service accounts retain zero user-managed keys. The temporary OS Login key, IAP tunnel, VM diagnostic files and local temporary key directory were removed; the three pre-existing SSH key hashes remained unchanged. No permanent IAM, database, Secret, VPC or service-account change was made beyond the authorized retained registry image and generation-3 Job image reference.

This result accepts the Hosted **preflight path only**. `SECURITY_NO_GO`, Hosted Migration Apply NO-GO, application deployment NO-GO, merge NO-GO and production release NO-GO remain in force. A later Apply requires an independently approved execution record and all existing backup, identity, manifest, ledger, Job-definition and post-run read-back gates.

## D3-H staging Hosted Migration Apply acceptance (2026-12-10)

The Product Owner approved staging-only migration execution record `FACTACT-D3H-STG-20261210-01`. The approval was limited to the fixed `pj-factact` Cloud SQL instance/database, `factact_migrator`, 73-migration manifest, ACL ledger, immutable runner image, one initial Apply, one post-acceptance no-op execution, independent read-back and temporary-asset cleanup. The D3-G3 single-owner compensating control was reused for Staging only; it is not equivalent to independent human segregation of duties and must not be reused for Production.

Immediately before Apply, HEAD/tree were `c8a242c42478290057633bc6304ff9eac1948018` / `dae42da749b7e27f92d7d3a20f7554927a4e5a48`; both CI runs were successful. Registry index `sha256:dd1f81f397fb049547763fc0ac59d31a71b24942b5605f7c3326e449ecd19238`, selected amd64 manifest `sha256:8ff00dca6c2495b1f7ac73c07a7437dee1e8f7c6074a580fb7ab71b02031b001`, migration manifest `70943ab50b1f7e96e3e323ce4c964e7f416133170f157d0ca3f2485e2332546e`, ACL ledger `0326baedd82e2e33f023caae3df8466eab34bfac7c86f3e255f5dadfcc787899`, SBOM and Trivy CRITICAL 0 / HIGH 0 evidence remained fixed. Generation-3 preflight Job read back to normalized SHA-256 `569d1cbdf06b8e4d3fe0f7fadcc9befad259117e07e0c185f709f8aa153df6a6` and was not modified.

Cloud SQL was RUNNABLE on PostgreSQL 17.12, private-IP only, with backup, PITR and deletion protection enabled. There was no concurrent Cloud SQL operation or Job execution. Secret version 1 was enabled and both dedicated service accounts had zero user-managed keys. The empty-database and Migration Principal conditions were reused from the same-day D3-G7 independent read-back. A new on-demand pre-Apply backup, ID `1796878797381`, ran from `2026-12-10T04:59:57.388Z` to `2026-12-10T05:01:28.569Z` and completed `SUCCESSFUL`. Restore remains a separate approval because Cloud SQL backup/PITR is instance-scoped and database roles can be cluster-scoped.

Temporary Apply Job `factact-staging-migration-apply-d3h` used only the approved Apply environment values, dedicated Migration SA, Direct VPC, Secret version 1, one task, parallelism one, retry zero and 1200-second timeout. Its normalized definition SHA-256 was `3ba40f1a87efaa72b3605c1815f9cfbac37ff031ab4947b1165a9bb5ee10d9fc`. Initial execution `factact-staging-migration-apply-d3h-cjmmd` completed successfully and emitted runner `PASS`: Hosted Apply, migrations 0 to 73, FORCE RLS 57/57, 49 executor functions, 27 runtime RPCs, zero PUBLIC/OIDC/migrator executor EXECUTE, fixed search paths 49/49, four ADMIN-only memberships and Registry `RETURN_INSTALLED`. No repair, manual SQL or manual ACL correction was used.

Independent SELECT-only execution `factact-staging-d3h-readback-v29ff` confirmed PostgreSQL 17.12, current user `factact_migrator`, database owner `postgres`, CONNECT/CREATE, row security on, the exact non-SUPERUSER principal attributes, migration history 73 from `20260909000100` through `20261205000100`, tables/RLS 57/57, executor functions 49, runtime RPC 27, unwanted EXECUTE zero, search paths 49, ADMIN-only membership 4, no competing FACTACT session, free advisory lock and Registry `RETURN_INSTALLED`. Two earlier temporary diagnostic starts failed before database access due only to the temporary Node command form; neither performed SQL or altered the database.

After that acceptance, the same immutable Apply Job was executed exactly once more for idempotency. Execution `factact-staging-migration-apply-d3h-npjcc` returned runner `PASS`, migrations 73 to 73, and the same RLS/ACL/Role/Registry read-back; no migration was reapplied. Post-no-op independent execution `factact-staging-d3h-readback-k8956` returned the same accepted state and zero competing session.

The Apply-capable Job and temporary read-back Job were deleted and independently confirmed absent. The generation-3 preflight Job, registry image, Cloud SQL instance/database, applied migration state, dedicated service accounts, Secret version 1, VPC/subnet/PSA and successful backup remain. Final read-back found Cloud SQL RUNNABLE, PostgreSQL 17.12, private IP only, backup/PITR/deletion protection unchanged, Secret version 1 enabled, zero user-managed SA keys and no active Cloud SQL operation. No temporary SSH key, IAP tunnel, VM asset, SA, Secret or IAM binding was created in D3-H.

The Auth Proxy metrics warning remains the accepted least-privilege observability gap; no monitoring IAM was added. D3-H incurred only the on-demand backup storage and short Cloud Run Job executions; no permanent billable resource was added. Exact billing is provider-accounting dependent. Hosted Migration Apply is accepted for this fixed Staging database only. Overall `SECURITY_NO_GO`, application deployment NO-GO, merge NO-GO and production release NO-GO remain in force.

## D3-J2-R2 Migration 75 Hosted result (2026-12-12)

The Product Owner authorized a forward-only update from exact `BASELINE_74` to
`INSTALLED_75`. The immutable Runner was published as OCI index
`sha256:97fd0f778cf9b8b4232b1f464829463446255fb2d8506535585f7e28c90a1b6c`,
selecting linux/amd64 manifest
`sha256:a4707c01d84af5916c21ee057c6df704b1f8e558e8bbc56d9a17d61c64da1577`.
The exact preflight passed at 74/74. Backup ID `1797061675110` then completed
SUCCESSFUL. The one approved Apply execution `factact-d3j2r2-apply-glhv7` applied only
Migration 75 and returned `INSTALLED_75`; it did not reapply migrations 001-074.
Post-Apply execution `factact-d3j2r2-preflight-gx7mh` passed at 75/75 with no-op
history and the fixed RLS/ACL ledger.

The accepted state is FORCE RLS 57/57, business Executor functions 49, Runtime RPCs
27, Identity Executor functions 10, Grant Executor functions 4, Grant Runtime EXECUTE
2, Grant policies 14 and zero unwanted PUBLIC/OIDC/Migrator EXECUTE. The Grant ledger
also verifies zero table-level grants and the exact column-level privilege set. Both
temporary Jobs and all temporary SSH/VM assets were removed. The permanent preflight
Job, private Cloud SQL instance/database, Secret version 1, service accounts, network,
Registry image and Migration 75 state remain.

This result does not authorize Hosted Grant Approver registration or Grant issuance.
It does not change the serving Application, Traffic, IAP, OAuth, Identity or Operator.
`SECURITY_NO_GO`, merge NO-GO and formal service-start NO-GO remain in force.

## D3-J2-R3 Hosted Grant Approver result (2026-12-13)

Approval `PO-D3J2-R3-GRANT-APPROVER-20261212` used the existing private Cloud SQL
path, Migration Principal, ACTIVE atLIB Tenant/Operator/Identity and a fresh verified
Google proof. Execution `factact-d3j2r3-grant-approver-qfxqc` created exactly one
ACTIVE Grant Approver and one matching bootstrap Audit in one transaction. Independent
transaction-scoped read-back confirmed exact binding 1, Scoped Grants 0, management
requests 0, Migration 75, FORCE RLS 57/57 and residual policies 0.

The single-use Secret version, temporary Jobs, temporary Registry image, proof, OS
Login registrations and VM assets were removed. Existing Secret version 1, Cloud SQL,
Application, Traffic, IAP, OAuth and business authority state were retained. No Grant
was issued. `SECURITY_NO_GO`, merge NO-GO and formal service-start NO-GO remain.
