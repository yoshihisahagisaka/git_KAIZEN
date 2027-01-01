begin;

alter table factact.services add column contract_folder_url text;
-- PostgreSQL's table-level REVOKE also removes matching column grants.
-- Both statements are atomic within this migration.
revoke select on factact.services from factact_runtime,factact_device_executor,factact_initial_import_executor;
grant select(id,tenant_id,organization_id,service_model_code,name,status,created_at,updated_at)
 on factact.services to factact_runtime,factact_device_executor,factact_initial_import_executor;
grant select(contract_folder_url), update(contract_folder_url)
 on factact.services to factact_setup_executor;

do $$
begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_setup_executor to %I with admin true, set true, inherit false',current_user);
 else
  execute format('grant factact_setup_executor to %I with set true, inherit false',current_user);
 end if;
end $$;
grant create on schema factact_private to factact_setup_executor;
set local role factact_setup_executor;

create function factact_private.setup_contract_folder(p_session text,p_tenant uuid,p_service uuid)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare folder text; prior_tenant text:=current_setting('factact.tenant_id',true);
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 select s.contract_folder_url into folder from factact.services s
  where (s.tenant_id,s.id)=(p_tenant,p_service);
 if not found then raise exception 'service unavailable' using errcode='42501'; end if;
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 return folder;
exception when others then
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 raise;
end $$;

create function factact_private.setup_set_contract_folder(
 p_session text,p_tenant uuid,p_service uuid,p_url text,p_reason text
) returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; old_folder text; input_url text:=btrim(p_url);
 prior_tenant text:=current_setting('factact.tenant_id',true);
begin
 actor:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 if p_reason is null or length(btrim(p_reason)) not between 1 and 1000
    or p_reason ~ '[[:cntrl:]]'
    or (input_url is not null and (length(input_url)>2048
      or input_url !~ '^https://(\[[0-9A-Fa-f:.]+\]|[[:alnum:]_.-]+)(:[0-9]{1,5})?([/?#]|$)'
      or input_url ~ '[[:space:][:cntrl:]]' or strpos(input_url,chr(92))>0)) then
  raise exception 'invalid contract folder' using errcode='22023';
 end if;
 perform set_config('factact.tenant_id',p_tenant::text,true);
 select s.contract_folder_url into old_folder from factact.services s
  where (s.tenant_id,s.id)=(p_tenant,p_service) for update;
 if not found then raise exception 'service unavailable' using errcode='42501'; end if;
 if old_folder is not distinct from input_url then
  perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
  return false;
 end if;
 update factact.services set contract_folder_url=input_url
  where (tenant_id,id)=(p_tenant,p_service);
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,
  actor_operator_id,occurred_at,metadata_json)
 values(gen_random_uuid(),p_tenant,'SERVICE',p_service,'SERVICE_CONTRACT_FOLDER_CHANGED',actor,clock_timestamp(),
  jsonb_build_object('operation',case when input_url is null then 'CLEAR' else 'SET' end,
   'reason',btrim(p_reason)));
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 return true;
exception when others then
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 raise;
end $$;

