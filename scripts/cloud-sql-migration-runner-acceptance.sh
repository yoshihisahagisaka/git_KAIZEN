#!/bin/sh
set -eu

RUN_ID="${D3D_RUN_ID:-d3d-$(date -u +%Y%m%d%H%M%S)-$$}"
NETWORK="${RUN_ID}-net"
POSTGRES="${RUN_ID}-postgres"
IMAGE="${MIGRATION_RUNNER_IMAGE:-factact-d3d-migration-runner:local}"
POSTGRES_IMAGE="${POSTGRES_IMAGE:?POSTGRES_IMAGE must be an immutable PostgreSQL 17 digest}"
PASSWORD="${D3D_DATABASE_PASSWORD:?D3D_DATABASE_PASSWORD is required}"
WRONG_DATABASE_PASSWORD='synthetic-wrong-d3g6r2'
WRONG_FALLBACK_PASSWORD='synthetic-wrong-fallback-d3g6r2'
export MIGRATION_DATABASE_PASSWORD="$PASSWORD"
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/factact-d3e.XXXXXX")"
chmod 0755 "$TMP_DIR"

cleanup() {
  docker rm -f "$POSTGRES" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

runner() {
  docker run --rm --network "container:$POSTGRES" \
    -e MIGRATION_MODE="${MIGRATION_MODE:-preflight}" \
    -e MIGRATION_ENVIRONMENT=isolated \
    -e MIGRATION_DATABASE_URL=postgresql://factact_migrator@127.0.0.1:5432/factact_staging \
    -e MIGRATION_DATABASE_PASSWORD \
    -e MIGRATION_TARGET_PROJECT=pj-factact \
    -e MIGRATION_TARGET_INSTANCE=factact-staging-pg17 \
    -e INSTANCE_CONNECTION_NAME=pj-factact:asia-northeast1:factact-staging-pg17 \
    -e MIGRATION_APPLICATION_COMMIT=fd6bdfa356d12925c503cad79f062b13e56ffdf0 \
    -e MIGRATION_APPLICATION_TREE=cfd67d56aa05b875f6ac549a89b63ef8518acef8 \
    -e SUPABASE_BIN=/usr/local/bin/supabase \
    -e MIGRATION_APPLY_APPROVED="${MIGRATION_APPLY_APPROVED:-false}" \
    -e MIGRATION_APPROVAL_ID="${MIGRATION_APPROVAL_ID:-}" \
    -e MIGRATION_SECURITY_GATE="${MIGRATION_SECURITY_GATE:-}" \
    "$IMAGE"
}

runner_with_assets() {
  manifest="$1"
  migrations="$2"
  docker run --rm --network "container:$POSTGRES" \
    -v "$manifest:/tmp/manifest.json:ro" -v "$migrations:/tmp/workdir/supabase/migrations:ro" \
    -e MIGRATION_ENVIRONMENT=isolated -e MIGRATION_MANIFEST_PATH=/tmp/manifest.json \
    -e MIGRATIONS_PATH=/tmp/workdir/supabase/migrations \
    -e MIGRATION_DATABASE_URL=postgresql://factact_migrator@127.0.0.1:5432/factact_staging \
    -e MIGRATION_DATABASE_PASSWORD -e MIGRATION_TARGET_PROJECT=pj-factact \
    -e MIGRATION_TARGET_INSTANCE=factact-staging-pg17 \
    -e INSTANCE_CONNECTION_NAME=pj-factact:asia-northeast1:factact-staging-pg17 \
    -e MIGRATION_APPLICATION_COMMIT=fd6bdfa356d12925c503cad79f062b13e56ffdf0 \
    -e MIGRATION_APPLICATION_TREE=cfd67d56aa05b875f6ac549a89b63ef8518acef8 \
    -e SUPABASE_BIN=/usr/local/bin/supabase "$IMAGE"
}

runner_with_cli() {
  cli="$1"
  timeout="$2"
  docker run --rm --network "container:$POSTGRES" -v "$cli:/tmp/supabase:ro" \
    -e SUPABASE_BIN=/tmp/supabase -e MIGRATION_CLI_TIMEOUT_MS="$timeout" \
    -e MIGRATION_MODE=apply -e MIGRATION_ENVIRONMENT=isolated \
    -e MIGRATION_DATABASE_URL=postgresql://factact_migrator@127.0.0.1:5432/factact_staging \
    -e MIGRATION_DATABASE_PASSWORD -e MIGRATION_TARGET_PROJECT=pj-factact \
    -e MIGRATION_TARGET_INSTANCE=factact-staging-pg17 \
    -e INSTANCE_CONNECTION_NAME=pj-factact:asia-northeast1:factact-staging-pg17 \
    -e MIGRATION_APPLICATION_COMMIT=fd6bdfa356d12925c503cad79f062b13e56ffdf0 \
    -e MIGRATION_APPLICATION_TREE=cfd67d56aa05b875f6ac549a89b63ef8518acef8 \
    -e MIGRATION_APPLY_APPROVED=true -e MIGRATION_APPROVAL_ID="isolated-$RUN_ID-cli" \
    -e MIGRATION_SECURITY_GATE=ISOLATED_TEST_APPROVED "$IMAGE"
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
POSTGRES_PASSWORD="$PASSWORD" docker run -d --name "$POSTGRES" --network "$NETWORK" \
  -e POSTGRES_PASSWORD -e POSTGRES_DB=postgres \
  -e POSTGRES_INITDB_ARGS="--auth-host=scram-sha-256" \
  "$POSTGRES_IMAGE" -c password_encryption=scram-sha-256 >/dev/null

for _ in $(seq 1 60); do
  if docker exec "$POSTGRES" sh -c 'test "$(cat /proc/1/comm)" = postgres' >/dev/null 2>&1 && \
    PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
      pg_isready -U postgres -d postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$POSTGRES" sh -c 'test "$(cat /proc/1/comm)" = postgres'
PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
  pg_isready -U postgres -d postgres >/dev/null
MIGRATOR_PASSWORD="$PASSWORD" PGPASSWORD="$PASSWORD" docker exec -i \
  -e PGPASSWORD -e MIGRATOR_PASSWORD "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL' >/dev/null
\getenv password MIGRATOR_PASSWORD
create role factact_migrator login createrole noinherit nobypassrls nocreatedb noreplication password :'password';
create database factact_staging owner factact_migrator;
SQL

# The runner and CLI share the PostgreSQL container network namespace and use
# 127.0.0.1 TCP. Prove that the first matching host rule and stored verifier are
# SCRAM without exposing the verifier itself.
scram_hba="$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
  psql -X -At -F '|' -v ON_ERROR_STOP=1 -U postgres -d postgres \
  -c "select line_number,type,address,auth_method,error is null from pg_hba_file_rules where type like 'host%' order by line_number")"
printf '%s\n' "$scram_hba" | awk -F '|' '
  $2 ~ /^host/ && ($3=="127.0.0.1" || $3=="0.0.0.0/0" || $3=="all") {if($4!="scram-sha-256"||$5!="t")exit 1; found=1; exit}
  END {if(!found)exit 1}'
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
  psql -X -At -v ON_ERROR_STOP=1 -U postgres -d postgres \
  -c "select rolpassword like 'SCRAM-SHA-256$%' from pg_authid where rolname='factact_migrator'")" = 't'
