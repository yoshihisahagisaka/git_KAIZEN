\set ON_ERROR_STOP on
\if :{?d3a_inject_failure}
\else
\set d3a_inject_failure false
\endif
\if :{?d3a_inject_after_self_grant}
\else
\set d3a_inject_after_self_grant false
\endif

-- D3-A Cloud SQL PostgreSQL 17 role probe.
-- Run only against the separately approved, empty probe database. This script
-- never executes a FACTACT business migration and always rolls back its DDL.

begin;

do $preflight$
declare
  v_version integer := current_setting('server_version_num')::integer;
begin
  if v_version < 170000 or v_version >= 180000 then
    raise exception 'D3A_REQUIRES_POSTGRESQL_17: %', v_version using errcode='55000';
  end if;
  if current_user <> session_user then
    raise exception 'D3A_SESSION_USER_MISMATCH' using errcode='55000';
  end if;
  if current_database() <> 'factact_role_probe' then
    raise exception 'D3A_DATABASE_MISMATCH' using errcode='55000';
  end if;
  if not exists (
    select 1 from pg_roles where rolname=current_user
      and rolcanlogin and not rolsuper and rolcreaterole
      and not rolcreatedb and not rolreplication
      and not rolbypassrls and not rolinherit
  ) then
    raise exception 'D3A_MIGRATOR_ATTRIBUTES_UNSAFE' using errcode='55000';
  end if;
  if to_regrole('factact_d3a_probe_executor_20261205') is not null
    or to_regrole('factact_d3a_probe_runtime_20261205') is not null
    or to_regrole('factact_d3a_probe_oidc_20261205') is not null
    or to_regnamespace('factact_d3a_probe_20261205') is not null then
    raise exception 'D3A_PROBE_NAME_COLLISION' using errcode='55000';
  end if;
end $preflight$;

create role factact_d3a_probe_executor_20261205 nologin nosuperuser
  nocreatedb nocreaterole noinherit noreplication nobypassrls;
create role factact_d3a_probe_runtime_20261205 nologin nosuperuser
  nocreatedb nocreaterole noinherit noreplication nobypassrls;
create role factact_d3a_probe_oidc_20261205 nologin nosuperuser
  nocreatedb nocreaterole noinherit noreplication nobypassrls;

create schema factact_d3a_probe_20261205 authorization current_user;

do $automatic_membership$
declare
  v_executor oid := to_regrole('factact_d3a_probe_executor_20261205');
begin
  if (select count(*) from pg_auth_members where roleid=v_executor) <> 1
    or not exists (
      select 1
      from pg_auth_members m
      join pg_roles grantor_role on grantor_role.oid=m.grantor
      where m.roleid=v_executor
        and m.member=current_user::regrole
        and m.admin_option and not m.set_option and not m.inherit_option
        and grantor_role.rolsuper
    ) then
    raise exception 'D3A_AUTOMATIC_ADMIN_ONLY_MEMBERSHIP_MISMATCH: %',
      (select json_agg(json_build_object(
        'member',member::regrole::text,
        'grantor',grantor::regrole::text,
        'admin',admin_option,'set',set_option,'inherit',inherit_option))
       from pg_auth_members where roleid=v_executor)
      using errcode='55000';
  end if;
end $automatic_membership$;

-- Reproduce G3: add a separate temporary self-grant with SET, enter the
-- Executor, create an owned SECURITY DEFINER RPC, then remove only that grant.
grant factact_d3a_probe_executor_20261205 to current_user
  with set true, inherit false;
grant usage,create on schema factact_d3a_probe_20261205
  to factact_d3a_probe_executor_20261205;
grant usage on schema factact_d3a_probe_20261205
  to factact_d3a_probe_runtime_20261205,
     factact_d3a_probe_oidc_20261205;

\if :d3a_inject_after_self_grant
do $$ begin
  raise exception 'D3A_INTENTIONAL_POST_SELF_GRANT_ROLLBACK'
    using errcode='P0001';
end $$;
\endif

set local role factact_d3a_probe_executor_20261205;
create function factact_d3a_probe_20261205.runtime_rpc()
returns text
language sql
security definer
set search_path=pg_catalog
as $$ select 'D3A_OK'::text $$;
create function factact_d3a_probe_20261205.private_helper()
returns text
language sql
security definer
set search_path=pg_catalog
as $$ select 'D3A_PRIVATE'::text $$;
revoke all on function factact_d3a_probe_20261205.runtime_rpc() from public;
revoke all on function factact_d3a_probe_20261205.private_helper() from public;
grant execute on function factact_d3a_probe_20261205.runtime_rpc()
  to factact_d3a_probe_runtime_20261205;
reset role;

grant factact_d3a_probe_runtime_20261205 to current_user
  with set true, inherit false;
set local role factact_d3a_probe_runtime_20261205;
do $$
begin
  if factact_d3a_probe_20261205.runtime_rpc() <> 'D3A_OK' then
    raise exception 'D3A_RUNTIME_RPC_RESULT_MISMATCH' using errcode='55000';
  end if;
end $$;
reset role;
revoke factact_d3a_probe_runtime_20261205 from current_user granted by current_user;

revoke create on schema factact_d3a_probe_20261205
  from factact_d3a_probe_executor_20261205;
revoke factact_d3a_probe_executor_20261205 from current_user granted by current_user;