create function factact_private.setup_portal_partner_receipt(p_session text,p_tenant uuid,p_request uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare payload jsonb; prior_tenant text:=current_setting('factact.tenant_id',true);
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 select metadata_json into payload from factact.audit_events
  where tenant_id=p_tenant and id=p_request and event_type='PORTAL_PARTNER_PERMISSION_SET';
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 return payload;
exception when others then
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 raise;
end $$;
revoke all on function factact_private.setup_portal_partner_receipt(text,uuid,uuid) from public;
grant execute on function factact_private.setup_portal_partner_receipt(text,uuid,uuid) to factact_portal_executor;

create function factact_private.setup_has_contract_recipient(
 p_session text,p_tenant uuid,p_service uuid,p_contract uuid,p_recipient uuid
) returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare matches boolean; prior_tenant text:=current_setting('factact.tenant_id',true);
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 select exists(select 1 from factact.contract_service_recipients r
  where (r.tenant_id,r.service_id,r.contract_profile_id,r.service_recipient_id)=(p_tenant,p_service,p_contract,p_recipient))
  into matches;
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 return matches;
exception when others then
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 raise;
end $$;
revoke all on function factact_private.setup_has_contract_recipient(text,uuid,uuid,uuid,uuid) from public;
grant execute on function factact_private.setup_has_contract_recipient(text,uuid,uuid,uuid,uuid) to factact_portal_executor;

revoke all on function factact_private.setup_contract_folder(text,uuid,uuid),
 factact_private.setup_set_contract_folder(text,uuid,uuid,text,text) from public;
grant execute on function factact_private.setup_contract_folder(text,uuid,uuid),
 factact_private.setup_set_contract_folder(text,uuid,uuid,text,text) to factact_runtime;
reset role;
revoke create on schema factact_private from factact_setup_executor;
do $$
begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_setup_executor to %I with admin true, set false, inherit false',current_user);
 else
  execute format('revoke factact_setup_executor from %I granted by %I',current_user,current_user);
 end if;
end $$;

do $$
begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_portal_executor to %I with admin true, set true, inherit false',current_user);
 else
  execute format('grant factact_portal_executor to %I with set true, inherit false',current_user);
 end if;
end $$;
grant create on schema factact_private to factact_portal_executor;
grant update(enabled,can_read,can_create,can_respond)
 on factact.service_request_participants to factact_portal_executor;
set local role factact_portal_executor;

create function factact_private.portal_admin_invite_partner(
 p_session text,p_tenant uuid,p_operator uuid,p_identity uuid,p_email text,p_name text,
 p_service uuid,p_contract uuid,p_create boolean,p_respond boolean
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare prior_tenant text:=current_setting('factact.tenant_id',true);
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 if p_operator is null or p_service is null or p_contract is null or p_create is null or p_respond is null then
  raise exception 'explicit partner invitation required' using errcode='22023';
 end if;
 perform set_config('factact.tenant_id',p_tenant::text,true);
 perform factact.lock_scoped_actor_authority(p_tenant,p_operator);
 if exists(select 1 from factact.operators o where (o.tenant_id,o.id)=(p_tenant,p_operator)) then
  raise exception 'existing operator cannot be invited as new' using errcode='42501';
 end if;
 perform factact_private.portal_admin_invite(p_session,p_tenant,p_operator,p_identity,p_email,p_name,
  null,p_service,p_contract);
 update factact.service_request_participants set can_create=p_create,can_respond=p_respond
  where (tenant_id,service_id,contract_profile_id,actor_operator_id)=(p_tenant,p_service,p_contract,p_operator)
    and party_role='PARTNER' and enabled and can_read;
 if not found then raise exception 'partner scope unavailable' using errcode='42501'; end if;
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 return p_identity;
exception when others then
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 raise;
end $$;

create function factact_private.portal_admin_set_partner(
 p_session text,p_tenant uuid,p_request uuid,p_service uuid,p_contract uuid,p_identity uuid,
 p_read boolean,p_create boolean,p_respond boolean,p_enabled boolean,p_reason text
) returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare prior_tenant text:=current_setting('factact.tenant_id',true); approver uuid; actor uuid;
 before_row factact.service_request_participants%rowtype; payload jsonb; prior_receipt jsonb;
begin
 approver:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 if p_request is null or p_service is null or p_contract is null or p_identity is null
  or p_read is null or p_create is null or p_respond is null or p_enabled is null
  or (p_enabled and not p_read) or (p_respond and not p_read)
  or p_reason is null or length(btrim(p_reason)) not between 1 and 1000 or p_reason ~ '[[:cntrl:]]' then
  raise exception 'invalid partner permissions' using errcode='22023';
 end if;
 perform set_config('factact.tenant_id',p_tenant::text,true);
 select i.operator_id into actor from factact_private.portal_identities i
  where (i.tenant_id,i.id)=(p_tenant,p_identity);
 if not found then raise exception 'identity unavailable' using errcode='42501'; end if;
 perform factact.lock_scoped_actor_authority(p_tenant,actor);
 perform factact.lock_service_request_context(p_tenant,p_service,p_contract);
 if not factact_private.portal_identity_eligible(p_identity,false) or not exists(
  select 1 from factact_private.portal_admin_contexts(p_session,p_tenant) c
   where (c.service_id,c.contract_profile_id)=(p_service,p_contract)
 ) then raise exception 'partner context unavailable' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('factact-portal-partner:'||p_request::text,0));
 payload:=jsonb_build_object('identityId',p_identity,'serviceId',p_service,'contractProfileId',p_contract,
  'read',p_read,'create',p_create,'respond',p_respond,'enabled',p_enabled,'reason',btrim(p_reason),'approverId',approver);
 prior_receipt:=factact_private.setup_portal_partner_receipt(p_session,p_tenant,p_request);
 if prior_receipt is not null then
  if prior_receipt<>payload then raise exception 'request conflict' using errcode='23505'; end if;
  perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
  return false;
 end if;
 select * into before_row from factact.service_request_participants sp
  where (sp.tenant_id,sp.service_id,sp.contract_profile_id,sp.actor_operator_id)=(p_tenant,p_service,p_contract,actor)
  for update;
 if (found and before_row.party_role<>'PARTNER') or (not found and not p_enabled) then
  raise exception 'partner scope unavailable' using errcode='42501';
 end if;
 if before_row.actor_operator_id is null then
  insert into factact.service_request_participants(tenant_id,service_id,contract_profile_id,actor_operator_id,
   party_role,can_read,can_create,can_respond,enabled)
  values(p_tenant,p_service,p_contract,actor,'PARTNER',p_read,p_create,p_respond,true);
 else
  update factact.service_request_participants
   set enabled=p_enabled,can_read=case when p_enabled then p_read else before_row.can_read end,
    can_create=case when p_enabled then p_create else before_row.can_create end,
    can_respond=case when p_enabled then p_respond else before_row.can_respond end
   where (tenant_id,service_id,contract_profile_id,actor_operator_id)=(p_tenant,p_service,p_contract,actor)
    and party_role='PARTNER';
 end if;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(p_request,p_tenant,'OPERATOR',actor,'PORTAL_PARTNER_PERMISSION_SET',approver,payload);
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 return true;
exception when others then
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 raise;
end $$;

revoke all on function factact_private.portal_admin_invite_partner(text,uuid,uuid,uuid,text,text,uuid,uuid,boolean,boolean),
 factact_private.portal_admin_set_partner(text,uuid,uuid,uuid,uuid,uuid,boolean,boolean,boolean,boolean,text) from public;
grant execute on function factact_private.portal_admin_invite_partner(text,uuid,uuid,uuid,text,text,uuid,uuid,boolean,boolean),
 factact_private.portal_admin_set_partner(text,uuid,uuid,uuid,uuid,uuid,boolean,boolean,boolean,boolean,text) to factact_runtime;

-- Both read endpoints use this private projection. Its scope is the current
-- management context, never identity impact or a caller-supplied tenant alone.
create function factact_private.portal_qualification_projection(p_session text,p_tenant uuid)
returns table(identity_id uuid,display_name text,email text,identity_state text,service_id uuid,
 service_name text,contract_profile_id uuid,partner_name text,party_role text,recipient_id uuid,
 recipient_name text,binding_id uuid,qualification_id uuid,can_read boolean,can_create boolean,
 can_respond boolean,usable boolean,qualification_state text,effective_until timestamptz,row_key text)
language sql security definer set search_path=pg_catalog as $$
 with scope as materialized (
  select * from factact_private.portal_admin_contexts(p_session,p_tenant)
 ), assignments as (
  select i.id as identity_id,i.operator_id,i.email,i.status,i.invited_until,c.service_id,c.service_name,
   c.contract_profile_id,c.partner_name,'CONTRACT_PARTNER'::text as party_role,
   null::uuid as recipient_id,null::uuid as binding_id,null::uuid as qualification_id,
   pp.can_read,pp.can_create,pp.can_respond,pp.enabled,null::timestamptz as effective_until,
   null::timestamptz as effective_from,null::timestamptz as revoked_at
  from scope c
  join factact.service_request_participants pp
   on (pp.tenant_id,pp.service_id,pp.contract_profile_id)=(p_tenant,c.service_id,c.contract_profile_id)
   and pp.party_role='PARTNER'
  join factact_private.portal_identities i on (i.tenant_id,i.operator_id)=(pp.tenant_id,pp.actor_operator_id)
  union all
  select i.id,i.operator_id,i.email,i.status,i.invited_until,c.service_id,c.service_name,c.contract_profile_id,
   c.partner_name,'RECIPIENT',q.service_recipient_id,q.contract_service_recipient_id,q.id,
   q.can_read,q.can_create,q.can_respond,q.revoked_at is null,q.effective_until,q.effective_from,q.revoked_at
  from scope c join factact_private.portal_recipient_qualifications q
   on (q.tenant_id,q.service_id,q.contract_profile_id)=(p_tenant,c.service_id,c.contract_profile_id)
  join factact_private.portal_identities i on (i.tenant_id,i.id,i.operator_id)=(q.tenant_id,q.identity_id,q.operator_id)
 ), evaluated as (
  select a.*,o.display_name,
   case when a.status='INVITED' and a.invited_until<=statement_timestamp() then 'EXPIRED'
     when a.status='ACTIVE' and not factact_private.portal_identity_eligible(a.identity_id,false) then 'INACTIVE'
     else a.status end as identity_state,
   a.enabled and factact_private.portal_identity_eligible(a.identity_id,false)
    and (a.party_role='CONTRACT_PARTNER' or (
     a.effective_from<=statement_timestamp() and (a.effective_until is null or a.effective_until>statement_timestamp())
     and exists(select 1 from factact_private.portal_recipient_qualification_effective(
      p_tenant,a.operator_id,a.service_id,a.contract_profile_id,a.binding_id)))) as usable
  from assignments a join factact.operators o on (o.tenant_id,o.id)=(p_tenant,a.operator_id)
 )
 select a.identity_id,a.display_name,a.email,a.identity_state,a.service_id,a.service_name,
  a.contract_profile_id,a.partner_name,a.party_role,a.recipient_id,
  case when a.recipient_id is not null then factact_private.contract_recipient_label(
   p_tenant,a.service_id,a.contract_profile_id,a.recipient_id,a.binding_id) end,
  a.binding_id,a.qualification_id,a.can_read,a.can_create,a.can_respond,a.usable,
  case when a.revoked_at is not null then 'REVOKED'
   when a.effective_until<=statement_timestamp() then 'EXPIRED'
   when a.usable then 'EFFECTIVE' else 'INACTIVE' end,
  a.effective_until,concat_ws(':',a.identity_id,a.service_id,a.contract_profile_id,a.party_role,
   coalesce(a.qualification_id,a.operator_id))
 from evaluated a
$$;

create function factact_private.portal_admin_qualification_views(
 p_session text,p_tenant uuid,p_identity uuid,p_service uuid,p_contract uuid,p_recipient uuid,
 p_role text,p_status text,p_query text,p_cursor text,p_limit integer
) returns setof record
language plpgsql security definer set search_path=pg_catalog as $$
declare prior_tenant text:=current_setting('factact.tenant_id',true);
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 if p_limit is null or p_limit not between 1 and 51 or p_role is null
  or p_role not in ('ALL','CONTRACT_PARTNER','RECIPIENT') or p_status is null
  or p_status not in ('ALL','EFFECTIVE','INACTIVE','EXPIRED','REVOKED')
  or p_query is null or length(p_query)>200 or p_query ~ '[[:cntrl:]]'
  or not ((p_identity is not null and p_service is null and p_contract is null and p_recipient is null)
          or (p_identity is null and p_service is not null and p_contract is not null)) then
  raise exception 'invalid qualification filter' using errcode='22023';
 end if;
 if p_cursor is not null and p_cursor !~
  '^([0-9a-f-]{36}:){3}(CONTRACT_PARTNER|RECIPIENT):[0-9a-f-]{36}$' then
  raise exception 'invalid qualification cursor' using errcode='22023';
 end if;
 if p_service is not null and not exists(
  select 1 from factact_private.portal_admin_contexts(p_session,p_tenant) c
   where (c.service_id,c.contract_profile_id)=(p_service,p_contract)
 ) then raise exception 'qualification context unavailable' using errcode='42501'; end if;
 perform set_config('factact.tenant_id',p_tenant::text,true);
 if p_identity is not null and not exists(
  select 1 from factact_private.portal_qualification_projection(p_session,p_tenant) a where a.identity_id=p_identity
 ) then raise exception 'identity unavailable' using errcode='42501'; end if;
 if p_recipient is not null and not factact_private.setup_has_contract_recipient(
  p_session,p_tenant,p_service,p_contract,p_recipient
 ) then raise exception 'recipient unavailable' using errcode='42501'; end if;
 if p_cursor is not null and not exists(
  select 1 from factact_private.portal_qualification_projection(p_session,p_tenant) a where a.row_key=p_cursor
   and (p_identity is null or a.identity_id=p_identity)
   and (p_service is null or (a.service_id,a.contract_profile_id)=(p_service,p_contract))
   and (p_recipient is null or a.recipient_id=p_recipient)
   and (p_role='ALL' or a.party_role=p_role)
   and (p_status='ALL' or a.qualification_state=p_status)
   and (strpos(lower(a.email),lower(p_query))>0 or strpos(lower(a.display_name),lower(p_query))>0)
 ) then raise exception 'invalid qualification cursor' using errcode='22023'; end if;
 return query
  select a.* from factact_private.portal_qualification_projection(p_session,p_tenant) a
  where (p_identity is null or a.identity_id=p_identity)
    and (p_service is null or (a.service_id,a.contract_profile_id)=(p_service,p_contract))
    and (p_recipient is null or a.recipient_id=p_recipient)
    and (p_role='ALL' or a.party_role=p_role)
    and (p_status='ALL' or a.qualification_state=p_status)
    and (strpos(lower(a.email),lower(p_query))>0 or strpos(lower(a.display_name),lower(p_query))>0)
    and (p_cursor is null or a.row_key collate "C">p_cursor collate "C")
  order by a.row_key collate "C" limit p_limit;
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
exception when others then
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 raise;
end $$;

create function factact_private.portal_admin_qualification_people(
 p_session text,p_tenant uuid,p_query text,p_cursor uuid,p_limit integer
) returns table(identity_id uuid,display_name text,email text,identity_state text)
language plpgsql security definer set search_path=pg_catalog as $$
declare prior_tenant text:=current_setting('factact.tenant_id',true);
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 if p_limit is null or p_limit not between 1 and 51 or p_query is null
    or length(btrim(p_query)) not between 1 and 200 or p_query ~ '[[:cntrl:]]' then
  raise exception 'invalid person search' using errcode='22023';
 end if;
 perform set_config('factact.tenant_id',p_tenant::text,true);
 if p_cursor is not null and not exists(
  select 1 from factact_private.portal_qualification_projection(p_session,p_tenant) a
   where a.identity_id=p_cursor
   and (strpos(lower(a.email),lower(btrim(p_query)))>0 or strpos(lower(a.display_name),lower(btrim(p_query)))>0)
 ) then raise exception 'invalid person cursor' using errcode='22023'; end if;
 return query
  select distinct a.identity_id,a.display_name,a.email,a.identity_state
  from factact_private.portal_qualification_projection(p_session,p_tenant) a
  where (p_cursor is null or a.identity_id>p_cursor)
   and (strpos(lower(a.email),lower(btrim(p_query)))>0 or strpos(lower(a.display_name),lower(btrim(p_query)))>0)
  order by a.identity_id limit p_limit;
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
exception when others then
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 raise;
end $$;

revoke all on function factact_private.portal_qualification_projection(text,uuid),
 factact_private.portal_admin_qualification_people(text,uuid,text,uuid,integer),
 factact_private.portal_admin_qualification_views(text,uuid,uuid,uuid,uuid,uuid,text,text,text,text,integer) from public;
grant execute on function factact_private.portal_admin_qualification_people(text,uuid,text,uuid,integer),
 factact_private.portal_admin_qualification_views(text,uuid,uuid,uuid,uuid,uuid,text,text,text,text,integer) to factact_runtime;
reset role;
revoke create on schema factact_private from factact_portal_executor;
do $$
begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_portal_executor to %I with admin true, set false, inherit false',current_user);
 else
  execute format('revoke factact_portal_executor from %I granted by %I',current_user,current_user);
 end if;
end $$;

-- A null recipient records the separate approved contract-party path; existing
-- requests are left intact and the contract/service/organization FKs remain.
alter table factact.affiliated_person_add_requests alter column service_recipient_id drop not null;
grant select(organization_id) on factact.services to factact_contact_executor;
do $$
begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set true, inherit false',current_user);
 else
  execute format('grant factact_contact_executor to %I with set true, inherit false',current_user);
 end if;
end $$;
grant create on schema factact,factact_private to factact_contact_executor;
set local role factact_contact_executor;

create function factact_private.affiliated_person_scope_authorized(t uuid,a uuid,s uuid,c uuid,r uuid,o uuid,ops text[])
returns boolean language sql volatile set search_path=pg_catalog as $$
 select case when r is not null then factact_private.contact_add_authorized(t,a,s,c,r,ops) else
  t=factact.current_tenant_id()
  and exists(select 1 from factact.operators op join factact.tenants ten on ten.id=op.tenant_id
   where op.tenant_id=t and op.id=a and op.status='ACTIVE' and op.read_authority_mode='SCOPED'
    and not op.request_portal_only and ten.status='ACTIVE')
  and exists(select 1 from factact.services svc join factact.contract_profiles cp on (cp.tenant_id,cp.service_id)=(svc.tenant_id,svc.id)
   join factact.organizations org on (org.tenant_id,org.id)=(svc.tenant_id,svc.organization_id)
   where (svc.tenant_id,svc.id,cp.id,org.id)=(t,s,c,o) and svc.status='ACTIVE' and org.status='ACTIVE'
    and cp.status='ACTIVE' and cp.effective_from<=clock_timestamp() and (cp.effective_to is null or cp.effective_to>clock_timestamp()))
  and (select count(*) from factact.contract_profiles cp where (cp.tenant_id,cp.service_id)=(t,s) and cp.status='ACTIVE'
    and cp.effective_from<=clock_timestamp() and (cp.effective_to is null or cp.effective_to>clock_timestamp()))=1
  and not exists(select 1 from factact_private.operator_policy_activation_events e where (e.tenant_id,e.service_id)=(t,s))
  and not exists(select 1 from unnest(ops) operation where not exists(
   select 1 from factact.scoped_actor_grants g where (g.tenant_id,g.actor_operator_id,g.service_id,g.contract_profile_id)=(t,a,s,c)
    and g.object_kind='REGISTRY' and operation=any(g.operations) and g.scope_kind='SERVICE'
    and g.status='ACTIVE' and g.effective_from<=clock_timestamp() and (g.effective_until is null or g.effective_until>clock_timestamp())))
 end
$$;

create function factact_private.affiliated_person_scope_lock(t uuid,s uuid,c uuid,r uuid,o uuid)
returns boolean language plpgsql set search_path=pg_catalog as $$
begin
 if r is not null then return factact_private.contact_add_lock_context(t,s,c,r,o,null);end if;
 perform pg_advisory_xact_lock(hashtextextended('factact:operator-policy:'||t::text||':'||s::text,0));
 perform pg_advisory_xact_lock(hashtextextended('factact:initial-org-import:'||t::text,0));
 perform 1 from factact.tenants ten join factact.services svc on svc.tenant_id=ten.id
  join factact.contract_profiles cp on (cp.tenant_id,cp.service_id)=(svc.tenant_id,svc.id)
  join factact.organizations org on (org.tenant_id,org.id)=(svc.tenant_id,svc.organization_id)
  where (ten.id,svc.id,cp.id,org.id)=(t,s,c,o) and ten.status='ACTIVE' and svc.status='ACTIVE' and org.status='ACTIVE'
   and cp.status='ACTIVE' and cp.effective_from<=clock_timestamp() and (cp.effective_to is null or cp.effective_to>clock_timestamp())
  for share of ten,svc,cp,org;
 return found;
end $$;

revoke all on function factact_private.affiliated_person_scope_authorized(uuid,uuid,uuid,uuid,uuid,uuid,text[]),
 factact_private.affiliated_person_scope_lock(uuid,uuid,uuid,uuid,uuid) from public;

create function factact_private.affiliated_person_propose_scoped(p_session text,p_request uuid,p_service uuid,p_contract uuid,p_org uuid,
 p_name text,p_email text,p_status text,p_distinct boolean,p_source text,p_reason text)
returns uuid language plpgsql set search_path=pg_catalog as $$
declare t uuid;a uuid;c uuid;r uuid;n integer;name_value text;email_value text;prior record;change_id uuid;person_id uuid;at timestamptz;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'person unavailable' using errcode='42501';end if;
 name_value:=btrim(normalize(p_name,NFKC));email_value:=nullif(lower(btrim(p_email)),'');
 if p_request is null or p_service is null or p_org is null
  or length(coalesce(name_value,'')) not between 1 and 200 or p_name ~ '[[:cntrl:]]'
  or (email_value is not null and (length(email_value)>320 or email_value !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or email_value ~ '[[:cntrl:]]'))
  or p_status is null or p_status not in ('JOINING','ACTIVE') or p_distinct is null
  or length(btrim(coalesce(p_source,''))) not between 1 and 200 or p_source ~ '[[:cntrl:]]'
  or length(btrim(coalesce(p_reason,''))) not between 1 and 1000 or p_reason ~ '[[:cntrl:]]'
 then raise exception 'invalid person source' using errcode='22023';end if;
 perform factact.lock_scoped_actor_authority(t,a);
 select count(*)::integer,(array_agg(cp.id))[1],(array_agg(sr.id))[1] into n,c,r
 from factact.contract_profiles cp join factact.service_recipients sr on sr.tenant_id=cp.tenant_id and sr.service_id=cp.service_id
 where cp.tenant_id=t and cp.service_id=p_service and cp.status='ACTIVE' and cp.effective_from<=clock_timestamp()
 and (cp.effective_to is null or cp.effective_to>clock_timestamp()) and sr.recipient_type='ORGANIZATION'
 and sr.recipient_organization_id=p_org and sr.status='ACTIVE';
 if n=0 and p_contract is not null then
  select cp.id into c from factact.contract_profiles cp join factact.services s
   on (s.tenant_id,s.id)=(cp.tenant_id,cp.service_id)
   where (cp.tenant_id,cp.service_id,s.organization_id)=(t,p_service,p_org)
    and cp.status='ACTIVE' and cp.effective_from<=clock_timestamp()
    and (cp.effective_to is null or cp.effective_to>clock_timestamp());
  if found then n:=1;end if;
 end if;
 if n<>1 or (p_contract is not null and c is distinct from p_contract) or not factact_private.affiliated_person_scope_lock(t,p_service,c,r,p_org)
  or not factact_private.affiliated_person_scope_authorized(t,a,p_service,c,r,p_org,array['READ','CREATE'])
 then raise exception 'person unavailable' using errcode='42501';end if;
 select req.*,ch.id as change_id into prior from factact.affiliated_person_add_requests req join factact.changes ch
  on ch.tenant_id=req.tenant_id and ch.affiliated_person_add_request_id=req.id where req.tenant_id=t and req.id=p_request;
 if found then
  if prior.actor_operator_id=a and prior.service_id=p_service and prior.contract_profile_id=c and prior.service_recipient_id is not distinct from r
   and prior.organization_id=p_org and prior.display_name=name_value and prior.email is not distinct from email_value
   and prior.lifecycle_status=p_status and prior.distinct_person_confirmed=p_distinct
   and prior.source_label=btrim(p_source) and prior.reason=btrim(p_reason) then return prior.change_id;end if;
  raise exception 'person retry conflict' using errcode='23505';
 end if;
 perform factact_private.affiliated_person_check_distinct(t,p_org,name_value,p_distinct);
 at:=clock_timestamp();change_id:=gen_random_uuid();person_id:=gen_random_uuid();
 insert into factact.affiliated_person_add_requests(id,tenant_id,service_id,contract_profile_id,service_recipient_id,
  actor_operator_id,organization_id,target_person_id,display_name,email,lifecycle_status,distinct_person_confirmed,source_label,reason,created_at)
 values(p_request,t,p_service,c,r,a,p_org,person_id,name_value,email_value,p_status,p_distinct,btrim(p_source),btrim(p_reason),at);
 insert into factact.changes(id,tenant_id,change_type,change_kind,status,subject_type,proposed_effect_json,created_at,
  proposed_by_operator_id,affiliated_person_add_request_id,new_person_subject_id)
 values(change_id,t,'KNOWLEDGE_STATE_CHANGE','AFFILIATED_PERSON_ADDITION','PROPOSED','PERSON',
  jsonb_build_object('requestId',p_request,'organizationId',p_org,'personId',person_id),at,a,p_request,person_id);
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'AFFILIATED_PERSON_CHANGE',change_id,'AFFILIATED_PERSON_PROPOSED',a,jsonb_build_object('requestId',p_request));
 return change_id;
