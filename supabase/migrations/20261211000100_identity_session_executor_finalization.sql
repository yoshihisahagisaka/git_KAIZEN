-- D3-J1-R3: bounded Identity/Session executor for FORCE-RLS-safe OIDC login.
-- The original SECURITY DEFINER functions are owned by the non-superuser
-- Migration principal in Hosted PostgreSQL. FORCE RLS therefore hides ACTIVE
-- Tenant/Operator rows because the only original policies target Runtime.

begin;

do $$
begin
  if to_regrole('factact_identity_executor') is not null then
    raise exception 'Identity executor already exists' using errcode='55000';
  end if;
end $$;

create role factact_identity_executor nologin nosuperuser nocreatedb
  nocreaterole noinherit noreplication nobypassrls;
do $maintenance_enable$
begin
  if (select rolsuper from pg_roles where rolname=current_user) then
    execute format('grant factact_identity_executor to %I with admin true, set true, inherit false',current_user);
  else
    execute format('grant factact_identity_executor to %I with set true, inherit false',current_user);
  end if;
end $maintenance_enable$;

grant usage on schema factact,factact_private to factact_identity_executor;
grant select(id,name,status) on factact.tenants to factact_identity_executor;
grant select(id,tenant_id,status,display_name) on factact.operators to factact_identity_executor;
grant select(issuer,subject,tenant_id,operator_id,status,is_login_default)
  on factact_private.operator_identities to factact_identity_executor;
grant select,insert,delete on factact_private.login_transactions to factact_identity_executor;
grant select,insert,delete on factact_private.sessions to factact_identity_executor;
grant update(token_hash) on factact_private.sessions to factact_identity_executor;

-- Identity is not Tenant-scoped until issuer/subject resolution succeeds.
-- Permit only ACTIVE rows; each SECURITY DEFINER function still requires the
-- exact server-verified identity and explicit Tenant/Operator joins.
create policy identity_executor_active on factact.tenants
  for select to factact_identity_executor using(status='ACTIVE');
create policy identity_executor_active on factact.operators
  for select to factact_identity_executor using(status='ACTIVE');

revoke all on function
  factact_private.begin_login(text,text,text,text),
  factact_private.consume_login(text),
  factact_private.resolve_identity(text,text),
  factact_private.resolve_identity_contexts(text,text),
  factact_private.create_session(text,uuid,uuid,text),
  factact_private.create_verified_session(text,uuid,uuid,text,text,text),
  factact_private.read_session(text),
  factact_private.list_session_contexts(text),
  factact_private.switch_session_context(text,text,uuid,text),
  factact_private.revoke_session(text)
  from public;

grant create on schema factact_private to factact_identity_executor;
alter function factact_private.begin_login(text,text,text,text) owner to factact_identity_executor;
alter function factact_private.consume_login(text) owner to factact_identity_executor;
alter function factact_private.resolve_identity(text,text) owner to factact_identity_executor;
alter function factact_private.resolve_identity_contexts(text,text) owner to factact_identity_executor;
alter function factact_private.create_session(text,uuid,uuid,text) owner to factact_identity_executor;
alter function factact_private.create_verified_session(text,uuid,uuid,text,text,text) owner to factact_identity_executor;
alter function factact_private.read_session(text) owner to factact_identity_executor;
alter function factact_private.list_session_contexts(text) owner to factact_identity_executor;
alter function factact_private.switch_session_context(text,text,uuid,text) owner to factact_identity_executor;
alter function factact_private.revoke_session(text) owner to factact_identity_executor;
revoke create on schema factact_private from factact_identity_executor;

set local role factact_identity_executor;
grant execute on function
  factact_private.begin_login(text,text,text,text),
  factact_private.consume_login(text),
  factact_private.resolve_identity(text,text),
  factact_private.resolve_identity_contexts(text,text),
  factact_private.create_session(text,uuid,uuid,text),
  factact_private.read_session(text),
  factact_private.list_session_contexts(text),
  factact_private.switch_session_context(text,text,uuid,text),
  factact_private.revoke_session(text)
  to factact_runtime;
revoke execute on function factact_private.create_verified_session(text,uuid,uuid,text,text,text)
  from factact_runtime;
grant execute on function factact_private.create_verified_session(text,uuid,uuid,text,text,text)
  to factact_oidc_session_minter;
reset role;

do $maintenance_restore$
begin
  if (select rolsuper from pg_roles where rolname=current_user) then
    execute format('grant factact_identity_executor to %I with admin true, set false, inherit false',current_user);
  else
    execute format('revoke factact_identity_executor from %I granted by %I',current_user,current_user);
  end if;
end $maintenance_restore$;

do $verify$
declare
  v_executor oid:=to_regrole('factact_identity_executor');
  v_owned integer;
begin
  if not exists(select 1 from pg_roles where oid=v_executor and not rolcanlogin
    and not rolsuper and not rolbypassrls and not rolcreaterole
    and not rolcreatedb and not rolreplication and not rolinherit) then
    raise exception 'Identity executor attributes are unsafe' using errcode='55000';
  end if;
  if (select count(*) from pg_auth_members where roleid=v_executor)<>1
    or exists(select 1 from pg_auth_members m where m.roleid=v_executor
      and (m.member<>current_user::regrole or not m.admin_option or m.set_option
        or m.inherit_option or not exists(select 1 from pg_roles g
          where g.oid=m.grantor and g.rolsuper))) then
    raise exception 'Identity executor ADMIN-only relationship is not exact' using errcode='55000';
  end if;
  select count(*) into v_owned from pg_proc where proowner=v_executor;
  if v_owned<>10 then
    raise exception 'Identity executor function ownership is not exact: %',v_owned using errcode='55000';
  end if;
  if (select count(*) from pg_policies where schemaname='factact'
      and policyname='identity_executor_active'
      and 'factact_identity_executor'=any(roles))<>2 then
    raise exception 'Identity executor RLS policies are incomplete' using errcode='55000';
  end if;
  if has_schema_privilege('factact_identity_executor','factact_private','CREATE')
    or exists(select 1 from pg_proc p where p.proowner=v_executor
      and (not p.prosecdef or p.proconfig is null
        or not ('search_path=pg_catalog'=any(p.proconfig))))
    or exists(select 1 from pg_proc p where p.proowner=v_executor
      and has_function_privilege('public',p.oid,'EXECUTE'))
    or has_function_privilege('factact_runtime',
      'factact_private.create_verified_session(text,uuid,uuid,text,text,text)','EXECUTE')
    or not has_function_privilege('factact_oidc_session_minter',
      'factact_private.create_verified_session(text,uuid,uuid,text,text,text)','EXECUTE') then
    raise exception 'Identity executor boundary is unsafe' using errcode='55000';
  end if;
end $verify$;

commit;