echo 'SCRAM_SERVER_CONTRACT_PASS'

docker build --pull=false -f "$ROOT/scripts/cloud-sql-migration-runner.Dockerfile" -t "$IMAGE" "$ROOT"

# Validate the completed image's Hosted contract without credentials, network,
# Cloud SQL or GCP access before exercising the isolated database acceptance.
if docker image inspect "$IMAGE" --format '{{range .Config.Env}}{{println .}}{{end}}' |
  grep '^SUPABASE_BIN=' >/dev/null; then
  echo 'completed image contains SUPABASE_BIN override' >&2
  exit 1
fi
test "$(docker image inspect "$IMAGE" --format '{{.Config.User}}')" = '65532:65532'
docker run --rm --network none --entrypoint node "$IMAGE" --version | grep '^v24\.' >/dev/null
test "$(docker run --rm --network none --entrypoint /usr/local/bin/supabase "$IMAGE" --version | head -n1)" = '3.5.0'

# Reproduce the fixed pg 8.23.0 connectionString/password conflict, then prove
# the discrete connection fields authenticate over the same SCRAM TCP route.
TEST_DATABASE_PASSWORD="$PASSWORD" TEST_WRONG_DATABASE_PASSWORD="$WRONG_DATABASE_PASSWORD" \
TEST_WRONG_FALLBACK_PASSWORD="$WRONG_FALLBACK_PASSWORD" \
docker run --rm --network "container:$POSTGRES" --entrypoint node \
  -e TEST_DATABASE_PASSWORD -e TEST_WRONG_DATABASE_PASSWORD -e TEST_WRONG_FALLBACK_PASSWORD \
  "$IMAGE" --input-type=module -e '
    import {Pool} from "pg";
    const url="postgresql://factact_migrator@127.0.0.1:5432/factact_staging";
    delete process.env.PGPASSWORD;
    const oldPool=new Pool({connectionString:url,password:process.env.TEST_DATABASE_PASSWORD,max:1});
    let oldFailed=false;
    try{await oldPool.query("select 1");}catch(error){oldFailed=String(error?.message).includes("password must be a string");}
    finally{await oldPool.end().catch(()=>{});}
    if(!oldFailed)throw Error("SCRAM_OLD_POOL_REPRODUCTION_FAILED");
    const pool=new Pool({host:"127.0.0.1",port:5432,user:"factact_migrator",database:"factact_staging",
      password:process.env.TEST_DATABASE_PASSWORD,ssl:false,max:1,application_name:"factact_scram_acceptance"});
    const result=await pool.query("select current_user actor,current_database() database");
    await pool.end();
    if(result.rows[0]?.actor!=="factact_migrator"||result.rows[0]?.database!=="factact_staging")
      throw Error("SCRAM_DISCRETE_POOL_IDENTITY_MISMATCH");
    const wrong=new Pool({host:"127.0.0.1",port:5432,user:"factact_migrator",database:"factact_staging",
      password:process.env.TEST_WRONG_DATABASE_PASSWORD,ssl:false,max:1});
    let sqlstate="";
    try{await wrong.query("select 1");}catch(error){sqlstate=error?.code??"";}finally{await wrong.end().catch(()=>{});}
    if(sqlstate!=="28P01")throw Error("SCRAM_WRONG_PASSWORD_NOT_REJECTED");
    process.env.PGPASSWORD=process.env.TEST_WRONG_FALLBACK_PASSWORD;
    const explicitCorrect=new Pool({host:"127.0.0.1",port:5432,user:"factact_migrator",database:"factact_staging",
      password:process.env.TEST_DATABASE_PASSWORD,ssl:false,max:1});
    await explicitCorrect.query("select 1");
    await explicitCorrect.end();
    process.env.PGPASSWORD=process.env.TEST_DATABASE_PASSWORD;
    const explicitWrong=new Pool({host:"127.0.0.1",port:5432,user:"factact_migrator",database:"factact_staging",
      password:process.env.TEST_WRONG_DATABASE_PASSWORD,ssl:false,max:1});
    sqlstate="";
    try{await explicitWrong.query("select 1");}catch(error){sqlstate=error?.code??"";}
    finally{await explicitWrong.end().catch(()=>{});}
    if(sqlstate!=="28P01")throw Error("SCRAM_PGPASSWORD_OVERRULED_EXPLICIT_PASSWORD");
    delete process.env.PGPASSWORD;
    console.log("SCRAM_NODE_POOL_PASS");' | grep SCRAM_NODE_POOL_PASS >/dev/null