end $$;

revoke all on function factact_private.affiliated_person_propose_scoped(
 text,uuid,uuid,uuid,uuid,text,text,text,boolean,text,text) from public;
create or replace function factact.affiliated_person_propose_session(
 p_session text,p_request uuid,p_service uuid,p_org uuid,p_name text,p_email text,p_status text,p_distinct boolean,p_source text,p_reason text
) returns uuid language sql security definer set search_path=pg_catalog as $$
 select factact_private.affiliated_person_propose_scoped(p_session,p_request,p_service,null,p_org,
  p_name,p_email,p_status,p_distinct,p_source,p_reason)
$$;


create or replace function factact.affiliated_person_confirm_session(p_session text,p_change uuid,p_summary text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;src record;v_actor uuid;st text;reviewer uuid;at timestamptz;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'person unavailable' using errcode='42501';end if;
 if p_change is null or length(btrim(coalesce(p_summary,''))) not between 1 and 1000 or p_summary ~ '[[:cntrl:]]'
 then raise exception 'invalid review' using errcode='22023';end if;
 select req.* into src from factact.affiliated_person_add_requests req join factact.changes ch
  on ch.tenant_id=req.tenant_id and ch.affiliated_person_add_request_id=req.id where req.tenant_id=t and ch.id=p_change;
 if not found or a=src.actor_operator_id then raise exception 'person unavailable' using errcode='42501';end if;
 for v_actor in select x from unnest(array[a,src.actor_operator_id]) x order by x loop
  perform factact.lock_scoped_actor_authority(t,v_actor);
 end loop;
 if not factact_private.affiliated_person_scope_lock(t,src.service_id,src.contract_profile_id,src.service_recipient_id,src.organization_id)
  or not factact_private.affiliated_person_scope_authorized(t,a,src.service_id,src.contract_profile_id,src.service_recipient_id,src.organization_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.affiliated_person_scope_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,src.service_recipient_id,src.organization_id,array['READ','CREATE'])
 then raise exception 'person unavailable' using errcode='42501';end if;
 select status,committed_by_operator_id into st,reviewer from factact.changes where tenant_id=t and id=p_change for update;
 if st='COMMITTED' and reviewer=a then
  if exists(select 1 from factact.changes where tenant_id=t and id=p_change and verification_summary=btrim(p_summary)) then return p_change;end if;
  raise exception 'person retry conflict' using errcode='23505';
 end if;
 if st is distinct from 'PROPOSED' then raise exception 'person unavailable' using errcode='42501';end if;
 perform factact_private.affiliated_person_check_distinct(t,src.organization_id,src.display_name,src.distinct_person_confirmed);
 at:=clock_timestamp();
 update factact.changes set status='VERIFIED',verification_summary=btrim(p_summary),verified_by_operator_id=a,verified_at=at
 where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'AFFILIATED_PERSON_CHANGE',p_change,'AFFILIATED_PERSON_VERIFIED',a,jsonb_build_object('requestId',src.id));
 insert into factact.people(id,tenant_id,organization_id,display_name,email,lifecycle_status)
 values(src.target_person_id,t,src.organization_id,src.display_name,src.email,src.lifecycle_status);
 if not factact_private.affiliated_person_scope_authorized(t,a,src.service_id,src.contract_profile_id,src.service_recipient_id,src.organization_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.affiliated_person_scope_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,src.service_recipient_id,src.organization_id,array['READ','CREATE'])
  or not exists(select 1 from factact_private.read_session(p_session) ss where ss.tenant_id=t and ss.operator_id=a)
 then raise exception 'person authority changed' using errcode='42501';end if;
 update factact.changes set status='COMMITTED',committed_by_operator_id=a,committed_at=clock_timestamp() where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'AFFILIATED_PERSON_CHANGE',p_change,'AFFILIATED_PERSON_COMMITTED',a,jsonb_build_object('requestId',src.id,'personId',src.target_person_id));
 return p_change;
