-- D2-C atomic finalization of every Executor-owned function ACL.
-- Earlier migrations create or replace functions while SET ROLE is active,
-- then attempt ACL changes after RESET ROLE. A non-superuser migrator is not
-- the function owner at that point, so PostgreSQL only warns and leaves the
-- default PUBLIC EXECUTE grant in place. This forward migration enters each
-- bounded owner role, denies by default, restores the exact Runtime RPC
-- allowlist, removes temporary membership, and verifies the final catalog in
-- the same transaction.

begin;

do $acl_finalization$
declare
  v_migrator name := current_user;
  v_executor name;
  v_function record;
  v_signature text;
  v_runtime_allowlist constant text[] := array[
    'factact.registry_propose_display_name(uuid,uuid,uuid,uuid,uuid,uuid,text,text,bigint)',
    'factact.registry_verify_display_name(uuid,uuid,uuid,text)',
    'factact.registry_commit_display_name(uuid,uuid,uuid)',
    'factact.registry_return_display_name(uuid,uuid,uuid,text)',
    'factact.device_propose_change(uuid,uuid,jsonb)',
    'factact.device_confirm_change(uuid,uuid,uuid,text)',
    'factact.device_scoped_registry_read(uuid,uuid,uuid,uuid,uuid,uuid,integer,text,uuid)',
    'factact.join_assignable_devices(uuid,uuid,uuid,boolean)',
    'factact.device_record_observation_session(text,jsonb)',
    'factact.device_propose_observation_session(text,uuid,text)',
    'factact.device_confirm_observation_session(text,uuid,text)',
    'factact.device_pending_observation_reviews_session(text,integer,timestamp with time zone,uuid)',
    'factact.initial_org_import_propose_session(text,uuid,uuid,uuid,text,integer,text,text,boolean,boolean,text)',
    'factact.initial_org_import_confirm_session(text,uuid,text)',
    'factact.initial_org_import_queue_session(text,uuid,text,integer,uuid)',
    'factact.initial_org_import_confirm_batch_session(text,uuid,uuid[],text)',
    'factact.initial_org_import_return_session(text,uuid,text)',
    'factact.contact_add_propose_session(text,uuid,uuid,uuid,uuid,text[],text,text)',
    'factact.contact_add_confirm_session(text,uuid,text)',
    'factact.contact_add_directory_session(text,text,integer,uuid)',
    'factact.contact_add_queue_session(text,uuid,uuid,text,integer,uuid)',
    'factact.affiliated_person_propose_session(text,uuid,uuid,uuid,text,text,text,boolean,text,text)',
    'factact.affiliated_person_confirm_session(text,uuid,text)',
    'factact.affiliated_person_queue_session(text,uuid,uuid,text,integer,uuid)',
    'factact.contact_lifecycle_propose_session(text,uuid,uuid,uuid,uuid,text,integer,timestamp with time zone,text,text,text)',
    'factact.contact_lifecycle_confirm_session(text,uuid,text)',
    'factact.contact_lifecycle_queue_session(text,uuid,uuid,text,integer,uuid)'
  ];
begin
  foreach v_executor in array array[
    'factact_registry_executor',
    'factact_device_executor',
    'factact_initial_import_executor',
    'factact_contact_executor'
  ] loop
    if to_regrole(v_executor) is null then
      raise exception 'Executor role missing: %',v_executor using errcode='55000';
    end if;
    if not exists(select 1 from pg_auth_members m
      where m.roleid=to_regrole(v_executor) and m.member=v_migrator::regrole
        and m.admin_option and not m.set_option and not m.inherit_option
        and exists(select 1 from pg_roles g where g.oid=m.grantor and g.rolsuper)) then
      raise exception 'Executor ADMIN-only maintenance relationship missing: %',v_executor
        using errcode='55000';
    end if;

    execute format('grant %I to %I with set true, inherit false',v_executor,v_migrator);
    execute format('set local role %I',v_executor);
    for v_function in
      select p.oid::regprocedure::text signature
      from pg_proc p where p.proowner=to_regrole(v_executor)
      order by p.oid::regprocedure::text
    loop
      execute format('revoke all on function %s from public, factact_runtime',v_function.signature);
    end loop;
    foreach v_signature in array v_runtime_allowlist loop
      if (to_regprocedure(v_signature) is not null
        and (select proowner=to_regrole(v_executor) from pg_proc where oid=to_regprocedure(v_signature))) then
        execute format('grant execute on function %s to factact_runtime',v_signature);
      end if;
    end loop;
    execute 'reset role';
    if (select rolsuper from pg_roles where rolname=v_migrator) then
      execute format('grant %I to %I with admin true, set false, inherit false',
        v_executor,v_migrator);
    else
      execute format('revoke %I from %I granted by %I',v_executor,v_migrator,v_migrator);
    end if;
  end loop;