# Supabase CLI 3.5.0 receives a password-free URL plus PGPASSWORD only. A
# dry-run proves SCRAM authentication before the normal approved apply below.
cli_scram_dry_run() {
  cli_password="$1"
  PGPASSWORD="$cli_password" docker run --rm --network "container:$POSTGRES" --entrypoint /usr/local/bin/supabase \
    -e HOME=/tmp/supabase-home -e NO_COLOR=1 -e PGSSLMODE=disable -e PGPASSWORD \
    "$IMAGE" db push --remote=postgresql://factact_migrator@127.0.0.1:5432/factact_staging \
    --include-all --skip-vault --yes --dry-run --workdir /app
}
cli_scram_dry_run "$PASSWORD" >"$RUN_ID-cli-scram-dry-run.log" 2>&1
if cli_scram_dry_run "$WRONG_DATABASE_PASSWORD" >"$RUN_ID-cli-scram-wrong.log" 2>&1; then
  echo 'Supabase CLI accepted an incorrect SCRAM password' >&2
  exit 1
fi
grep -E 'password authentication failed|28P01|failed to connect' "$RUN_ID-cli-scram-wrong.log" >/dev/null
rm -f "$RUN_ID-cli-scram-wrong.log"
echo 'SCRAM_SUPABASE_CLI_PASS'

docker run --rm --network none --entrypoint node \
  -e MIGRATION_ENVIRONMENT=hosted -e MIGRATION_MODE=preflight \
  -e MIGRATION_DATABASE_URL=postgresql://factact_migrator@127.0.0.1:5432/factact_staging \
  -e MIGRATION_DATABASE_PASSWORD -e MIGRATION_TARGET_PROJECT=pj-factact \
  -e MIGRATION_TARGET_INSTANCE=factact-staging-pg17 \
  -e INSTANCE_CONNECTION_NAME=pj-factact:asia-northeast1:factact-staging-pg17 \
    -e MIGRATION_APPLICATION_COMMIT=fd6bdfa356d12925c503cad79f062b13e56ffdf0 \
    -e MIGRATION_APPLICATION_TREE=cfd67d56aa05b875f6ac549a89b63ef8518acef8 \
  "$IMAGE" --input-type=module -e '
    import("/app/runner.mjs").then(async m=>{
      const c=m.loadRunnerConfig();
      await m.verifyExecutionPaths(c);
      const manifest=await m.verifyMigrationManifest(c.manifestPath,c.migrationsPath);
      const acl=await m.readAclLedger(c.aclLedgerPath);
      if(c.mode!=="preflight"||c.supabaseBin!=="/usr/local/bin/supabase"||c.cliTimeoutMs!==900000||
        manifest.manifest.migrations.length!==82||acl.installed82.executorFunctions.length!==68||
        acl.installed82.runtimeRpcSignatures.length!==37||acl.identityExecutor.functions.length!==10||
        acl.grantExecutor.functions.length!==4||acl.portalExecutor.functions.length!==14||acl.setupExecutor.functions.length!==8)
        throw Error("HOSTED_IMAGE_CONTRACT_MISMATCH");
      console.log("HOSTED_IMAGE_CONTRACT_PASS");
    }).catch(e=>{console.error(e.message);process.exit(1)});' | grep HOSTED_IMAGE_CONTRACT_PASS >/dev/null

