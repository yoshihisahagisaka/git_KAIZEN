#!/bin/sh
set -eu

: "${INSTANCE_CONNECTION_NAME:?missing INSTANCE_CONNECTION_NAME}"
: "${DB_ADMIN_PASSWORD:?missing DB_ADMIN_PASSWORD}"

host=127.0.0.1
port=5432
admin_user=postgres
probe_db=factact_role_probe
migrator=d3c_probe_migrator
runtime=d3c_fixture_runtime
oidc=d3c_fixture_oidc
unpriv=d3c_fixture_unprivileged
executor=d3c_fixture_executor
schema=d3c_fixture

random_password() { tr -dc 'A-Za-z0-9' </dev/urandom | head -c 40; }
migrator_password=$(random_password)
runtime_password=$(random_password)
oidc_password=$(random_password)
unpriv_password=$(random_password)

/cloud-sql-proxy --address "$host" --port "$port" --private-ip \
  "$INSTANCE_CONNECTION_NAME" >/tmp/proxy.log 2>&1 &
proxy_pid=$!
cleanup_proxy() { kill "$proxy_pid" 2>/dev/null || true; wait "$proxy_pid" 2>/dev/null || true; }
trap cleanup_proxy EXIT INT TERM

for _ in $(seq 1 60); do
  PGPASSWORD="$DB_ADMIN_PASSWORD" pg_isready -h "$host" -p "$port" -U "$admin_user" -d postgres >/dev/null 2>&1 && break
  sleep 1
done
PGPASSWORD="$DB_ADMIN_PASSWORD" pg_isready -h "$host" -p "$port" -U "$admin_user" -d postgres >/dev/null

admin_psql() { PGPASSWORD="$DB_ADMIN_PASSWORD" psql -X -v ON_ERROR_STOP=1 -h "$host" -p "$port" -U "$admin_user" -d "${1:-postgres}"; }
migrator_psql() { PGPASSWORD="$migrator_password" psql -X -v ON_ERROR_STOP=1 -h "$host" -p "$port" -U "$migrator" -d "$probe_db"; }

cleanup_armed=1
cleanup_probe() {
  [ "$cleanup_armed" -eq 1 ] || return 0
  admin_psql postgres >/dev/null 2>&1 <<SQL || true
select pg_terminate_backend(pid) from pg_stat_activity where datname='$probe_db' and pid<>pg_backend_pid();
drop database if exists $probe_db;
drop role if exists $runtime,$oidc,$unpriv,$executor,$migrator;
SQL
}
cleanup_all() { cleanup_probe; cleanup_proxy; }
trap cleanup_all EXIT INT TERM

# Recover only the fixed D3-C probe names left by an interrupted prior execution.
cleanup_probe
echo 'D3C_STAGE_INITIAL_ZERO_RESIDUE'

admin_psql postgres <<SQL
select current_database(),current_user,session_user,current_setting('server_version');
select 1/(case when current_setting('server_version_num')::int between 170000 and 179999 then 1 else 0 end);
create database $probe_db;
create role $migrator login password '$migrator_password' createrole nosuperuser nocreatedb noreplication nobypassrls noinherit;
grant create on database $probe_db to $migrator;
SQL
echo 'D3C_STAGE_PRINCIPAL_CREATED'

migrator_psql < /probe/cloud-sql-role-probe.sql
echo 'D3C_STAGE_ROLLBACK_PROBE_PASS'

run_expected_failure() {
  variable=$1
  marker=$2
  log=/tmp/$variable.log
  if migrator_psql <<SQL >"$log" 2>&1
\set VERBOSITY verbose
\set $variable true
\i /probe/cloud-sql-role-probe.sql
SQL
  then
    echo "expected failure did not occur: $variable" >&2
    exit 1
  fi
  grep 'P0001' "$log" >/dev/null
  grep "$marker" "$log" >/dev/null
  if grep -E 'password|DB_ADMIN_PASSWORD|PGPASSWORD' "$log" >/dev/null; then
    echo 'credential text detected in failure log' >&2
    exit 1
  fi
  migrator_psql <<'SQL'
do $$ begin
  if to_regrole('factact_d3a_probe_executor_20261205') is not null
    or to_regnamespace('factact_d3a_probe_20261205') is not null then
    raise exception 'D3C_FAILURE_ROLLBACK_RESIDUE' using errcode='55000';
  end if;
end $$;
SQL
}
run_expected_failure d3a_inject_after_self_grant D3A_INTENTIONAL_POST_SELF_GRANT_ROLLBACK
run_expected_failure d3a_inject_failure D3A_INTENTIONAL_ROLLBACK_REHEARSAL
echo 'D3C_STAGE_FAILURE_INJECTION_PASS'