end $acl_finalization$;

do $acl_verify$
declare
  v_runtime_allowlist constant text[] := array[
    'factact.registry_propose_display_name(uuid,uuid,uuid,uuid,uuid,uuid,text,text,bigint)',
    'factact.registry_verify_display_name(uuid,uuid,uuid,text)',
    'factact.registry_commit_display_name(uuid,uuid,uuid)',
    'factact.registry_return_display_name(uuid,uuid,uuid,text)',
    'factact.device_propose_change(uuid,uuid,jsonb)',
    'factact.device_confirm_change(uuid,uuid,uuid,text)',
    'factact.device_scoped_registry_read(uuid,uuid,uuid,uuid,uuid,uuid,integer,text,uuid)',
    'factact.join_assignable_devices(uuid,uuid,uuid,boolean)',
    'factact.device_record_observation_session(text,jsonb)',
    'factact.device_propose_observation_session(text,uuid,text)',
    'factact.device_confirm_observation_session(text,uuid,text)',
    'factact.device_pending_observation_reviews_session(text,integer,timestamp with time zone,uuid)',
    'factact.initial_org_import_propose_session(text,uuid,uuid,uuid,text,integer,text,text,boolean,boolean,text)',
    'factact.initial_org_import_confirm_session(text,uuid,text)',
    'factact.initial_org_import_queue_session(text,uuid,text,integer,uuid)',
    'factact.initial_org_import_confirm_batch_session(text,uuid,uuid[],text)',
    'factact.initial_org_import_return_session(text,uuid,text)',
    'factact.contact_add_propose_session(text,uuid,uuid,uuid,uuid,text[],text,text)',
    'factact.contact_add_confirm_session(text,uuid,text)',
    'factact.contact_add_directory_session(text,text,integer,uuid)',
    'factact.contact_add_queue_session(text,uuid,uuid,text,integer,uuid)',
    'factact.affiliated_person_propose_session(text,uuid,uuid,uuid,text,text,text,boolean,text,text)',
    'factact.affiliated_person_confirm_session(text,uuid,text)',
    'factact.affiliated_person_queue_session(text,uuid,uuid,text,integer,uuid)',
    'factact.contact_lifecycle_propose_session(text,uuid,uuid,uuid,uuid,text,integer,timestamp with time zone,text,text,text)',
    'factact.contact_lifecycle_confirm_session(text,uuid,text)',
    'factact.contact_lifecycle_queue_session(text,uuid,uuid,text,integer,uuid)'
  ];
  v_owned_count integer;
begin
  select count(*) into v_owned_count from pg_proc p
    where p.proowner in (to_regrole('factact_registry_executor'),
      to_regrole('factact_device_executor'),to_regrole('factact_initial_import_executor'),
      to_regrole('factact_contact_executor'));
  if v_owned_count<>49 then
    raise exception 'Executor-owned function ledger changed: expected 49, got %',v_owned_count
      using errcode='55000';
  end if;
  if exists(select 1 from pg_proc p
    where p.proowner in (to_regrole('factact_registry_executor'),
      to_regrole('factact_device_executor'),to_regrole('factact_initial_import_executor'),
      to_regrole('factact_contact_executor'))
      and has_function_privilege('public',p.oid,'EXECUTE')) then
    raise exception 'PUBLIC can execute an Executor-owned function' using errcode='55000';
  end if;
  if exists(select 1 from pg_proc p
    where p.proowner in (to_regrole('factact_registry_executor'),
      to_regrole('factact_device_executor'),to_regrole('factact_initial_import_executor'),
      to_regrole('factact_contact_executor'))
      and has_function_privilege('factact_runtime',p.oid,'EXECUTE')
        <> (p.oid=any(array(select to_regprocedure(x) from unnest(v_runtime_allowlist) x)))) then
    raise exception 'Runtime Executor function ACL differs from the exact allowlist'
      using errcode='55000';
  end if;
  if (select count(*) from unnest(v_runtime_allowlist) x
      where to_regprocedure(x) is not null
        and has_function_privilege('factact_runtime',to_regprocedure(x),'EXECUTE'))<>27 then
    raise exception 'Runtime Executor RPC allowlist is incomplete' using errcode='55000';
  end if;
  if exists(select 1 from pg_auth_members m
    where m.roleid in (to_regrole('factact_registry_executor'),
      to_regrole('factact_device_executor'),to_regrole('factact_initial_import_executor'),
      to_regrole('factact_contact_executor'))
      and (m.member<>current_user::regrole or not m.admin_option or m.set_option
        or m.inherit_option or not exists(select 1 from pg_roles g
          where g.oid=m.grantor and g.rolsuper))) then
    raise exception 'Executor maintenance relationship is not ADMIN-only' using errcode='55000';
  end if;
end $acl_verify$;

commit;