end $$;

create or replace function factact.affiliated_person_queue_session(p_session text,p_service uuid,p_org uuid,p_mode text,p_limit integer,p_after uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;c uuid;r uuid;n integer;can_propose boolean;can_review boolean;result jsonb;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'person unavailable' using errcode='42501';end if;
 if p_service is null or p_org is null or p_mode is null or p_mode not in ('OWN','REVIEW')
  or p_limit is null or p_limit not between 1 and 20 then raise exception 'invalid queue' using errcode='22023';end if;
 select count(*)::integer,(array_agg(cp.id))[1],(array_agg(sr.id))[1] into n,c,r
 from factact.contract_profiles cp join factact.service_recipients sr on sr.tenant_id=cp.tenant_id and sr.service_id=cp.service_id
 where cp.tenant_id=t and cp.service_id=p_service and cp.status='ACTIVE' and cp.effective_from<=clock_timestamp()
  and (cp.effective_to is null or cp.effective_to>clock_timestamp()) and sr.recipient_type='ORGANIZATION'
  and sr.recipient_organization_id=p_org and sr.status='ACTIVE';
 if n=0 then
  select cp.id into c from factact.contract_profiles cp join factact.services s
   on (s.tenant_id,s.id)=(cp.tenant_id,cp.service_id)
   where (cp.tenant_id,cp.service_id,s.organization_id)=(t,p_service,p_org)
    and cp.status='ACTIVE' and cp.effective_from<=clock_timestamp()
    and (cp.effective_to is null or cp.effective_to>clock_timestamp());
  if found then n:=1;end if;
 end if;
 if n<>1 then raise exception 'person unavailable' using errcode='42501';end if;
 can_propose:=factact_private.affiliated_person_scope_authorized(t,a,p_service,c,r,p_org,array['READ','CREATE']);
 can_review:=factact_private.affiliated_person_scope_authorized(t,a,p_service,c,r,p_org,array['READ','REVIEW','APPROVE']);
 if not coalesce(can_propose,false) and not coalesce(can_review,false) then raise exception 'person unavailable' using errcode='42501';end if;
 with eligible as (
  select ch.id as change_id,ch.status,req.target_person_id,req.display_name,req.email,req.lifecycle_status,
   req.distinct_person_confirmed,req.source_label,req.reason,req.created_at
  from factact.affiliated_person_add_requests req join factact.changes ch
   on ch.tenant_id=req.tenant_id and ch.affiliated_person_add_request_id=req.id
  where req.tenant_id=t and req.service_id=p_service and req.contract_profile_id=c
   and (req.service_recipient_id is not distinct from r) and req.organization_id=p_org and (p_after is null or ch.id>p_after)
   and ((p_mode='OWN' and can_propose and req.actor_operator_id=a)
    or (p_mode='REVIEW' and can_review and req.actor_operator_id<>a and ch.status='PROPOSED'
     and factact_private.affiliated_person_scope_authorized(t,req.actor_operator_id,p_service,c,r,p_org,array['READ','CREATE'])))
  order by ch.id limit p_limit+1
 ), page as (select * from eligible order by change_id limit p_limit)
 select jsonb_build_object('canPropose',can_propose,'canReview',can_review,
  'items',coalesce((select jsonb_agg(jsonb_build_object('changeId',change_id,'status',status,'personId',case when status='COMMITTED' then target_person_id end,
   'displayName',display_name,'email',email,'lifecycleStatus',lifecycle_status,'distinctPersonConfirmed',distinct_person_confirmed,'sourceLabel',source_label,'reason',reason,'createdAt',created_at)
   order by change_id) from page),'[]'::jsonb),
  'nextCursor',case when (select count(*) from eligible)>p_limit then (select change_id from page order by change_id desc limit 1) end)
 into result;
 return result;
end $$;
create function factact.affiliated_person_propose_for_contract_session(
 p_session text,p_request uuid,p_service uuid,p_contract uuid,p_org uuid,
 p_name text,p_email text,p_status text,p_distinct boolean,p_source text,p_reason text
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare change_id uuid;
begin
 if p_contract is null then raise exception 'explicit contract required' using errcode='22023'; end if;
 change_id:=factact_private.affiliated_person_propose_scoped(p_session,p_request,p_service,p_contract,p_org,
  p_name,p_email,p_status,p_distinct,p_source,p_reason);
 if not exists(select 1 from factact.affiliated_person_add_requests src
  join factact.changes ch on (ch.tenant_id,ch.affiliated_person_add_request_id)=(src.tenant_id,src.id)
  where src.tenant_id=factact.current_tenant_id() and ch.id=change_id
   and (src.service_id,src.contract_profile_id,src.organization_id)=(p_service,p_contract,p_org)) then
  raise exception 'person contract unavailable' using errcode='42501';
 end if;
 return change_id;
end $$;
revoke all on function factact.affiliated_person_propose_for_contract_session(
 text,uuid,uuid,uuid,uuid,text,text,text,boolean,text,text) from public;
grant execute on function factact.affiliated_person_propose_for_contract_session(
 text,uuid,uuid,uuid,uuid,text,text,text,boolean,text,text) to factact_runtime;

reset role;
revoke create on schema factact,factact_private from factact_contact_executor;
do $$
begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set false, inherit false',current_user);
 else
  execute format('revoke factact_contact_executor from %I granted by %I',current_user,current_user);
 end if;
end $$;
commit;