hosted_override() {
  docker run --rm --network none \
    -e MIGRATION_ENVIRONMENT=hosted -e MIGRATION_MODE=preflight \
    -e MIGRATION_DATABASE_URL=postgresql://factact_migrator@127.0.0.1:5432/factact_staging \
    -e MIGRATION_DATABASE_PASSWORD -e MIGRATION_TARGET_PROJECT=pj-factact \
    -e MIGRATION_TARGET_INSTANCE=factact-staging-pg17 \
    -e INSTANCE_CONNECTION_NAME=pj-factact:asia-northeast1:factact-staging-pg17 \
    -e MIGRATION_APPLICATION_COMMIT=fd6bdfa356d12925c503cad79f062b13e56ffdf0 \
    -e MIGRATION_APPLICATION_TREE=cfd67d56aa05b875f6ac549a89b63ef8518acef8 \
    -e SUPABASE_BIN=/usr/local/bin/supabase "$IMAGE"
}
expect_failure MIGRATION_GATE_HOSTED_PATH_OVERRIDE hosted_override

hosted_unapproved_apply() {
  docker run --rm --network none \
    -e MIGRATION_ENVIRONMENT=hosted -e MIGRATION_MODE=apply -e MIGRATION_APPLY_APPROVED=false \
    -e MIGRATION_DATABASE_URL=postgresql://factact_migrator@127.0.0.1:5432/factact_staging \
    -e MIGRATION_DATABASE_PASSWORD -e MIGRATION_TARGET_PROJECT=pj-factact \
    -e MIGRATION_TARGET_INSTANCE=factact-staging-pg17 \
    -e INSTANCE_CONNECTION_NAME=pj-factact:asia-northeast1:factact-staging-pg17 \
    -e MIGRATION_APPLICATION_COMMIT=fd6bdfa356d12925c503cad79f062b13e56ffdf0 \
    -e MIGRATION_APPLICATION_TREE=cfd67d56aa05b875f6ac549a89b63ef8518acef8 "$IMAGE"
}
expect_failure MIGRATION_GATE_APPLY_NOT_APPROVED hosted_unapproved_apply
echo 'HOSTED_IMAGE_GATE_PASS'

# A changed manifest is rejected even when the changed SQL hash is also updated.
cp "$ROOT/scripts/cloud-sql-migration-manifest.json" "$TMP_DIR/manifest.json"
printf ' ' >>"$TMP_DIR/manifest.json"
chmod 0444 "$TMP_DIR/manifest.json"
expect_failure MIGRATION_GATE_MANIFEST_SELF_HASH_MISMATCH runner_with_assets \
  "$TMP_DIR/manifest.json" "$ROOT/supabase/migrations"
cp -R "$ROOT/supabase/migrations" "$TMP_DIR/migrations"
cp "$ROOT/scripts/cloud-sql-migration-manifest.json" "$TMP_DIR/manifest-with-sql.json"
last_file="$(find "$TMP_DIR/migrations" -maxdepth 1 -name '*.sql' -printf '%f\n' | sort | tail -n1)"
old_hash="$(sed 's/\r$//' "$TMP_DIR/migrations/$last_file" | sed 's/$/\r/' | sha256sum | cut -d' ' -f1)"
printf '\n-- synthetic simultaneous change\n' >>"$TMP_DIR/migrations/$last_file"
new_hash="$(sed 's/\r$//' "$TMP_DIR/migrations/$last_file" | sed 's/$/\r/' | sha256sum | cut -d' ' -f1)"
sed -i "s/$old_hash/$new_hash/" "$TMP_DIR/manifest-with-sql.json"
chmod -R a+rX "$TMP_DIR/migrations"
chmod 0444 "$TMP_DIR/manifest-with-sql.json"
expect_failure MIGRATION_GATE_MANIFEST_SELF_HASH_MISMATCH runner_with_assets \
  "$TMP_DIR/manifest-with-sql.json" "$TMP_DIR/migrations"

# Default mode is read-only and accepts an exact empty target.
runner >"$RUN_ID-preflight-empty.json"
cat "$RUN_ID-preflight-empty.json"

# Unexpected objects fail closed; the harness removes only its own injected object.
PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -d factact_staging -c 'create schema d3d_unexpected' >/dev/null
expect_failure MIGRATION_GATE_UNEXPECTED_EXISTING_OBJECTS runner
PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -d factact_staging -c 'drop schema d3d_unexpected' >/dev/null
PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -d factact_staging -c 'create table public.d3e_unexpected(id integer)' >/dev/null
expect_failure MIGRATION_GATE_UNEXPECTED_EXISTING_OBJECTS runner
PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -d factact_staging -c 'drop table public.d3e_unexpected' >/dev/null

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

# Equal counts cannot hide a swapped runtime RPC permission.
PGPASSWORD="$PASSWORD" docker exec -i -e PGPASSWORD "$POSTGRES" psql -X -v ON_ERROR_STOP=1 \
  -U postgres -d factact_staging <<'SQL' >/dev/null
set role factact_contact_executor;
revoke execute on function factact.affiliated_person_confirm_session(text,uuid,text) from factact_runtime;
reset role;
set role factact_device_executor;
grant execute on function factact.device_confirm_change_pre_s3c1a_replay_authority(uuid,uuid,uuid,text) to factact_runtime;
reset role;
SQL
swapped="$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At -v ON_ERROR_STOP=1 \
  -U postgres -d factact_staging -c "select has_function_privilege('factact_runtime','factact.affiliated_person_confirm_session(text,uuid,text)','EXECUTE'),has_function_privilege('factact_runtime','factact.device_confirm_change_pre_s3c1a_replay_authority(uuid,uuid,uuid,text)','EXECUTE')")"