-- Failure-mode rehearsal: invoke with `-v d3a_inject_failure=true`. psql must
-- exit nonzero here; closing the connection rolls back every object above. A
-- fresh connection must then execute the zero-residue query documented below.
\if :d3a_inject_failure
do $$ begin
  raise exception 'D3A_INTENTIONAL_ROLLBACK_REHEARSAL' using errcode='P0001';
end $$;
\endif

do $final_catalog$
declare
  v_executor oid := to_regrole('factact_d3a_probe_executor_20261205');
  v_runtime oid := to_regrole('factact_d3a_probe_runtime_20261205');
  v_oidc oid := to_regrole('factact_d3a_probe_oidc_20261205');
begin
  if (select count(*) from pg_auth_members where roleid=v_executor) <> 1
    or not exists (
      select 1 from pg_auth_members m
      join pg_roles g on g.oid=m.grantor
      where m.roleid=v_executor and m.member=current_user::regrole
        and m.admin_option and not m.set_option and not m.inherit_option
        and g.rolsuper
    ) then
    raise exception 'D3A_FINAL_MEMBERSHIP_MISMATCH' using errcode='55000';
  end if;
  if exists (select 1 from pg_auth_members
      where roleid=v_executor and member in (v_runtime,v_oidc))
    or pg_has_role(v_runtime,'factact_d3a_probe_executor_20261205','SET')
    or pg_has_role(v_oidc,'factact_d3a_probe_executor_20261205','SET') then
    raise exception 'D3A_EXECUTOR_ROLE_SWITCH_EXPOSED' using errcode='55000';
  end if;
  if (select proowner from pg_proc
      where oid='factact_d3a_probe_20261205.runtime_rpc()'::regprocedure) <> v_executor then
    raise exception 'D3A_FUNCTION_OWNER_MISMATCH' using errcode='55000';
  end if;
  if has_function_privilege('public',
      'factact_d3a_probe_20261205.runtime_rpc()','EXECUTE')
    or not has_function_privilege('factact_d3a_probe_runtime_20261205',
      'factact_d3a_probe_20261205.runtime_rpc()','EXECUTE')
    or has_function_privilege('factact_d3a_probe_oidc_20261205',
      'factact_d3a_probe_20261205.runtime_rpc()','EXECUTE') then
    raise exception 'D3A_FUNCTION_ACL_MISMATCH: %',json_build_object(
      'public',has_function_privilege('public',
        'factact_d3a_probe_20261205.runtime_rpc()','EXECUTE'),
      'runtime',has_function_privilege('factact_d3a_probe_runtime_20261205',
        'factact_d3a_probe_20261205.runtime_rpc()','EXECUTE'),
      'oidc',has_function_privilege('factact_d3a_probe_oidc_20261205',
        'factact_d3a_probe_20261205.runtime_rpc()','EXECUTE'))
      using errcode='55000';
  end if;
  if not has_schema_privilege(v_runtime,
      'factact_d3a_probe_20261205','USAGE')
    or not has_schema_privilege(v_oidc,
      'factact_d3a_probe_20261205','USAGE')
    or has_function_privilege(v_runtime,
      'factact_d3a_probe_20261205.private_helper()','EXECUTE')
    or has_function_privilege(v_oidc,
      'factact_d3a_probe_20261205.runtime_rpc()','EXECUTE') then
    raise exception 'D3A_SCHEMA_OR_PRIVATE_HELPER_ACL_MISMATCH'
      using errcode='55000';
  end if;
  if has_schema_privilege('factact_d3a_probe_executor_20261205',
      'factact_d3a_probe_20261205','CREATE') then
    raise exception 'D3A_EXECUTOR_SCHEMA_CREATE_REMAINS' using errcode='55000';
  end if;
  if (select proconfig from pg_proc
      where oid='factact_d3a_probe_20261205.runtime_rpc()'::regprocedure)
      is distinct from array['search_path=pg_catalog'] then
    raise exception 'D3A_FUNCTION_SEARCH_PATH_MISMATCH' using errcode='55000';
  end if;
  if (select prosecdef from pg_proc
      where oid='factact_d3a_probe_20261205.runtime_rpc()'::regprocedure) is not true
    or (select prosecdef from pg_proc
      where oid='factact_d3a_probe_20261205.private_helper()'::regprocedure) is not true
    or (select proconfig from pg_proc
      where oid='factact_d3a_probe_20261205.private_helper()'::regprocedure)
      is distinct from array['search_path=pg_catalog'] then
    raise exception 'D3A_FUNCTION_SECURITY_ATTRIBUTES_MISMATCH'
      using errcode='55000';
  end if;
end $final_catalog$;

select current_setting('server_version') as server_version,
  current_user,session_user,
  grantor::regrole::text as executor_grantor,
  admin_option,set_option,inherit_option
from pg_auth_members
where roleid='factact_d3a_probe_executor_20261205'::regrole;

rollback;

-- Residue is a hard failure, not informational output.
do $zero_residue$
begin
  if to_regrole('factact_d3a_probe_executor_20261205') is not null
    or to_regrole('factact_d3a_probe_runtime_20261205') is not null
    or to_regrole('factact_d3a_probe_oidc_20261205') is not null
    or to_regnamespace('factact_d3a_probe_20261205') is not null
    or to_regprocedure('factact_d3a_probe_20261205.runtime_rpc()') is not null
    or to_regprocedure('factact_d3a_probe_20261205.private_helper()') is not null then
    raise exception 'D3A_ZERO_RESIDUE_CHECK_FAILED' using errcode='55000';
  end if;
end $zero_residue$;