migrator_psql <<SQL
create role $executor nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
create role $runtime login password '$runtime_password' nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
create role $oidc login password '$oidc_password' nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
create role $unpriv login password '$unpriv_password' nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
create schema $schema authorization current_user;
grant usage,create on schema $schema to $executor;
grant usage on schema $schema to $runtime,$oidc;
grant $executor to current_user with set true,inherit false;
set role $executor;
create function $schema.runtime_rpc() returns text language sql security definer set search_path=pg_catalog as \$\$select 'D3A_OK'::text\$\$;
create function $schema.private_helper() returns text language sql security definer set search_path=pg_catalog as \$\$select 'D3A_PRIVATE'::text\$\$;
revoke all on function $schema.runtime_rpc() from public;
revoke all on function $schema.private_helper() from public;
grant execute on function $schema.runtime_rpc() to $runtime;
reset role;
revoke create on schema $schema from $executor;
revoke $executor from current_user granted by current_user;
SQL
echo 'D3C_STAGE_LOGIN_FIXTURE_CREATED'

runtime_result=$(PGPASSWORD="$runtime_password" psql -X -v ON_ERROR_STOP=1 -At -h "$host" -p "$port" -U "$runtime" -d "$probe_db" <<SQL
select $schema.runtime_rpc()||'|'||current_user||'|'||session_user;
SQL
)
[ "$runtime_result" = "D3A_OK|$runtime|$runtime" ] || {
  echo "runtime RPC identity mismatch" >&2
  exit 1
}
echo 'D3C_STAGE_RUNTIME_RPC_PASS'

expect_login_denied() {
  user=$1 password=$2 sql=$3 marker=$4
  log=/tmp/deny-$user.log
  if PGPASSWORD="$password" psql -X -v ON_ERROR_STOP=1 -h "$host" -p "$port" -U "$user" -d "$probe_db" -c "$sql" >"$log" 2>&1; then
    echo "denial expected for $marker" >&2; exit 1
  fi
  grep 'permission denied' "$log" >/dev/null
}
expect_login_denied "$runtime" "$runtime_password" "select $schema.private_helper()" runtime-private-helper
expect_login_denied "$runtime" "$runtime_password" "set role $executor" runtime-set-executor
expect_login_denied "$oidc" "$oidc_password" "select $schema.runtime_rpc()" oidc-rpc
expect_login_denied "$unpriv" "$unpriv_password" "select $schema.runtime_rpc()" unprivileged-rpc
echo 'D3C_STAGE_NEGATIVE_LOGIN_PASS'

migrator_psql <<SQL
do \$\$ begin
  if not exists(select 1 from pg_proc where oid='$schema.runtime_rpc()'::regprocedure and prosecdef and proconfig=array['search_path=pg_catalog'])
    or not exists(select 1 from pg_auth_members m join pg_roles g on g.oid=m.grantor where m.roleid='$executor'::regrole and m.member='$migrator'::regrole and m.admin_option and not m.set_option and not m.inherit_option and g.rolsuper) then
    raise exception 'D3C_FIXTURE_CATALOG_MISMATCH' using errcode='55000';
  end if;
end \$\$;
drop schema $schema cascade;
drop role $runtime,$oidc,$unpriv,$executor;
SQL
echo 'D3C_STAGE_FIXTURE_CATALOG_PASS'

admin_psql postgres <<SQL
select pg_terminate_backend(pid) from pg_stat_activity where datname='$probe_db' and pid<>pg_backend_pid();
drop database $probe_db;
drop role $migrator;
do \$\$ begin
  if exists(select 1 from pg_database where datname='$probe_db')
    or to_regrole('$migrator') is not null or to_regrole('$executor') is not null
    or to_regrole('$runtime') is not null or to_regrole('$oidc') is not null
    or to_regrole('$unpriv') is not null then
    raise exception 'D3C_FINAL_ZERO_RESIDUE_FAILED' using errcode='55000';
  end if;
end \$\$;
SQL

cleanup_armed=0
echo 'D3C_STAGE_FINAL_ZERO_RESIDUE'

echo 'D3C_CLOUD_SQL_ROLE_PROBE_PASS'
