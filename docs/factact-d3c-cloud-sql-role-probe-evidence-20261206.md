# FACTACT D3-C Cloud SQL Role Probe evidence (2026-12-06)

## Scope and boundaries

- Project: `pj-factact`
- Region: `asia-northeast1`
- Candidate branch: `feat/factact-d3b-cloud-sql-role-probe-20261205`
- Probe implementation HEAD: `c7948a43c5798ae372a28cd45e081c5c661dda72`
- No FACTACT business migration was applied.
- No FACTACT application was deployed.
- `SECURITY_NO_GO` and Hosted Migration No-Go remain in force.

## Fixed probe image

- Runner image index digest: `sha256:96b7735cc6f739e8c02c23458c4732b062ff81ae68ef12631409c014d399a135`
- Cloud SQL Auth Proxy base (linux/amd64): `sha256:66c84ac0dbbe2bb75fd0c7fcd28af52c0de2eadf7ae94fa37e9e7f17d75d6098`
- PostgreSQL 17 Alpine base (linux/amd64): `sha256:e80acae3f1109e8e4533618b594918936f2858c63afc7204c4773148a673add8`
- Runtime: linux/amd64, UID/GID `65532:65532`
- PostgreSQL client: 17.12
- Cloud SQL Auth Proxy: 2.28.2+container
- Build upgrades official Alpine packages before creating the final image and removes the unused `gosu` binary.
- Trivy result with the current DB: CRITICAL 0, HIGH 0.

Local evidence copies:

- `C:\Users\YoshihisaHagisaka\Documents\Codex\d3c-evidence-20261206\scan-cleanup.log`
  - SHA-256 `CB8C7AE8C096E4545B3DD980936EC80FFF4838F37FD871EF121566C3B871F5A0`
- `C:\Users\YoshihisaHagisaka\Documents\Codex\d3c-evidence-20261206\d3c-sbom.json`
  - SHA-256 `CE308032CEEADADBD218C3A52E99F600A04CD8EC911B57919DB661EB69DE5CD8`
- `C:\Users\YoshihisaHagisaka\Documents\Codex\d3c-evidence-20261206\d3c-image-inspect.json`
  - SHA-256 `CD9AB29C48CA9FDE5AFF33BE964C795C94D6FA680B5C434BE611DC13A6D416F9`

The first Alpine candidate was rejected before GCP execution because it contained 14 HIGH OS findings and the unused `gosu` binary contained 25 HIGH and 1 CRITICAL finding. The Cloud SQL Proxy binary itself had zero findings. The final image used official fixed Alpine packages and removed `gosu`; no vulnerability was ignored.

## Cloud SQL read-back

- Instance: `factact-staging-pg17`
- Database version: PostgreSQL 17 (server reported 17.11)
- Edition/tier: Enterprise, `db-custom-1-3840`
- Availability: zonal
- Storage: 20 GiB SSD with auto-increase
- Network: private IP only on `factact-staging-vpc`
- Private address: `10.80.1.3`
- Backup: enabled
- PITR: enabled
- Deletion protection: enabled

## Role Probe result

- Successful Cloud Run execution: `factact-d3-role-probe-7nh8c`
- Fixed execution image: `sha256:96b7735cc6f739e8c02c23458c4732b062ff81ae68ef12631409c014d399a135`
- Migration principal: non-SUPERUSER, CREATEROLE, NOINHERIT, NOBYPASSRLS
- PostgreSQL-created executor membership grantor: `cloudsqladmin`
- Membership: ADMIN TRUE, SET FALSE, INHERIT FALSE
- Self-grant and SET LOCAL ROLE flow: PASS
- Executor-owned SECURITY DEFINER functions with fixed `search_path`: PASS
- Runtime allow-listed RPC invocation: PASS
- Runtime private helper invocation: denied
- Runtime executor role switch: denied
- OIDC role RPC invocation: denied
- Unprivileged role RPC invocation: denied
- Failure injection after self-grant: SQLSTATE P0001 and rollback PASS
- General failure injection: SQLSTATE P0001 and rollback PASS
- Final probe database and fixed probe roles: zero residue

The first execution failed before SQL because the piped CLI password prompt did not produce the same value as Secret version 1. It created no probe database or role. The password was reset without putting it in logs or command arguments, Secret version 2 was fixed in the Job, and the successful run used version 2.

The second execution reached the login fixture but exposed an observability and cleanup weakness in the runner. The runner was changed only to add fixed stage markers, exact runtime identity comparison, startup recovery for the fixed D3-C names, and an EXIT/INT/TERM cleanup trap. The final execution recovered only the fixed prior probe names, completed all checks, and verified final zero residue.

## CI

- Push run `47600611654`: SUCCESS
- PR run `47600615204`: SUCCESS
- Typecheck, unit, DB Golden, and browser checks passed in both runs.

## Cleanup

Removed after the successful probe:

- Cloud Run Job `factact-d3-role-probe`
- Secret `factact-d3-probe-db-password`
- conditional `roles/cloudsql.client` binding for the exact instance
- Service Account `factact-d3-probe@pj-factact.iam.gserviceaccount.com`
- Artifact Registry repository `factact-d3-probe` and its images
- VM-local D3-C images and `$HOME/factact-d3c-20261206`
- the D3-C OS Login key, IAP tunnel, local temporary key directory, and temporary password files

Preserved:

- Cloud SQL instance `factact-staging-pg17` as the approved future Staging candidate
- existing `factact-staging-vpc`, `factact-staging-run`, and `factact-staging-psa`
- all pre-existing SSH keys and gcloud configuration

## Remaining gates

- `SECURITY_NO_GO` remains until the independent FACTACT application Distroless/OpenSSL release-candidate lane meets its gate.
- Hosted Migration and FACTACT application deployment remain prohibited.
- Before Hosted Migration, repeat the final instance configuration, IAM, package, image digest, and Migration 73 grantor/ADMIN-only read-back against the approved release candidate.
