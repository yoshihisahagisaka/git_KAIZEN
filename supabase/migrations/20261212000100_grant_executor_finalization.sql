-- D3-J2-R1: bounded Grant management executor for FORCE-RLS-safe issue/revoke.
-- Tenant context is derived exclusively from the server-held verified session.

begin;

do $$
begin
  if to_regrole('factact_grant_executor') is not null then
    raise exception 'Grant executor already exists' using errcode='55000';
  end if;
end $$;

create role factact_grant_executor nologin nosuperuser nocreatedb
  nocreaterole noinherit noreplication nobypassrls;
do $maintenance_enable$
begin
  if (select rolsuper from pg_roles where rolname=current_user) then
    execute format('grant factact_grant_executor to %I with admin true, set true, inherit false',current_user);
  else
    execute format('grant factact_grant_executor to %I with set true, inherit false',current_user);
  end if;
end $maintenance_enable$;

grant usage on schema factact,factact_private to factact_grant_executor;
grant execute on function factact.current_tenant_id(),
  factact.lock_scoped_actor_authority(uuid,uuid) to factact_grant_executor;

grant select(token_hash,tenant_id,operator_id,expires_at,issuer,subject,oidc_verified_login)
  on factact_private.sessions to factact_grant_executor;
grant update(token_hash) on factact_private.sessions to factact_grant_executor;
grant select(issuer,subject,tenant_id,operator_id,status)
  on factact_private.operator_identities to factact_grant_executor;
grant update(issuer) on factact_private.operator_identities to factact_grant_executor;
grant select(issuer,subject,approved_email,status)
  on factact_private.scoped_grant_approvers to factact_grant_executor;
grant update(issuer) on factact_private.scoped_grant_approvers to factact_grant_executor;
grant select(request_id,tenant_id,grant_id,operation,payload),
  insert(request_id,tenant_id,grant_id,operation,payload,approved_by_operator_id,
    approved_by_issuer,approved_by_subject)
  on factact_private.scoped_grant_management_requests to factact_grant_executor;

grant select(id,status) on factact.tenants to factact_grant_executor;
grant update(id) on factact.tenants to factact_grant_executor;
grant select(id,tenant_id,status) on factact.operators to factact_grant_executor;
grant update(id) on factact.operators to factact_grant_executor;
grant select(id,tenant_id,status) on factact.organizations to factact_grant_executor;
grant select(id,tenant_id,status) on factact.services to factact_grant_executor;
grant select(id,tenant_id,service_id,status,effective_from,effective_to)
  on factact.contract_profiles to factact_grant_executor;
grant select(id,tenant_id,service_id,status,recipient_type,recipient_organization_id)
  on factact.service_recipients to factact_grant_executor;
grant select(id,tenant_id,service_id,contract_profile_id,lane,service_recipient_id,support_event_id)
  on factact.work to factact_grant_executor;
grant select(tenant_id,support_event_id,revision,kind,service_recipient_id)
  on factact.support_event_beneficiary_decisions to factact_grant_executor;
grant select(id,tenant_id,actor_operator_id,status),
  insert(id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,
    service_recipient_id,work_id,object_kind,operations,effective_from,effective_until,
    issued_by_operator_id),
  update(status,revoked_by_operator_id,revoked_at,revocation_reason)
  on factact.scoped_actor_grants to factact_grant_executor;
grant insert(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,
  occurred_at,metadata_json) on factact.audit_events to factact_grant_executor;

create policy grant_executor_tenant on factact.tenants for select to factact_grant_executor
  using(id=factact.current_tenant_id());
create policy grant_executor_tenant on factact.operators for select to factact_grant_executor
  using(tenant_id=factact.current_tenant_id());
create policy grant_executor_lock on factact.tenants for update to factact_grant_executor
  using(id=factact.current_tenant_id()) with check(false);
create policy grant_executor_lock on factact.operators for update to factact_grant_executor
  using(tenant_id=factact.current_tenant_id()) with check(false);