if [ "$swapped" != 'f|t' ]; then echo "runtime RPC swap fixture failed: $swapped" >&2; exit 1; fi
expect_failure MIGRATION_GATE_RUNTIME_ALLOWLIST_MISMATCH runner
PGPASSWORD="$PASSWORD" docker exec -i -e PGPASSWORD "$POSTGRES" psql -X -v ON_ERROR_STOP=1 \
  -U postgres -d factact_staging <<'SQL' >/dev/null
set role factact_device_executor;
revoke execute on function factact.device_confirm_change_pre_s3c1a_replay_authority(uuid,uuid,uuid,text) from factact_runtime;
reset role;
set role factact_contact_executor;
grant execute on function factact.affiliated_person_confirm_session(text,uuid,text) to factact_runtime;
reset role;
SQL

# CLI failure and timeout fail closed and never emit successful evidence.
cat >"$TMP_DIR/fail-cli" <<'SH'
#!/bin/sh
if [ "${1:-}" = "--version" ]; then echo 3.5.0; exit 0; fi
exit 23
SH
chmod 0555 "$TMP_DIR/fail-cli"
expect_failure MIGRATION_CLI_FAILED runner_with_cli "$TMP_DIR/fail-cli" 5000
cat >"$TMP_DIR/slow-cli" <<'SH'
#!/bin/sh
if [ "${1:-}" = "--version" ]; then echo 3.5.0; exit 0; fi
sleep 30
SH
chmod 0555 "$TMP_DIR/slow-cli"
expect_failure MIGRATION_CLI_TIMEOUT runner_with_cli "$TMP_DIR/slow-cli" 1000

# Timeout waits for a delayed SIGTERM handler before the advisory lock can be cleaned up.
cat >"$TMP_DIR/delayed-term-cli" <<'JS'
#!/usr/local/bin/node
if(process.argv[2]==='--version'){console.log('3.5.0');process.exit(0);}
process.on('SIGTERM',()=>setTimeout(()=>process.exit(24),1500));
setInterval(()=>{},1000);
JS
chmod 0555 "$TMP_DIR/delayed-term-cli"
delayed_started="$(date +%s)"
expect_failure MIGRATION_CLI_TIMEOUT runner_with_cli "$TMP_DIR/delayed-term-cli" 1000
delayed_elapsed="$(( $(date +%s) - delayed_started ))"
if [ "$delayed_elapsed" -lt 2 ] || [ "$delayed_elapsed" -gt 8 ]; then
  echo "runner did not wait for delayed CLI termination: ${delayed_elapsed}s" >&2
  exit 1
fi

# A child that ignores SIGTERM is forcibly stopped after the bounded grace period.
cat >"$TMP_DIR/ignore-term-cli" <<'JS'
#!/usr/local/bin/node
if(process.argv[2]==='--version'){console.log('3.5.0');process.exit(0);}
process.on('SIGTERM',()=>{});
setInterval(()=>{},1000);
JS
chmod 0555 "$TMP_DIR/ignore-term-cli"
ignored_started="$(date +%s)"
expect_failure MIGRATION_CLI_TIMEOUT runner_with_cli "$TMP_DIR/ignore-term-cli" 1000
ignored_elapsed="$(( $(date +%s) - ignored_started ))"
if [ "$ignored_elapsed" -lt 5 ] || [ "$ignored_elapsed" -gt 10 ]; then
  echo "runner SIGKILL grace period was outside the bounded range: ${ignored_elapsed}s" >&2
  exit 1
fi

# Losing the lock-owning database connection aborts the CLI child promptly.
lock_loss_log="$RUN_ID-lock-connection-loss.log"
lock_loss_started="$(date +%s)"
runner_with_cli "$TMP_DIR/slow-cli" 30000 >"$lock_loss_log" 2>&1 &
lock_loss_runner_pid=$!
lock_backend_pid=''
for _ in $(seq 1 30); do
  lock_backend_pid="$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
    psql -X -At -v ON_ERROR_STOP=1 -U postgres -d factact_staging \
    -c "select pid from pg_stat_activity where application_name='factact_hosted_migration_runner' and usename='factact_migrator' order by backend_start desc limit 1")"
  if [ -n "$lock_backend_pid" ]; then break; fi
  sleep 1
done
if [ -z "$lock_backend_pid" ]; then
  echo 'lock-owning migration connection was not observed' >&2
  kill "$lock_loss_runner_pid" 2>/dev/null || true
  wait "$lock_loss_runner_pid" 2>/dev/null || true
  exit 1
fi
PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
  psql -X -At -v ON_ERROR_STOP=1 -U postgres -d factact_staging \
  -c "select pg_terminate_backend($lock_backend_pid)" | grep -Fx t >/dev/null
if wait "$lock_loss_runner_pid"; then
  echo 'runner succeeded after its lock-owning connection was terminated' >&2
  exit 1
