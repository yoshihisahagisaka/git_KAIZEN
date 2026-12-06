# FACTACT D3-D Migration Runner evidence (2026-12-06)

## Fixed scope

- Branch: `feat/factact-d3d-hosted-migration-runner-20261206`
- Base: `9980ffbd8d50d4f0e37c7a43e19e906888af7423`
- Application: commit `d2ef290a4a186423fba85d5b7e06e7ff2ecec273`, tree `b65b236389959524e92b3b6b46aa27f10f7ac19e`
- Manifest: 73 migrations; manifest SHA-256 `70943ab50b1f7e96e3e323ce4c964e7f416133170f157d0ca3f2485e2332546e`
- Supabase CLI: 2.117.0
- Node base: `node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54`
- PostgreSQL acceptance base: `postgres:17-alpine@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73`
- Cloud SQL Auth Proxy base: `sha256:66c84ac0dbbe2bb75fd0c7fcd28af52c0de2eadf7ae94fa37e9e7f17d75d6098`

No Hosted database, Cloud SQL role, Secret, IAM policy or application service was changed.

## Functional isolated acceptance

The runner was built and executed as UID/GID 65532 on `atlib-test-runner` against a uniquely named disposable PostgreSQL 17 container and network. The container and network were removed by the exit trap.

Measured results:

- empty database read-only preflight: PASS
- explicit apply approval gate: PASS
- ordered migration apply: 73/73 PASS
- exact second execution: no-op, history 73/73 PASS
- FORCE RLS: 57/57
- executor-owned functions: 49
- runtime RPC allow-list: 27
- PUBLIC executor EXECUTE: 0
- OIDC minter executor EXECUTE: 0
- migrator executor EXECUTE: 0
- fixed executor search path: 49/49
- executor ADMIN-only memberships: 4/4
- Registry preflight: `RETURN_INSTALLED`
- unexpected schema, wrong target, principal drift, unauthorized apply and concurrent execution: rejected

Two build defects were found and corrected before acceptance: build-only Supabase/tsx dependencies were absent from the production stage, and the CLI had no writable nonroot HOME. An early shell pipeline incorrectly hid a CLI failure; the pipeline was removed and that run is not accepted as evidence. A localhost Supabase CLI connection now receives `PGSSLMODE=disable` only for the Proxy/local hop.

## Security scan

Trivy image `aquasec/trivy@sha256:8f6bb947dbc528902e11f2f5be52f7b519f6a39d5d148f41166f2040499768fb` was used with an updated vulnerability database. SBOM and scan JSON were retained outside Git.

The first accepted functional image returned CRITICAL 0 / HIGH 39. Twenty findings were from the runtime-unneeded npm `tar` package. npm/corepack were removed, and the final image `sha256:a4e6b2df109295b9ce6e87184778c32dd812864ac04036282cccfa8327a70e7e` was functionally reaccepted with all 73 migrations and rescanned.

The final result is CRITICAL 0 / HIGH 19. All remaining findings are embedded Go dependencies in the fixed Supabase CLI 2.117.0 binary (Docker CLI/engine libraries, pgproto3, klauspost/compress, x/net and Go stdlib). They cannot be ignored or replaced without revisiting the fixed CLI constraint. The supplied CLI therefore does not currently meet the required HIGH 0 gate. `SECURITY_NO_GO`, Hosted Migration No-Go and application Deploy No-Go remain.

Local evidence directory:

`C:\Users\YoshihisaHagisaka\Documents\Codex\d3d-evidence-final-20261206`

No credential, token or personal identifier is stored in the evidence.

## Repository regression verification

Verification was run from the fixed D3-D worktree after the isolated acceptance:

- dependency install: PASS; npm audit reported 0 vulnerabilities
- TypeScript typecheck: PASS
- unit tests: 26 files / 142 tests PASS
- DB / Golden tests: 50 files / 501 tests PASS
- browser tests: 58/58 PASS
- production build: PASS
- migration manifest: 73 files and SHA-256 values PASS
- `git diff --check`: PASS

The DB suite initially failed before test execution inside the restricted process environment with Node `uv_os_get_passwd` / `ENOMEM`. The unchanged suite was rerun in the normal Windows execution context and completed successfully. This was an execution-environment identity lookup failure, not an application, migration or database assertion failure.
