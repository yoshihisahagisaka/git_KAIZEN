#!/bin/sh
set -eu

RUN_ID="${D3D_RUN_ID:-d3d-$(date -u +%Y%m%d%H%M%S)-$$}"
NETWORK="${RUN_ID}-net"
POSTGRES="${RUN_ID}-postgres"
IMAGE="${MIGRATION_RUNNER_IMAGE:-factact-d3d-migration-runner:local}"
POSTGRES_IMAGE="${POSTGRES_IMAGE:?POSTGRES_IMAGE must be an immutable PostgreSQL 17 digest}"
PASSWORD="${D3D_DATABASE_PASSWORD:?D3D_DATABASE_PASSWORD is required}"
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"

cleanup() {
  docker rm -f "$POSTGRES" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

runner() {
  docker run --rm --network "container:$POSTGRES" \
    -e MIGRATION_MODE="${MIGRATION_MODE:-preflight}" \
    -e MIGRATION_ENVIRONMENT=isolated \
    -e MIGRATION_DATABASE_URL=postgresql://factact_migrator@127.0.0.1:5432/factact_staging \
    -e MIGRATION_DATABASE_PASSWORD="$PASSWORD" \
    -e MIGRATION_TARGET_PROJECT=pj-factact \
    -e MIGRATION_TARGET_INSTANCE=factact-staging-pg17 \
    -e INSTANCE_CONNECTION_NAME=pj-factact:asia-northeast1:factact-staging-pg17 \
    -e MIGRATION_APPLICATION_COMMIT=d2ef290a4a186423fba85d5b7e06e7ff2ecec273 \
    -e MIGRATION_APPLICATION_TREE=b65b236389959524e92b3b6b46aa27f10f7ac19e \
    -e MIGRATION_APPLY_APPROVED="${MIGRATION_APPLY_APPROVED:-false}" \
    -e MIGRATION_APPROVAL_ID="${MIGRATION_APPROVAL_ID:-}" \
    -e MIGRATION_SECURITY_GATE="${MIGRATION_SECURITY_GATE:-}" \
    "$IMAGE"
}

expect_failure() {
  expected="$1"
  shift
  log="$RUN_ID-$expected.log"
  if "$@" >"$log" 2>&1; then
    echo "expected failure was accepted: $expected" >&2
    return 1
  fi
  if ! grep -F "$expected" "$log" >/dev/null; then
    echo "unexpected failure for $expected" >&2
    sed -n '1,120p' "$log" >&2
    return 1
  fi
  rm -f "$log"
}

docker network create "$NETWORK" >/dev/null
docker run -d --name "$POSTGRES" --network "$NETWORK" \
  -e POSTGRES_PASSWORD="$PASSWORD" -e POSTGRES_DB=postgres \
  "$POSTGRES_IMAGE" >/dev/null

for _ in $(seq 1 60); do
  if docker exec -e PGPASSWORD="$PASSWORD" "$POSTGRES" \
    pg_isready -U postgres -d postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec -i -e PGPASSWORD="$PASSWORD" "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -v password="$PASSWORD" -U postgres -d postgres <<'SQL' >/dev/null
create role factact_migrator login createrole noinherit nobypassrls nocreatedb noreplication password :'password';
create database factact_staging owner factact_migrator;
SQL

docker build --pull=false -f "$ROOT/scripts/cloud-sql-migration-runner.Dockerfile" -t "$IMAGE" "$ROOT"

# Default mode is read-only and accepts an exact empty target.
runner >"$RUN_ID-preflight-empty.json"
cat "$RUN_ID-preflight-empty.json"

# Unexpected objects fail closed; the harness removes only its own injected object.
docker exec -e PGPASSWORD="$PASSWORD" "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -d factact_staging -c 'create schema d3d_unexpected' >/dev/null
expect_failure MIGRATION_GATE_UNEXPECTED_EXISTING_OBJECTS runner
docker exec -e PGPASSWORD="$PASSWORD" "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -d factact_staging -c 'drop schema d3d_unexpected' >/dev/null

# Apply is impossible without both explicit approval and the isolated security gate.
MIGRATION_MODE=apply expect_failure MIGRATION_GATE_APPLY_NOT_APPROVED runner

MIGRATION_MODE=apply MIGRATION_APPLY_APPROVED=true \
MIGRATION_APPROVAL_ID="isolated-$RUN_ID" MIGRATION_SECURITY_GATE=ISOLATED_TEST_APPROVED \
  runner >"$RUN_ID-apply.json"
cat "$RUN_ID-apply.json"

# Exact re-execution is a no-op and the final read-back still has to pass.
MIGRATION_MODE=apply MIGRATION_APPLY_APPROVED=true \
MIGRATION_APPROVAL_ID="isolated-$RUN_ID-noop" MIGRATION_SECURITY_GATE=ISOLATED_TEST_APPROVED \
  runner >"$RUN_ID-noop.json"
cat "$RUN_ID-noop.json"

# A concurrent holder of the same gate prevents execution.
docker exec -d -e PGPASSWORD="$PASSWORD" "$POSTGRES" sh -c \
  "psql -X -U factact_migrator -d factact_staging -c \"select pg_advisory_lock(hashtext('factact-hosted-migration-v1')); select pg_sleep(12)\"" >/dev/null
sleep 2
expect_failure MIGRATION_GATE_CONCURRENT_EXECUTION runner

# Principal drift is detected before any migration action.
docker exec -e PGPASSWORD="$PASSWORD" "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -c 'alter role factact_migrator nocreaterole' >/dev/null
expect_failure MIGRATION_GATE_PRINCIPAL_MISMATCH runner
docker exec -e PGPASSWORD="$PASSWORD" "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -c 'alter role factact_migrator createrole' >/dev/null

# A wrong target is rejected before a database connection is attempted.
if docker run --rm --network "container:$POSTGRES" \
  -e MIGRATION_DATABASE_URL=postgresql://factact_migrator@127.0.0.1:5432/wrong_database \
  -e MIGRATION_DATABASE_PASSWORD="$PASSWORD" \
  -e MIGRATION_TARGET_PROJECT=pj-factact -e MIGRATION_TARGET_INSTANCE=factact-staging-pg17 \
  -e INSTANCE_CONNECTION_NAME=pj-factact:asia-northeast1:factact-staging-pg17 \
  -e MIGRATION_APPLICATION_COMMIT=d2ef290a4a186423fba85d5b7e06e7ff2ecec273 \
  -e MIGRATION_APPLICATION_TREE=b65b236389959524e92b3b6b46aa27f10f7ac19e \
  "$IMAGE" >"$RUN_ID-target.log" 2>&1; then
  echo 'wrong target was accepted' >&2; exit 1
fi
grep -F MIGRATION_GATE_TARGET_MISMATCH "$RUN_ID-target.log" >/dev/null
rm -f "$RUN_ID-target.log"

echo "D3D_ACCEPTANCE_PASS run_id=$RUN_ID"
