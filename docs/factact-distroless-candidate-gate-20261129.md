# FACTACT Distroless candidate gate — 2026-11-29

Decision: retain the tested Distroless runtime packaging as a draft candidate. SECURITY_NO_GO remains in force. No merge, production migration, hosted deployment, risk acceptance or external push send.

## Evidence reported by operator

- Source HEAD: 23dadc10068e4dde2ee66e1fd73e01e8c4feaff6 (PR #173; both GitHub Actions successful).
- Build base: node@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
- Runtime base: gcr.io/distroless/nodejs24-debian13@sha256:675c532423b908f9e56f9d60a4e62309b63cd2a3175acb90a46b96f7ee68e121
- Debian 12 baseline image ID: sha256:2366483c409c94ba10fad80e9054e40aba6d49f149890bbb295354030246f00e
- Distroless image ID: sha256:16dec63ead9f312a9569b2b4199998a0cb5bacfc9410cdde1ada28333c5b687a
- Scanner: aquasec/trivy@sha256:8f6bb947dbc528902e11f2f5be52f7b519f6a39d5d148f41166f2040499768fb (0.76.2)
- VM evidence directory, relative to VM user HOME: factact-push-verify-20261129021254-E9EPFY/distroless.C2wxQd/evidence
- Docker build, dependency lock match, Node 24.22.3, UID 65532, runtime artifact reads, absence of shell/npm, disabled worker and missing-secret fail-closed tests: PASS.
- Baseline npm audit: zero reported vulnerabilities. Candidate dependency lock hashes match baseline; this is not an independent fresh npm audit or an exhaustive proof of binary vulnerability coverage.
- Trivy package findings: CRITICAL 1 -> 0; HIGH 44 -> 2; MEDIUM 118 -> 35; LOW 92 -> 17; UNKNOWN 18 -> 2. OS package count 88 -> 14.
- The expected exit 1 of the missing-secret negative test triggered a STOP_LINE message, but the test subsequently reported PASS. Final exit was security NO_GO.

## Remaining blockers

Both HIGH findings concern libssl3t64 3.5.9-1~deb13u1 in Debian 13.8:
- CVE-2026-107494: https://security-tracker.debian.org/tracker/CVE-2026-107494
- CVE-2026-124709: https://security-tracker.debian.org/tracker/CVE-2026-124709

Debian Security Tracker checked on 2026-11-29: both vulnerable in trixie, fix postponed; bookworm not affected by these two CVEs. No fixed Debian 13 version identified. Both concern QUIC denial of service; applicability review is not a waiver. No arbitrary library substitution or scanner suppression.

## Candidate operation

Final runtime has Node entrypoint /nodejs/bin/node. For the worker, set arguments to dist/worker/request-push-delivery.js (or explicit command /nodejs/bin/node and that argument). Do not invoke npm or shell inside final image. Disabled smoke: docker run --rm --network none -e FACTACT_WEB_PUSH_DELIVERY_ENABLED=false IMAGE dist/worker/request-push-delivery.js.

Dockerfile records the tested base digests and final stage; the prior image evidence belongs to the earlier source plus the generated Dockerfile, not the new Git commit. Rebuild and re-scan the exact release candidate after official fixes become available; record new image digest, scan DB metadata, app and worker smoke, and CI. Confirm web server startup with a synthetic database, real-device acceptance and existing hosted prerequisites before any activation.