create policy grant_executor_tenant on factact.organizations for select to factact_grant_executor
  using(tenant_id=factact.current_tenant_id());
create policy grant_executor_tenant on factact.services for select to factact_grant_executor
  using(tenant_id=factact.current_tenant_id());
create policy grant_executor_tenant on factact.contract_profiles for select to factact_grant_executor
  using(tenant_id=factact.current_tenant_id());
create policy grant_executor_tenant on factact.service_recipients for select to factact_grant_executor
  using(tenant_id=factact.current_tenant_id());
create policy grant_executor_tenant on factact.work for select to factact_grant_executor
  using(tenant_id=factact.current_tenant_id());
create policy grant_executor_tenant on factact.support_event_beneficiary_decisions
  for select to factact_grant_executor using(tenant_id=factact.current_tenant_id());
create policy grant_executor_select on factact.scoped_actor_grants
  for select to factact_grant_executor using(tenant_id=factact.current_tenant_id());
create policy grant_executor_insert on factact.scoped_actor_grants
  for insert to factact_grant_executor with check(tenant_id=factact.current_tenant_id());
create policy grant_executor_update on factact.scoped_actor_grants
  for update to factact_grant_executor using(tenant_id=factact.current_tenant_id())
  with check(tenant_id=factact.current_tenant_id());
create policy grant_executor_insert on factact.audit_events
  for insert to factact_grant_executor with check(tenant_id=factact.current_tenant_id());