fi
lock_loss_elapsed="$(( $(date +%s) - lock_loss_started ))"
if [ "$lock_loss_elapsed" -gt 15 ]; then
  echo "runner did not abort promptly after lock connection loss: ${lock_loss_elapsed}s" >&2
  exit 1
fi
grep -E 'MIGRATION_DATABASE_CONNECTION_LOST|operation was aborted|The operation was aborted' \
  "$lock_loss_log" >/dev/null
rm -f "$lock_loss_log"

# A concurrent holder of the same gate prevents execution.
PGPASSWORD="$PASSWORD" docker exec -d -e PGPASSWORD "$POSTGRES" sh -c \
  "psql -X -U factact_migrator -d factact_staging -c \"select pg_advisory_lock(hashtext('factact-hosted-migration-v1')); select pg_sleep(12)\"" >/dev/null
sleep 2
expect_failure MIGRATION_GATE_CONCURRENT_EXECUTION runner

# Principal drift is detected before any migration action.
PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -c 'alter role factact_migrator nocreaterole' >/dev/null
expect_failure MIGRATION_GATE_PRINCIPAL_MISMATCH runner
PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -c 'alter role factact_migrator createrole' >/dev/null

# A wrong target is rejected before a database connection is attempted.
if docker run --rm --network "container:$POSTGRES" \
  -e MIGRATION_DATABASE_URL=postgresql://factact_migrator@127.0.0.1:5432/wrong_database \
  -e MIGRATION_DATABASE_PASSWORD \
  -e MIGRATION_TARGET_PROJECT=pj-factact -e MIGRATION_TARGET_INSTANCE=factact-staging-pg17 \
  -e INSTANCE_CONNECTION_NAME=pj-factact:asia-northeast1:factact-staging-pg17 \
    -e MIGRATION_APPLICATION_COMMIT=fd6bdfa356d12925c503cad79f062b13e56ffdf0 \
    -e MIGRATION_APPLICATION_TREE=cfd67d56aa05b875f6ac549a89b63ef8518acef8 \
  "$IMAGE" >"$RUN_ID-target.log" 2>&1; then
  echo 'wrong target was accepted' >&2; exit 1
fi
grep -F MIGRATION_GATE_TARGET_MISMATCH "$RUN_ID-target.log" >/dev/null
rm -f "$RUN_ID-target.log"

# Synthetic credentials must not appear in any retained acceptance evidence.
# Pass only the environment variable name to Docker; the value never appears in
# process arguments. Missing evidence, an unreadable file, an empty credential,
# and a detected credential all fail closed.
D3D_CREDENTIAL_SCAN_PASSWORD="$PASSWORD" docker run --rm --network none \
  -e D3D_CREDENTIAL_SCAN_PASSWORD \
  -e D3D_CREDENTIAL_SCAN_PREFIX="$RUN_ID-" \
  -v "$PWD:/evidence:ro" --entrypoint node "$IMAGE" --input-type=module -e '
    import {readdir,readFile} from "node:fs/promises";
    const password=process.env.D3D_CREDENTIAL_SCAN_PASSWORD;
    const prefix=process.env.D3D_CREDENTIAL_SCAN_PREFIX;
    if(typeof password!=="string"||password.length===0)throw Error("CREDENTIAL_SCAN_PASSWORD_MISSING");
    if(typeof prefix!=="string"||prefix.length===0)throw Error("CREDENTIAL_SCAN_PREFIX_MISSING");
    const names=(await readdir("/evidence",{withFileTypes:true}))
      .filter(entry=>entry.isFile()&&entry.name.startsWith(prefix)).map(entry=>entry.name).sort();
    if(names.length===0)throw Error("CREDENTIAL_SCAN_EVIDENCE_MISSING");
    const needle=Buffer.from(password);
    for(const name of names){
      const content=await readFile(`/evidence/${name}`);
      if(content.includes(needle))throw Error("CREDENTIAL_SCAN_EXPOSURE_DETECTED");
    }
    console.log("CREDENTIAL_SCAN_PASS");' | grep -Fx CREDENTIAL_SCAN_PASS >/dev/null

# Recreate PostgreSQL so cluster-global roles cannot leak from the empty 0->82
# path into the hosted-like 77->82 forward-migration acceptance path.
docker rm -f "$POSTGRES" >/dev/null
POSTGRES_PASSWORD="$PASSWORD" docker run -d --name "$POSTGRES" --network "$NETWORK" \
  -e POSTGRES_PASSWORD -e POSTGRES_DB=postgres \
  -e POSTGRES_INITDB_ARGS="--auth-host=scram-sha-256" \
  "$POSTGRES_IMAGE" -c password_encryption=scram-sha-256 >/dev/null
for _ in $(seq 1 60); do
  if docker exec "$POSTGRES" sh -c 'test "$(cat /proc/1/comm)" = postgres' >/dev/null 2>&1 && \
    PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
      pg_isready -U postgres -d postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$POSTGRES" sh -c 'test "$(cat /proc/1/comm)" = postgres'
PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" \
  pg_isready -U postgres -d postgres >/dev/null
