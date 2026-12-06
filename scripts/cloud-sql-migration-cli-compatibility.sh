#!/bin/sh
set -eu

RUN_ID="${D3E_COMPAT_RUN_ID:-d3e-compat-$(date -u +%Y%m%d%H%M%S)-$$}"
POSTGRES_IMAGE="${POSTGRES_IMAGE:?POSTGRES_IMAGE must be an immutable PostgreSQL 17 digest}"
PASSWORD="${D3E_DATABASE_PASSWORD:?D3E_DATABASE_PASSWORD is required}"
V2_BIN="${SUPABASE_V2_BIN:?SUPABASE_V2_BIN is required}"
V3_BIN="${SUPABASE_V3_BIN:?SUPABASE_V3_BIN is required}"
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/factact-d3e-compat.XXXXXX")"
CONTAINERS=""

cleanup() {
  for container in $CONTAINERS; do docker rm -f "$container" >/dev/null 2>&1 || true; done
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

start_database() {
  container="$1"
  CONTAINERS="$CONTAINERS $container"
  docker run -d --name "$container" -p 127.0.0.1::5432 \
    -e POSTGRES_PASSWORD="$PASSWORD" -e POSTGRES_DB=postgres "$POSTGRES_IMAGE" >/dev/null
  for _ in $(seq 1 60); do
    if docker exec -e PGPASSWORD="$PASSWORD" "$container" pg_isready -U postgres -d postgres >/dev/null 2>&1; then break; fi
    sleep 1
  done
  docker exec -i -e PGPASSWORD="$PASSWORD" "$container" \
    psql -X -v ON_ERROR_STOP=1 -v password="$PASSWORD" -U postgres -d postgres <<'SQL' >/dev/null
create role factact_migrator login createrole noinherit nobypassrls nocreatedb noreplication password :'password';
create database factact_staging owner factact_migrator;
SQL
  LAST_PORT="$(docker port "$container" 5432/tcp | sed 's/.*://')"
}

history_count() {
  container="$1"
  docker exec -e PGPASSWORD="$PASSWORD" "$container" psql -X -At -v ON_ERROR_STOP=1 \
    -U factact_migrator -d factact_staging -c 'select count(*) from supabase_migrations.schema_migrations'
}

run_v2() {
  port="$1"; workdir="$2"
  PGPASSWORD="$PASSWORD" PGSSLMODE=disable "$V2_BIN" db push \
    --db-url "postgresql://factact_migrator@127.0.0.1:$port/factact_staging" \
    --include-all --skip-vault --yes --workdir "$workdir"
}

run_v3() {
  port="$1"; workdir="$2"
  PGPASSWORD="$PASSWORD" PGSSLMODE=disable "$V3_BIN" db push \
    --remote="postgresql://factact_migrator@127.0.0.1:$port/factact_staging" \
    --include-all --skip-vault --yes --workdir "$workdir"
}

test "$("$V2_BIN" --version | head -n1)" = '2.122.1'
test "$("$V3_BIN" --version | head -n1)" = '3.5.0'

# B: the new CLI must treat a complete v2 ledger as an exact no-op.
container_b="$RUN_ID-b"
start_database "$container_b"
port_b="$LAST_PORT"
run_v2 "$port_b" "$ROOT"
test "$(history_count "$container_b")" = '73'
run_v3 "$port_b" "$ROOT"
test "$(history_count "$container_b")" = '73'

# C: v3 may complete the isolated 72 -> 73 compatibility fixture only.
mkdir -p "$TMP_DIR/v72/supabase/migrations"
cp "$ROOT/supabase/config.toml" "$TMP_DIR/v72/supabase/config.toml"
find "$ROOT/supabase/migrations" -maxdepth 1 -name '*.sql' -print | sort | head -n72 |
  while IFS= read -r migration; do cp "$migration" "$TMP_DIR/v72/supabase/migrations/"; done
container_c="$RUN_ID-c"
start_database "$container_c"
port_c="$LAST_PORT"
run_v2 "$port_c" "$TMP_DIR/v72"
test "$(history_count "$container_c")" = '72'
run_v3 "$port_c" "$ROOT"
test "$(history_count "$container_c")" = '73'
last_version="$(docker exec -e PGPASSWORD="$PASSWORD" "$container_c" psql -X -At -v ON_ERROR_STOP=1 \
  -U factact_migrator -d factact_staging -c 'select max(version) from supabase_migrations.schema_migrations')"
test "$last_version" = '20261205000100'

echo "D3E_CLI_COMPATIBILITY_PASS run_id=$RUN_ID v2=2.122.1 v3=3.5.0 B=73-noop C=72-to-73"