create or replace function factact_private.require_scoped_grant_approver(
  p_session_hash text,p_tenant uuid
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare v_operator uuid;v_session_tenant uuid;v_previous_tenant text;
begin
  v_previous_tenant:=current_setting('factact.tenant_id',true);
  select s.tenant_id into v_session_tenant from factact_private.sessions s
    where s.token_hash=p_session_hash;
  if v_session_tenant is null or v_session_tenant<>p_tenant then
    raise exception 'verified Grant approver required' using errcode='42501';
  end if;
  perform set_config('factact.tenant_id',v_session_tenant::text,true);
  select s.operator_id into v_operator
  from factact_private.sessions s
  join factact_private.operator_identities m
    on m.issuer=s.issuer and m.subject=s.subject and m.tenant_id=s.tenant_id
      and m.operator_id=s.operator_id and m.status='ACTIVE'
  join factact_private.scoped_grant_approvers a
    on a.issuer=s.issuer and a.subject=s.subject and a.status='ACTIVE'
      and a.approved_email='yoshihisa.hagisaka@atlib.jp'
  join factact.operators o on o.tenant_id=s.tenant_id and o.id=s.operator_id
    and o.status='ACTIVE'
  join factact.tenants t on t.id=s.tenant_id and t.status='ACTIVE'
  where s.token_hash=p_session_hash and s.expires_at>now()
    and s.oidc_verified_login
    and s.tenant_id=p_tenant and s.issuer='https://accounts.google.com'
  for share of s,m,a,o,t;
  if not found then
    raise exception 'verified Grant approver required' using errcode='42501';
  end if;
  perform set_config('factact.tenant_id',coalesce(v_previous_tenant,''),true);
  return v_operator;
exception when others then
  perform set_config('factact.tenant_id',coalesce(v_previous_tenant,''),true);
  raise;
end $$;

create or replace function factact_private.issue_scoped_actor_grant(
  p_session_hash text,p_request_id uuid,p_actor uuid,p_service uuid,p_contract uuid,
  p_scope_kind text,p_recipient uuid,p_work uuid,p_object_kind text,p_operations text[],
  p_effective_from timestamptz,p_effective_until timestamptz,p_reason text
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare
  v_tenant uuid; v_approver uuid; v_payload jsonb; v_prior record; v_reason text;
  v_lane text; v_work_recipient uuid; v_event uuid; v_beneficiary record;v_previous_tenant text;
begin
  v_previous_tenant:=current_setting('factact.tenant_id',true);
  select tenant_id into v_tenant from factact_private.sessions
    where token_hash=p_session_hash;
  if v_tenant is null or p_actor is null or p_request_id is null then
    raise exception 'verified Grant approver required' using errcode='42501';
  end if;
  perform set_config('factact.tenant_id',v_tenant::text,true);
  perform factact.lock_scoped_actor_authority(v_tenant,p_actor);
  perform pg_advisory_xact_lock(hashtextextended('factact:grant-request:'||p_request_id::text,0));
  v_approver:=factact_private.require_scoped_grant_approver(p_session_hash,v_tenant);

  v_reason:=trim(coalesce(p_reason,''));
  if length(v_reason) not between 1 and 1000 then
    raise exception 'Grant approval reason required' using errcode='22023';
  end if;
  v_payload:=jsonb_build_object('actor',p_actor,'service',p_service,'contract',p_contract,
    'scope',p_scope_kind,'recipient',p_recipient,'work',p_work,'object',p_object_kind,
    'operations',p_operations,'from',p_effective_from,'until',p_effective_until,
    'reason',v_reason);
  select tenant_id,grant_id,operation,payload into v_prior
    from factact_private.scoped_grant_management_requests where request_id=p_request_id;
  if found then
    if v_prior.tenant_id=v_tenant and v_prior.grant_id=p_request_id
      and v_prior.operation='ISSUE' and v_prior.payload=v_payload then
      perform set_config('factact.tenant_id',coalesce(v_previous_tenant,''),true);
      return p_request_id;
    end if;
    raise exception 'Grant request retry conflict' using errcode='23505';
  end if;

  if not exists (select 1 from factact.operators
    where tenant_id=v_tenant and id=p_actor and status='ACTIVE')
    or not exists (select 1 from factact.services
      where tenant_id=v_tenant and id=p_service and status='ACTIVE')
    or not exists (select 1 from factact.contract_profiles
      where tenant_id=v_tenant and id=p_contract and service_id=p_service
        and status='ACTIVE' and effective_from<=now()
        and (effective_to is null or effective_to>now())) then
    raise exception 'invalid active Grant context' using errcode='42501';
  end if;
  if p_scope_kind='SERVICE' then
    if p_recipient is not null or p_work is not null then
      raise exception 'invalid Grant scope' using errcode='22023'; end if;
  elsif p_scope_kind in ('SERVICE_RECIPIENT','WORK') then
    if p_recipient is null or not exists (
      select 1 from factact.service_recipients r
      left join factact.organizations o on o.tenant_id=r.tenant_id
        and o.id=r.recipient_organization_id
      where r.tenant_id=v_tenant and r.id=p_recipient and r.service_id=p_service
        and r.status='ACTIVE'
        and (r.recipient_type<>'ORGANIZATION' or o.status='ACTIVE')) then
      raise exception 'invalid active Grant recipient' using errcode='42501';
    end if;
    if p_scope_kind='SERVICE_RECIPIENT' and p_work is not null then
      raise exception 'invalid Grant scope' using errcode='22023'; end if;
    if p_scope_kind='WORK' then
      select w.lane,w.service_recipient_id,w.support_event_id
        into v_lane,v_work_recipient,v_event
      from factact.work w where w.tenant_id=v_tenant and w.id=p_work
        and w.service_id=p_service and w.contract_profile_id=p_contract;
      if not found then raise exception 'invalid Grant Work' using errcode='42501'; end if;
      if v_lane='SUPPORT' then
        select d.kind,d.service_recipient_id into v_beneficiary
          from factact.support_event_beneficiary_decisions d
          where d.tenant_id=v_tenant and d.support_event_id=v_event
          order by d.revision desc limit 1;
        if not found or v_beneficiary.kind<>'CONFIRMED'
          or v_beneficiary.service_recipient_id is distinct from p_recipient then
          raise exception 'unconfirmed Grant Work beneficiary' using errcode='42501'; end if;
      elsif v_work_recipient is distinct from p_recipient then
        raise exception 'Grant Work recipient mismatch' using errcode='42501';
      end if;
    end if;
  else
    raise exception 'invalid Grant scope' using errcode='22023';
  end if;

  insert into factact.scoped_actor_grants
    (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,
     service_recipient_id,work_id,object_kind,operations,effective_from,effective_until,
     issued_by_operator_id)
  values (p_request_id,v_tenant,p_actor,p_service,p_contract,p_scope_kind,
    p_recipient,p_work,p_object_kind,p_operations,p_effective_from,p_effective_until,v_approver);
  insert into factact_private.scoped_grant_management_requests
    (request_id,tenant_id,grant_id,operation,payload,approved_by_operator_id,
     approved_by_issuer,approved_by_subject)
  select p_request_id,v_tenant,p_request_id,'ISSUE',v_payload,v_approver,s.issuer,s.subject
    from factact_private.sessions s where s.token_hash=p_session_hash;
  insert into factact.audit_events
    (id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
  values (gen_random_uuid(),v_tenant,'SCOPED_ACTOR_GRANT',p_request_id,
    'SCOPED_GRANT_MANAGEMENT_ISSUE_APPROVED',v_approver,clock_timestamp(),
    jsonb_build_object('requestId',p_request_id,'grantId',p_request_id,
      'approval','VERIFIED_SINGLE_HUMAN_ADMIN_SESSION','actorOperatorId',p_actor,
      'reason',v_reason));
  perform set_config('factact.tenant_id',coalesce(v_previous_tenant,''),true);
  return p_request_id;
exception when others then
  perform set_config('factact.tenant_id',coalesce(v_previous_tenant,''),true);
  raise;
end $$;

create or replace function factact_private.revoke_scoped_actor_grant(
  p_session_hash text,p_request_id uuid,p_grant_id uuid,p_reason text
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare
  v_tenant uuid; v_actor uuid; v_approver uuid; v_current record;
  v_prior record; v_payload jsonb; v_reason text;v_previous_tenant text;
begin
  v_previous_tenant:=current_setting('factact.tenant_id',true);
  if p_request_id is null or p_grant_id is null then
    raise exception 'invalid Grant request' using errcode='22023';
  end if;
  select tenant_id into v_tenant from factact_private.sessions
    where token_hash=p_session_hash;
  if v_tenant is null then
    raise exception 'verified Grant approver required' using errcode='42501';
  end if;
  perform set_config('factact.tenant_id',v_tenant::text,true);
  select actor_operator_id into v_actor from factact.scoped_actor_grants
    where tenant_id=v_tenant and id=p_grant_id;
  if not found then raise exception 'Grant not available' using errcode='42501'; end if;
  perform factact.lock_scoped_actor_authority(v_tenant,v_actor);
  perform pg_advisory_xact_lock(hashtextextended('factact:grant-request:'||p_request_id::text,0));
  v_approver:=factact_private.require_scoped_grant_approver(p_session_hash,v_tenant);
  v_reason:=trim(coalesce(p_reason,''));
  if length(v_reason) not between 1 and 1000 then
    raise exception 'revocation reason required' using errcode='22023'; end if;
  v_payload:=jsonb_build_object('grantId',p_grant_id,'reason',v_reason);
  select tenant_id,grant_id,operation,payload into v_prior
    from factact_private.scoped_grant_management_requests where request_id=p_request_id;
  if found then
    if v_prior.tenant_id=v_tenant and v_prior.grant_id=p_grant_id
      and v_prior.operation='REVOKE' and v_prior.payload=v_payload then
      perform set_config('factact.tenant_id',coalesce(v_previous_tenant,''),true);
      return p_grant_id;
    end if;
    raise exception 'Grant request retry conflict' using errcode='23505';
  end if;
  select g.tenant_id,g.actor_operator_id,g.status into v_current
    from factact.scoped_actor_grants g
    where g.tenant_id=v_tenant and g.id=p_grant_id for update;
  if not found or v_current.actor_operator_id<>v_actor or v_current.status<>'ACTIVE' then
    raise exception 'Grant not active' using errcode='42501'; end if;
  update factact.scoped_actor_grants
     set status='REVOKED',revoked_by_operator_id=v_approver,
         revoked_at=clock_timestamp(),revocation_reason=v_reason
   where tenant_id=v_tenant and id=p_grant_id;
  insert into factact_private.scoped_grant_management_requests
    (request_id,tenant_id,grant_id,operation,payload,approved_by_operator_id,
     approved_by_issuer,approved_by_subject)
  select p_request_id,v_tenant,p_grant_id,'REVOKE',v_payload,v_approver,s.issuer,s.subject
    from factact_private.sessions s where s.token_hash=p_session_hash;
  insert into factact.audit_events
    (id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
  values (gen_random_uuid(),v_tenant,'SCOPED_ACTOR_GRANT',p_grant_id,
    'SCOPED_GRANT_MANAGEMENT_REVOKE_APPROVED',v_approver,clock_timestamp(),
    jsonb_build_object('requestId',p_request_id,'grantId',p_grant_id,
      'approval','VERIFIED_SINGLE_HUMAN_ADMIN_SESSION','reason',v_reason));
  perform set_config('factact.tenant_id',coalesce(v_previous_tenant,''),true);
  return p_grant_id;
exception when others then
  perform set_config('factact.tenant_id',coalesce(v_previous_tenant,''),true);
  raise;
end $$;

create or replace function factact.audit_scoped_actor_grant_change()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare
  changed factact.scoped_actor_grants%rowtype; previous_status text;
  event_kind text; recorded_operator uuid;v_previous_tenant text;
begin
  v_previous_tenant:=current_setting('factact.tenant_id',true);
  if tg_op='DELETE' then
    changed:=old; previous_status:=old.status; event_kind:='SCOPED_GRANT_DELETED'; recorded_operator:=null;
  elsif tg_op='INSERT' then
    changed:=new; previous_status:=null; event_kind:='SCOPED_GRANT_ISSUED'; recorded_operator:=new.issued_by_operator_id;
  else
    changed:=new; previous_status:=old.status;
    if old.status='ACTIVE' and new.status='REVOKED' then
      event_kind:='SCOPED_GRANT_REVOKED'; recorded_operator:=new.revoked_by_operator_id;
    else event_kind:='SCOPED_GRANT_UPDATED'; recorded_operator:=null; end if;
  end if;
  perform set_config('factact.tenant_id',changed.tenant_id::text,true);
  insert into factact.audit_events
    (id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
  values (gen_random_uuid(),changed.tenant_id,'SCOPED_ACTOR_GRANT',changed.id,
    event_kind,recorded_operator,clock_timestamp(),jsonb_build_object(
      'grantId',changed.id,'actorOperatorId',changed.actor_operator_id,
      'serviceId',changed.service_id,'contractProfileId',changed.contract_profile_id,
      'scopeKind',changed.scope_kind,'serviceRecipientId',changed.service_recipient_id,
      'workId',changed.work_id,'objectKind',changed.object_kind,'operations',changed.operations,
      'previousStatus',previous_status,'status',changed.status,
      'effectiveFrom',changed.effective_from,'effectiveUntil',changed.effective_until,
      'issuedByOperatorId',changed.issued_by_operator_id,
      'revokedByOperatorId',changed.revoked_by_operator_id,
      'revocationReason',changed.revocation_reason,
      'auditSource','DATABASE_GRANT_LIFECYCLE_TRIGGER',
      'attribution','GRANT_ROW_FIELDS_NOT_AUTHENTICATED_APPROVAL'));
  perform set_config('factact.tenant_id',coalesce(v_previous_tenant,''),true);
  if tg_op='DELETE' then return old; end if;
  return new;
exception when others then
  perform set_config('factact.tenant_id',coalesce(v_previous_tenant,''),true);
  raise;
end $$;

revoke all on function
  factact_private.require_scoped_grant_approver(text,uuid),
  factact_private.issue_scoped_actor_grant(text,uuid,uuid,uuid,uuid,text,uuid,uuid,text,text[],timestamptz,timestamptz,text),
  factact_private.revoke_scoped_actor_grant(text,uuid,uuid,text),
  factact.audit_scoped_actor_grant_change() from public;

grant create on schema factact,factact_private to factact_grant_executor;
alter function factact_private.require_scoped_grant_approver(text,uuid) owner to factact_grant_executor;
alter function factact_private.issue_scoped_actor_grant(text,uuid,uuid,uuid,uuid,text,uuid,uuid,text,text[],timestamptz,timestamptz,text) owner to factact_grant_executor;
alter function factact_private.revoke_scoped_actor_grant(text,uuid,uuid,text) owner to factact_grant_executor;
alter function factact.audit_scoped_actor_grant_change() owner to factact_grant_executor;
revoke create on schema factact,factact_private from factact_grant_executor;

set local role factact_grant_executor;
grant execute on function
  factact_private.issue_scoped_actor_grant(text,uuid,uuid,uuid,uuid,text,uuid,uuid,text,text[],timestamptz,timestamptz,text),
  factact_private.revoke_scoped_actor_grant(text,uuid,uuid,text) to factact_runtime;
reset role;

do $maintenance_restore$
begin
  if (select rolsuper from pg_roles where rolname=current_user) then
    execute format('grant factact_grant_executor to %I with admin true, set false, inherit false',current_user);
  else
    execute format('revoke factact_grant_executor from %I granted by %I',current_user,current_user);
  end if;
end $maintenance_restore$;

do $verify$
declare v_executor oid:=to_regrole('factact_grant_executor');v_owned integer;
begin
  if not exists(select 1 from pg_roles where oid=v_executor and not rolcanlogin
    and not rolsuper and not rolbypassrls and not rolcreaterole
    and not rolcreatedb and not rolreplication and not rolinherit) then
    raise exception 'Grant executor attributes are unsafe' using errcode='55000';
  end if;
  if (select count(*) from pg_auth_members where roleid=v_executor)<>1
    or exists(select 1 from pg_auth_members m where m.roleid=v_executor
      and (m.member<>current_user::regrole or not m.admin_option or m.set_option
        or m.inherit_option or not exists(select 1 from pg_roles g
          where g.oid=m.grantor and g.rolsuper))) then
    raise exception 'Grant executor ADMIN-only relationship is not exact' using errcode='55000';
  end if;
  select count(*) into v_owned from pg_proc where proowner=v_executor;
  if v_owned<>4 then raise exception 'Grant executor function ownership is not exact: %',v_owned using errcode='55000'; end if;
  if (select count(*) from pg_policies where policyname like 'grant_executor_%'
      and 'factact_grant_executor'=any(roles))<>14 then
    raise exception 'Grant executor RLS policies are incomplete' using errcode='55000';
  end if;
  if has_schema_privilege('factact_grant_executor','factact','CREATE')
    or has_schema_privilege('factact_grant_executor','factact_private','CREATE')
    or exists(select 1 from pg_proc p where p.proowner=v_executor
      and (not p.prosecdef or p.proconfig is null
        or not ('search_path=pg_catalog'=any(p.proconfig))))
    or exists(select 1 from pg_proc p where p.proowner=v_executor
      and has_function_privilege('public',p.oid,'EXECUTE'))
    or has_function_privilege('factact_oidc_session_minter',
      'factact_private.issue_scoped_actor_grant(text,uuid,uuid,uuid,uuid,text,uuid,uuid,text,text[],timestamp with time zone,timestamp with time zone,text)','EXECUTE')
    or has_function_privilege(current_user,
      'factact_private.issue_scoped_actor_grant(text,uuid,uuid,uuid,uuid,text,uuid,uuid,text,text[],timestamp with time zone,timestamp with time zone,text)','EXECUTE') then
    raise exception 'Grant executor boundary is unsafe' using errcode='55000';
  end if;
end $verify$;

commit;