MIGRATOR_PASSWORD="$PASSWORD" PGPASSWORD="$PASSWORD" docker exec -i \
  -e PGPASSWORD -e MIGRATOR_PASSWORD "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL' >/dev/null
\getenv password MIGRATOR_PASSWORD
create role factact_migrator login createrole noinherit nobypassrls nocreatedb noreplication password :'password';
create database factact_staging owner factact_migrator;
SQL

# Establish the exact accepted 77-migration state with the same fixed Supabase CLI.
cp -R "$ROOT/supabase" "$TMP_DIR/baseline-supabase"
rm "$TMP_DIR"/baseline-supabase/migrations/20261227*.sql "$TMP_DIR"/baseline-supabase/migrations/20261231000100_portal_qualification_management.sql
chmod -R a+rX "$TMP_DIR/baseline-supabase"
PGPASSWORD="$PASSWORD" docker run --rm --network "container:$POSTGRES" \
  --entrypoint /usr/local/bin/supabase -e HOME=/tmp/supabase-home -e NO_COLOR=1 \
  -e PGSSLMODE=disable -e PGPASSWORD \
  -v "$TMP_DIR/baseline-supabase:/tmp/baseline/supabase:ro" \
  "$IMAGE" db push --remote=postgresql://factact_migrator@127.0.0.1:5432/factact_staging \
  --include-all --skip-vault --yes --workdir /tmp/baseline >"$RUN_ID-baseline77-cli.log" 2>&1
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At \
  -U postgres -d factact_staging -c 'select count(*) from supabase_migrations.schema_migrations')" = '77'

# Reproduce the approved Hosted initial registration without weakening FORCE
# RLS. The temporary policies are transaction-scoped operational assets and
# are removed before commit, matching the production bootstrap implementation.
PGPASSWORD="$PASSWORD" docker exec -i -e PGPASSWORD "$POSTGRES" \
  psql -X -v ON_ERROR_STOP=1 -U factact_migrator -d factact_staging <<'SQL' >/dev/null
begin;
select set_config('factact.tenant_id','a1000000-0000-4000-8000-000000000001',true);
create policy hosted_initial_operator_bootstrap on factact.tenants to factact_migrator
  using(id=factact.current_tenant_id()) with check(id=factact.current_tenant_id());
create policy hosted_initial_operator_bootstrap on factact.operators to factact_migrator
  using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id());
create policy hosted_initial_operator_bootstrap on factact.operator_roles to factact_migrator
  using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id());
create policy hosted_initial_operator_bootstrap on factact.audit_events to factact_migrator
  using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id());
insert into factact.tenants(id,name,status)
  values('a1000000-0000-4000-8000-000000000001','Synthetic D3-J1-R4','ACTIVE');
insert into factact.operators
  (id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only)
  values('a1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000001',
    'r4@example.invalid','Synthetic D3-J1-R4','ACTIVE','SCOPED',false);
insert into factact.operator_roles(tenant_id,operator_id,role)
  values('a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','OPERATOR');
insert into factact_private.operator_identities
  (issuer,subject,tenant_id,operator_id,status,is_login_default)
  values('https://accounts.google.com','synthetic-r4-subject',
    'a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','ACTIVE',true);
insert into factact.audit_events
  (id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
  values('a1000000-0000-4000-8000-000000000003','a1000000-0000-4000-8000-000000000001',
    'OPERATOR','a1000000-0000-4000-8000-000000000002','HOSTED_INITIAL_OPERATOR_BOOTSTRAPPED',
    'a1000000-0000-4000-8000-000000000002',
    '{"approvalId":"PO-D3J-R4-ACCEPTANCE","source":"verified-google-oidc","roles":["OPERATOR"],"readAuthorityMode":"SCOPED"}');
drop policy hosted_initial_operator_bootstrap on factact.tenants;
drop policy hosted_initial_operator_bootstrap on factact.operators;
drop policy hosted_initial_operator_bootstrap on factact.operator_roles;
drop policy hosted_initial_operator_bootstrap on factact.audit_events;
commit;
SQL

# Migration 77 is already accepted in this baseline: identity resolution and
# verified-session minting must work before the recipient qualification forward migrations.
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At \
  -U postgres -d factact_staging -c "select count(*) from factact_private.operator_identities where subject='synthetic-r4-subject'")" = '1'
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At \
  -U factact_runtime -d factact_staging -c "select count(*) from factact_private.resolve_identity('https://accounts.google.com','synthetic-r4-subject')")" = '1'
PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At -v ON_ERROR_STOP=1 \
  -U factact_oidc_session_minter -d factact_staging \
  -c "select factact_private.create_verified_session(repeat('a',64),'a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','csrf','https://accounts.google.com','synthetic-r4-subject')" >/dev/null

# The fixed runner must recognize only the exact BASELINE_77 state.
runner >"$RUN_ID-preflight-baseline77.json"
grep -F '"beforeState":"BASELINE_77"' "$RUN_ID-preflight-baseline77.json" >/dev/null
grep -F '"afterState":"BASELINE_77"' "$RUN_ID-preflight-baseline77.json" >/dev/null

