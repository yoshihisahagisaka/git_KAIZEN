# FACTACT D3-E Migration Runner security evidence (2026-12-06)

## Fixed scope

- Base: D3-D PR #207 HEAD `a1c34a6bfcbf182c875c725bc9f2e728ca9e557e`
- Application: commit `d2ef290a4a186423fba85d5b7e06e7ff2ecec273`, tree `b65b236389959524e92b3b6b46aa27f10f7ac19e`
- Migration manifest: 73 ordered files; normalized-LF SHA-256 `70943ab50b1f7e96e3e323ce4c964e7f416133170f157d0ca3f2485e2332546e`
- ACL ledger: 49 exact executor function signatures and 27 exact runtime RPC signatures; normalized-LF SHA-256 `0326baedd82e2e33f023caae3df8466eab34bfac7c86f3e255f5dadfcc787899`
- PostgreSQL acceptance image: the existing digest-pinned PostgreSQL 17 image from D3-D

No Hosted database, Cloud SQL role, Secret, IAM policy, serving revision, or application service was changed.

## Supabase CLI security resolution

The D3-D Supabase CLI 2.117.0 binary was independently scanned. It returned CRITICAL 0 / HIGH 19. The HIGH findings were embedded Go modules and the Go standard library: Docker CLI/engine libraries, pgproto3, klauspost/compress, x/net, and Go 1.26.5. They could not be removed by deleting npm tooling from the runtime image.

Official release candidates were verified against their published SHA-256 values:

| Candidate | Artifact SHA-256 | Binary/image scan | Result |
| --- | --- | --- | --- |
| Supabase CLI 2.122.1 linux/amd64 tar | `3e54b98e5ead7be0a3b0753526833d4cc9a55304e4d57da0d72f1efc342738ea` | CRITICAL 0 / HIGH 19 | rejected for the hosted runner |
| Supabase CLI 3.5.0 linux/amd64 tar | `bde26c74b368a8f564e931fd2094c1549405ed62e047e42238eb8e38a9fa869c` | dynamically linked; not copied directly into Alpine | not selected |
| Supabase CLI 3.5.0 x86_64 APK | `b0396e9d8770a3770adce7e20ddf6b0b65b60a32f91bd54a143705bc91095078` | CRITICAL 0 / HIGH 0 in the final pinned Alpine image | selected |

The Dockerfile installs only the official, checksum-pinned 3.5.0 APK into the digest-pinned build stage. The runtime remains nonroot and contains neither npm nor corepack.

## CLI v2/v3 compatibility

`scripts/cloud-sql-migration-cli-compatibility.sh` exercised the official v2.122.1 and v3.5.0 CLIs against disposable PostgreSQL 17 databases:

- A: v3.5.0 empty database to 73 migrations: PASS (covered by the full acceptance run).
- B: v2.122.1 applies 73 migrations, then v3.5.0 performs an exact no-op with history 73/73: PASS.
- C: v2.122.1 applies migrations 1-72, then v3.5.0 applies only migration 73 and reports history 73/73: PASS.

Both versions use the existing `supabase_migrations.schema_migrations` ledger. No alternate ledger, repair, down migration, or history rewrite was introduced. CLI v3 uses its supported `--remote` URL contract; the password remains in `PGPASSWORD` and is not placed in arguments or evidence.

## Runner hardening

- Hosted manifest, migrations directory, ACL ledger, CLI path, timeout, commit, tree, project, instance, connection name, and database are fail-closed.
- Hosted path and timeout overrides are rejected. Isolated-test overrides are bounded and cannot authorize Hosted execution.
- Manifest and ACL ledger self-hashes are compiled into the runner. Symlinks and an unexpected migration directory shape are rejected.
- Empty-target preflight rejects unexpected schemas, public tables/views/functions, roles, and migration history.
- Post-read-back compares the exact executor owner/security/search-path map and exact runtime RPC set; counts alone are insufficient.
- The child CLI receives a minimal environment. Passwords and full connection strings are excluded from evidence.
- The runner aborts the CLI on timeout, proxy exit, signal, or loss of the lock-owning database connection, and always closes client/proxy/child resources.
- Apply remains separately gated by exact target identity, security approval, approval ID, immutable assets, and advisory-lock exclusivity.

## Isolated PostgreSQL 17 acceptance

The final runner image was built and exercised on `atlib-test-runner` with disposable, uniquely named Docker resources. The accepted final local image/index digest for run `d3e-acceptance-20261206-r9` was `sha256:801101bb2c56da2680301304513b6cd698e0e78d7b90756ff5269563fc0d2a74`. A registry digest remains a Hosted pre-execution gate after the reviewed commit is built and pushed by CI.

Measured results:

- Node.js `v24.23.0`; Supabase CLI `3.5.0`; UID/GID `65532:65532`
- empty read-only preflight and explicit apply gate: PASS
- ordered migration apply and exact replay: 73/73, second execution no-op
- FORCE RLS: 57/57
- executor functions: 49 exact signatures, owners, security-definer flags and fixed search paths
- runtime RPCs: 27 exact signatures
- PUBLIC, OIDC minter and migrator unwanted executor EXECUTE: 0
- ADMIN-only memberships: 4/4; temporary SET authority recovered
- Registry preflight: `RETURN_INSTALLED`
- simultaneous SQL/manifest tamper, public object, same-count RPC swap, wrong target, principal drift, unauthorized apply, concurrent execution, CLI failure, CLI timeout and lock-connection loss: rejected
- synthetic credential occurrence in retained acceptance evidence: 0
- exit-trap cleanup: no acceptance container or network remained

Two harness-only issues were corrected before the accepted run: Windows transfer converted shell files to CRLF, and one SQL fixture omitted `docker exec -i`. Neither changed product SQL, migration content, or authorization behavior.

## Image security evidence

- npm production audit: 0 vulnerabilities
- runner image Trivy: CRITICAL 0 / HIGH 0
- SBOM, image inspect, version files, Trivy JSON and SHA-256 evidence are retained outside Git at `C:\Users\YoshihisaHagisaka\Documents\Codex\d3e-evidence-20261206`

The official Distroless Node.js 24 / Debian 13 nonroot index now resolves to `sha256:205ca5a5517c7c6177471aa27774daa918e87e291796688877eded3b01e3f8b6`; linux/amd64 manifest `sha256:dfb1dfa6967ad1bfebb2a2a15eeff95b30a6ff5609d443e96c667f9c52a854af`. Its SBOM contains `libssl3t64 3.5.10-1~deb13u1`, and its independent scan returned CRITICAL 0 / HIGH 0. This is evidence for a separate application-image candidate only. The application Dockerfile, build, CI, and full D2 acceptance were not changed or rerun by D3-E.

## Decision boundary

D3-E resolves the Migration Runner image HIGH gate in isolation. Hosted Migration remains No-Go until the committed image digest, repository CI, independent review, backup/recovery evidence, exact Hosted Job configuration, security approval, and preflight/read-back gates are all approved. Application `SECURITY_NO_GO` also remains until the separate Distroless application candidate is built and accepted. No risk acceptance or vulnerability ignore was used.