# Exercise migration 78 failure through the real Supabase CLI. Inject the
# failure inside its transaction, then prove both the migration ledger and all
# role/policy/function changes rolled back without repair or manual cleanup.
cp -R "$ROOT/supabase" "$TMP_DIR/failing-supabase"
sed -i 's/\r$//' \
  "$TMP_DIR/failing-supabase/migrations/20261227000100_contract_service_recipients.sql"
sed -i '/^commit;$/i select 1/0; -- synthetic migration 78 rollback acceptance' \
  "$TMP_DIR/failing-supabase/migrations/20261227000100_contract_service_recipients.sql"
chmod -R a+rX "$TMP_DIR/failing-supabase"
if PGPASSWORD="$PASSWORD" docker run --rm --network "container:$POSTGRES" \
  --entrypoint /usr/local/bin/supabase -e HOME=/tmp/supabase-home -e NO_COLOR=1 \
  -e PGSSLMODE=disable -e PGPASSWORD \
  -v "$TMP_DIR/failing-supabase:/tmp/failing/supabase:ro" \
  "$IMAGE" db push --remote=postgresql://factact_migrator@127.0.0.1:5432/factact_staging \
  --include-all --skip-vault --yes --workdir /tmp/failing >"$RUN_ID-migration78-failure.log" 2>&1; then
  echo 'synthetically failing migration 78 unexpectedly succeeded' >&2; exit 1
fi
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At \
  -U postgres -d factact_staging -c 'select count(*) from supabase_migrations.schema_migrations')" = '77'
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At \
  -U postgres -d factact_staging -c "select to_regclass('factact.contract_service_recipients') is null and to_regclass('factact_private.portal_recipient_qualifications') is null")" = 't'
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At \
  -U postgres -d factact_staging -c "select count(*) from pg_policies where tablename in ('contract_service_recipients','portal_recipient_qualifications')")" = '0'
runner >"$RUN_ID-preflight-after-rollback.json"
grep -F '"beforeState":"BASELINE_77"' "$RUN_ID-preflight-after-rollback.json" >/dev/null
grep -F '"afterState":"BASELINE_77"' "$RUN_ID-preflight-after-rollback.json" >/dev/null

# Apply migrations 78 through 82 with the approved runner, then prove existing rows
# and the already accepted Runtime/OIDC session chain remain unchanged.
MIGRATION_MODE=apply MIGRATION_APPLY_APPROVED=true \
MIGRATION_APPROVAL_ID="isolated-$RUN_ID-baseline77" MIGRATION_SECURITY_GATE=ISOLATED_TEST_APPROVED \
  runner >"$RUN_ID-apply82.json"
grep -F '"beforeState":"BASELINE_77"' "$RUN_ID-apply82.json" >/dev/null
grep -F '"afterState":"INSTALLED_82"' "$RUN_ID-apply82.json" >/dev/null
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At \
  -U postgres -d factact_staging -c "select count(*) from factact.tenants where id='a1000000-0000-4000-8000-000000000001' and status='ACTIVE'")" = '1'
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At \
  -U postgres -d factact_staging -c "select count(*) from factact.audit_events where id='a1000000-0000-4000-8000-000000000003' and event_type='HOSTED_INITIAL_OPERATOR_BOOTSTRAPPED'")" = '1'
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At \
  -U factact_runtime -d factact_staging -c "select count(*) from factact_private.resolve_identity('https://accounts.google.com','synthetic-r4-subject')")" = '1'
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At \
  -U factact_runtime -d factact_staging -c "select count(*) from factact_private.resolve_identity_contexts('https://accounts.google.com','synthetic-r4-subject')")" = '1'
PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At -v ON_ERROR_STOP=1 \
  -U factact_oidc_session_minter -d factact_staging \
  -c "select factact_private.create_verified_session(repeat('b',64),'a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','csrf','https://accounts.google.com','synthetic-r4-subject')" >/dev/null
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At \
  -U factact_runtime -d factact_staging -c "select count(*) from factact_private.read_session(repeat('b',64))")" = '1'
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At \
  -U factact_runtime -d factact_staging -c "select count(*) from factact_private.list_session_contexts(repeat('b',64))")" = '1'
PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At -v ON_ERROR_STOP=1 \
  -U factact_runtime -d factact_staging \
  -c "select factact_private.revoke_session(repeat('b',64))" >/dev/null
test "$(PGPASSWORD="$PASSWORD" docker exec -e PGPASSWORD "$POSTGRES" psql -X -At \
  -U factact_runtime -d factact_staging -c "select count(*) from factact_private.read_session(repeat('b',64))")" = '0'

MIGRATION_MODE=apply MIGRATION_APPLY_APPROVED=true \
MIGRATION_APPROVAL_ID="isolated-$RUN_ID-installed82-noop" MIGRATION_SECURITY_GATE=ISOLATED_TEST_APPROVED \
  runner >"$RUN_ID-installed82-noop.json"
grep -F '"beforeState":"INSTALLED_82"' "$RUN_ID-installed82-noop.json" >/dev/null
grep -F '"afterState":"INSTALLED_82"' "$RUN_ID-installed82-noop.json" >/dev/null
echo 'BASELINE_77_TO_INSTALLED_82_PASS'

echo "D3D_ACCEPTANCE_PASS run_id=$RUN_ID"
