-- Owner-approved initial Service/Contract/Recipient and internal staff management.
-- Reuse the existing verified human Grant approver; no implicit business Authority.
begin;
create role factact_setup_executor nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
do $$
begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_setup_executor to %I with admin true, set true, inherit false',current_user);
  execute format('grant factact_grant_executor to %I with admin true, set true, inherit false',current_user);
 else
  execute format('grant factact_setup_executor to %I with set true, inherit false',current_user);
  execute format('grant factact_grant_executor to %I with set true, inherit false',current_user);
 end if;
end $$;
grant usage on schema factact,factact_private to factact_setup_executor;
grant execute on function factact.current_tenant_id(),factact.lock_scoped_actor_authority(uuid,uuid),
 factact.lock_service_request_context(uuid,uuid,uuid) to factact_setup_executor;
set local role factact_grant_executor;
grant execute on function factact_private.require_scoped_grant_approver(text,uuid) to factact_setup_executor;
reset role;

-- An explicit single-use invitation is separate from authentication and Authority.
create table factact_private.internal_operator_invitations(
 id uuid primary key,tenant_id uuid not null references factact.tenants(id),
 email text not null check(email=lower(email) and length(email)<=254 and email ~ '^[^[:space:]@,;<>]+@atlib[.]jp$'),
 display_name text not null check(length(btrim(display_name)) between 1 and 500),
 invited_by uuid not null,expires_at timestamptz not null,
 status text not null check(status in('INVITED','CLAIMED','CANCELLED')),
 created_at timestamptz not null default clock_timestamp(),
 foreign key(tenant_id,invited_by) references factact.operators(tenant_id,id)
);
create unique index internal_operator_invite_pending_email
 on factact_private.internal_operator_invitations(email) where status='INVITED';
grant select,insert on factact_private.internal_operator_invitations to factact_setup_executor;
grant update(status) on factact_private.internal_operator_invitations to factact_setup_executor;
grant select(issuer,subject,approved_email,status) on factact_private.scoped_grant_approvers to factact_setup_executor;
grant select(id,status) on factact.tenants to factact_setup_executor;
grant select(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only),
 insert(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only),
 update(status) on factact.operators to factact_setup_executor;
grant select(tenant_id,operator_id) on factact.operator_roles to factact_setup_executor;
grant select(issuer,subject,tenant_id,operator_id,status),insert(issuer,subject,tenant_id,operator_id,status,is_login_default)
 on factact_private.operator_identities to factact_setup_executor;
grant select(id,tenant_id,name,status),insert(id,tenant_id,name,status) on factact.organizations to factact_setup_executor;
grant select(id,tenant_id,organization_id,name,status),insert(id,tenant_id,organization_id,service_model_code,name,status)
 on factact.services to factact_setup_executor;
grant select(id,tenant_id,service_id,version,status,effective_from,effective_to,configuration_json),
 insert(id,tenant_id,service_id,version,effective_from,status,configuration_json)
 on factact.contract_profiles to factact_setup_executor;
grant select(id,tenant_id,service_id,recipient_type,recipient_organization_id,status),
 insert(id,tenant_id,service_id,recipient_type,recipient_id,recipient_organization_id)
 on factact.service_recipients to factact_setup_executor;
grant select(id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,service_recipient_id,work_id,
 object_kind,operations,status,effective_from,effective_until) on factact.scoped_actor_grants to factact_setup_executor;
grant select,insert on factact.service_request_channels,factact.service_request_participants to factact_setup_executor;
grant update(enabled,can_create,can_read,can_respond) on factact.service_request_participants to factact_setup_executor;
grant select(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json),
 insert(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
 on factact.audit_events to factact_setup_executor;

create policy setup_executor_tenant on factact.tenants for select to factact_setup_executor
 using(id=factact.current_tenant_id());
do $$
declare n text;
begin
 foreach n in array array['operators','operator_roles','organizations','services','contract_profiles',
 'service_recipients','scoped_actor_grants','service_request_channels','service_request_participants','audit_events'] loop
  execute format('create policy setup_executor_tenant on factact.%I to factact_setup_executor using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id())',n);
 end loop;
end $$;

-- Administrative metadata only; never expose Work content or bypass business reads.
create function factact_private.setup_admin_overview(p_session text,p_tenant uuid,p_service uuid,p_org_query text)
 returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid;
begin
 a:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 return jsonb_build_object('approverId',a,
 'organizations',coalesce((select jsonb_agg(to_jsonb(x) order by x.name,x.id) from (
  select id,name from factact.organizations where tenant_id=p_tenant and status='ACTIVE'
   and name ilike '%'||coalesce(p_org_query,'')||'%' order by name,id limit 200)x),'[]'::jsonb),
 'services',coalesce((select jsonb_agg(to_jsonb(x) order by x.name,x.id) from (
  select id,name,organization_id as "organizationId",status from factact.services where tenant_id=p_tenant order by name,id)x),'[]'::jsonb),
 'actors',coalesce((select jsonb_agg(to_jsonb(x) order by x.name,x.id) from (
  select o.id,o.display_name as name,o.email,o.status,
   (o.read_authority_mode='SCOPED' and not exists(select 1 from factact.operator_roles r
      where (r.tenant_id,r.operator_id)=(o.tenant_id,o.id)) and o.id<>a) as "canStop"
  from factact.operators o where o.tenant_id=p_tenant and not o.request_portal_only
  and exists(select 1 from factact_private.operator_identities i
   where (i.tenant_id,i.operator_id)=(o.tenant_id,o.id) and i.issuer='https://accounts.google.com' and i.status='ACTIVE'))x),'[]'::jsonb),
 'invitations',coalesce((select jsonb_agg(to_jsonb(x) order by x.email) from (
  select id,email,display_name as name,expires_at as "expiresAt" from factact_private.internal_operator_invitations
  where tenant_id=p_tenant and status='INVITED')x),'[]'::jsonb),
 'contracts',coalesce((select jsonb_agg(to_jsonb(x) order by x.version desc) from (
  select id,version,status,effective_from as "effectiveFrom",effective_to as "effectiveTo",
   (status='ACTIVE' and effective_from<=now() and (effective_to is null or effective_to>now())) as effective
  from factact.contract_profiles where tenant_id=p_tenant and service_id=p_service)x),'[]'::jsonb),
 'recipients',coalesce((select jsonb_agg(to_jsonb(x) order by x.name,x.id) from (
  select r.id,o.name from factact.service_recipients r join factact.organizations o
   on (o.tenant_id,o.id)=(r.tenant_id,r.recipient_organization_id)
  where r.tenant_id=p_tenant and r.service_id=p_service and r.status='ACTIVE' and o.status='ACTIVE'
    and r.recipient_type='ORGANIZATION')x),'[]'::jsonb),
 'grants',coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from (
  select id,actor_operator_id as "actorId",contract_profile_id as "contractId",
   scope_kind as scope,service_recipient_id as "recipientId",work_id as "workId",
   object_kind as object,operations,status,effective_from as "effectiveFrom",effective_until as "effectiveUntil"
   from factact.scoped_actor_grants where tenant_id=p_tenant and service_id=p_service)x),'[]'::jsonb),
 'channels',coalesce((select jsonb_agg(jsonb_build_object('contractId',contract_profile_id,'providerId',provider_party_id,'partnerId',partner_party_id,'enabled',enabled))
  from factact.service_request_channels where tenant_id=p_tenant and service_id=p_service),'[]'::jsonb),
 'participants',coalesce((select jsonb_agg(jsonb_build_object('contractId',contract_profile_id,'actorId',actor_operator_id,
 'role',party_role,'enabled',enabled,'read',can_read,'create',can_create,'respond',can_respond))
  from factact.service_request_participants where tenant_id=p_tenant and service_id=p_service),'[]'::jsonb));
end $$;

-- Initial helpdesk configuration only. No generic contract JSON editor or
-- change to existing version history. Explicitly record the approved PC scope.
create function factact_private.setup_create_service(p_session text,p_tenant uuid,p_service uuid,p_contract uuid,
 p_org uuid,p_new_org text,p_name text,p_pc_basis text,p_reason text)
 returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; org uuid:=p_org; existing uuid; config jsonb; prior jsonb; payload jsonb;
begin
 a:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 if p_service is null or p_contract is null or p_org is null
  or length(btrim(coalesce(p_name,''))) not between 1 and 200
  or length(btrim(coalesce(p_pc_basis,''))) not between 1 and 1000
  or length(btrim(coalesce(p_reason,''))) not between 1 and 1000
  or (p_new_org is not null and length(btrim(p_new_org)) not between 1 and 200)
 then raise exception 'invalid initial service' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('factact:setup:'||p_tenant::text,0));
 config:=jsonb_build_object('support',jsonb_build_object('enabled',true,'executeRoles',jsonb_build_array('OPERATOR')),
  'requirements',jsonb_build_object('COMPANY_PC',jsonb_build_object('policy','NOT_APPLICABLE','basis',btrim(p_pc_basis))),
  'deviceAssignment',jsonb_build_object('executeRoles',jsonb_build_array('OPERATOR'),'reviewRoles',jsonb_build_array('REVIEWER'),'allowSelfReview',false));
 payload:=jsonb_build_object('contractId',p_contract,'inputOrganizationId',p_org,'newOrganization',p_new_org,
  'name',btrim(p_name),'configuration',config,'reason',btrim(p_reason));
 select metadata_json into prior from factact.audit_events where tenant_id=p_tenant and id=p_service
  and event_type='SERVICE_INITIAL_SETUP' and actor_operator_id=a;
 if found then
  if prior=payload then return p_service; end if;
  raise exception 'service setup request conflict' using errcode='23505';
 end if;
 if p_new_org is not null then
  if exists(select 1 from factact.organizations where tenant_id=p_tenant and lower(btrim(name))=lower(btrim(p_new_org)))
   then raise exception 'reuse existing contract organization' using errcode='23505'; end if;
  insert into factact.organizations(id,tenant_id,name,status) values(org,p_tenant,btrim(p_new_org),'ACTIVE');
  insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
   values(gen_random_uuid(),p_tenant,'ORGANIZATION',org,'CONTRACT_PARTY_REGISTERED',a,clock_timestamp(),jsonb_build_object('reason',btrim(p_reason)));
 end if;
 if not exists(select 1 from factact.organizations where tenant_id=p_tenant and id=org and status='ACTIVE')
 then raise exception 'contract party unavailable' using errcode='42501'; end if;
 select id into existing from factact.services where tenant_id=p_tenant and organization_id=org and lower(btrim(name))=lower(btrim(p_name)) limit 1;
 if existing is not null then raise exception 'reuse existing service' using errcode='23505'; end if;
 insert into factact.services(id,tenant_id,organization_id,service_model_code,name,status)
 values(p_service,p_tenant,org,'JOSYS_KAIZEN',btrim(p_name),'ACTIVE');
 insert into factact.contract_profiles(id,tenant_id,service_id,version,effective_from,status,configuration_json)
 values(p_contract,p_tenant,p_service,1,clock_timestamp(),'ACTIVE',config);
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
 values(p_service,p_tenant,'SERVICE',p_service,'SERVICE_INITIAL_SETUP',a,clock_timestamp(),payload);
 return p_service;
end $$;

-- Only explicitly confirmed contractual parties, not a parallel customer master.
create function factact_private.setup_register_party(p_session text,p_tenant uuid,p_id uuid,p_name text,p_reason text)
 returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid;
begin
 a:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 if p_id is null or length(btrim(coalesce(p_name,''))) not between 1 and 200
  or length(btrim(coalesce(p_reason,''))) not between 1 and 1000
 then raise exception 'invalid contractual party' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('factact:setup:'||p_tenant::text,0));
 if exists(select 1 from factact.organizations where tenant_id=p_tenant and lower(btrim(name))=lower(btrim(p_name)))
 then raise exception 'reuse existing contract organization' using errcode='23505'; end if;
 insert into factact.organizations(id,tenant_id,name,status) values(p_id,p_tenant,btrim(p_name),'ACTIVE');
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
 values(gen_random_uuid(),p_tenant,'ORGANIZATION',p_id,'CONTRACT_PARTY_REGISTERED',a,clock_timestamp(),jsonb_build_object('reason',btrim(p_reason)));
 return p_id;
end $$;

-- Attach an already-confirmed Organization. New member companies still use
-- the established Registry proposal/review/confirm flow.
create function factact_private.setup_attach_recipient(p_session text,p_tenant uuid,p_service uuid,p_org uuid,p_id uuid,p_reason text)
 returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; r uuid;
begin
 a:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 if p_id is null or length(btrim(coalesce(p_reason,''))) not between 1 and 1000 then raise exception 'invalid recipient' using errcode='22023'; end if;
 if not exists(select 1 from factact.services where tenant_id=p_tenant and id=p_service and status='ACTIVE')
 or not exists(select 1 from factact.organizations where tenant_id=p_tenant and id=p_org and status='ACTIVE')
 then raise exception 'recipient context unavailable' using errcode='42501'; end if;
 insert into factact.service_recipients(id,tenant_id,service_id,recipient_type,recipient_id,recipient_organization_id)
 values(p_id,p_tenant,p_service,'ORGANIZATION',null,p_org)
 on conflict(tenant_id,service_id,recipient_organization_id) where recipient_type='ORGANIZATION' do nothing returning id into r;
 if r is null then
  select id into r from factact.service_recipients where tenant_id=p_tenant and service_id=p_service
   and recipient_type='ORGANIZATION' and recipient_organization_id=p_org and status='ACTIVE';
  if r is null then raise exception 'recipient unavailable' using errcode='42501'; end if;
  return r;
 end if;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
 values(gen_random_uuid(),p_tenant,'SERVICE_RECIPIENT',r,'SERVICE_RECIPIENT_ATTACHED',a,clock_timestamp(),
 jsonb_build_object('serviceId',p_service,'organizationId',p_org,'reason',btrim(p_reason)));
 return r;
end $$;

-- Channel and Provider participant are explicit and independent of SUPPORT Grant.
-- The existing Portal invitation still owns Partner enrollment.
create function factact_private.setup_request_provider(p_session text,p_tenant uuid,p_service uuid,p_contract uuid,
 p_provider uuid,p_actor uuid,p_enable boolean,p_read boolean,p_create boolean,p_respond boolean,p_reason text)
 returns void language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; partner uuid; ch record;
begin
 a:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 if p_enable is null or p_read is null or p_create is null or p_respond is null or (p_respond and not p_read)
 or length(btrim(coalesce(p_reason,''))) not between 1 and 1000 then raise exception 'invalid request settings' using errcode='22023'; end if;
 perform factact.lock_scoped_actor_authority(p_tenant,p_actor);
 perform factact.lock_service_request_context(p_tenant,p_service,p_contract);
 select s.organization_id into partner from factact.services s join factact.contract_profiles c
  on (c.tenant_id,c.service_id)=(s.tenant_id,s.id)
 where s.tenant_id=p_tenant and s.id=p_service and c.id=p_contract and s.status='ACTIVE'
 and c.status='ACTIVE' and c.effective_from<=now() and (c.effective_to is null or c.effective_to>now());
 if partner is null or p_provider=partner or not exists(select 1 from factact.organizations where tenant_id=p_tenant and id=p_provider and status='ACTIVE')
 or not exists(select 1 from factact.organizations where tenant_id=p_tenant and id=partner and status='ACTIVE')
 or not exists(select 1 from factact.operators o join factact_private.operator_identities i on (i.tenant_id,i.operator_id)=(o.tenant_id,o.id)
  where o.tenant_id=p_tenant and o.id=p_actor and o.status='ACTIVE' and not o.request_portal_only and i.issuer='https://accounts.google.com' and i.status='ACTIVE')
 then raise exception 'request context unavailable' using errcode='42501'; end if;
 if p_enable then insert into factact.service_request_channels(tenant_id,service_id,contract_profile_id,provider_party_id,partner_party_id,enabled)
  values(p_tenant,p_service,p_contract,p_provider,partner,true) on conflict do nothing; end if;
 select provider_party_id,partner_party_id,enabled into ch from factact.service_request_channels
  where tenant_id=p_tenant and service_id=p_service and contract_profile_id=p_contract;
 if not found or not ch.enabled or ch.provider_party_id<>p_provider or ch.partner_party_id<>partner
 then raise exception 'existing channel differs' using errcode='42501'; end if;
 insert into factact.service_request_participants(tenant_id,service_id,contract_profile_id,actor_operator_id,party_role,enabled,can_read,can_create,can_respond)
 values(p_tenant,p_service,p_contract,p_actor,'PROVIDER',p_enable,p_read,p_create,p_respond)
 on conflict(tenant_id,service_id,contract_profile_id,actor_operator_id) do update set
 enabled=excluded.enabled,can_read=excluded.can_read,can_create=excluded.can_create,can_respond=excluded.can_respond
 where factact.service_request_participants.party_role='PROVIDER';
 if not found then raise exception 'existing participant differs' using errcode='42501'; end if;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
 values(gen_random_uuid(),p_tenant,'SERVICE',p_service,'SERVICE_REQUEST_PROVIDER_ASSIGNED',a,clock_timestamp(),
 jsonb_build_object('contractId',p_contract,'providerId',p_provider,'actorId',p_actor,'enabled',p_enable,'read',p_read,'create',p_create,'respond',p_respond,'reason',btrim(p_reason)));
end $$;

-- An invitation alone grants neither login nor business authority.
create function factact_private.setup_staff_invite(p_session text,p_tenant uuid,p_id uuid,p_email text,p_name text,p_reason text)
 returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; prior record; e text:=lower(btrim(p_email));
begin
 a:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 if p_id is null or e is null or length(e)>254 or e !~ '^[^[:space:]@,;<>]+@atlib[.]jp$'
 or length(btrim(coalesce(p_name,''))) not between 1 and 500
 or length(btrim(coalesce(p_reason,''))) not between 1 and 1000 then raise exception 'invalid staff invitation' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('factact:staff-email:'||e,0));
 select id,email,display_name,status,tenant_id into prior from factact_private.internal_operator_invitations where id=p_id;
 if found then
  if prior.tenant_id=p_tenant and prior.email=e and prior.display_name=btrim(p_name) then return p_id; end if;
  raise exception 'invitation conflict' using errcode='23505';
 end if;
 if exists(select 1 from factact.operators where tenant_id=p_tenant and lower(email)=e)
 then raise exception 'existing Operator must be reused' using errcode='23505'; end if;
 insert into factact_private.internal_operator_invitations(id,tenant_id,email,display_name,invited_by,expires_at,status)
 values(p_id,p_tenant,e,btrim(p_name),a,clock_timestamp()+interval '24 hours','INVITED');
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
 values(gen_random_uuid(),p_tenant,'OPERATOR_INVITATION',p_id,'INTERNAL_OPERATOR_INVITED',a,clock_timestamp(),jsonb_build_object('reason',btrim(p_reason)));
 return p_id;
end $$;

-- Called ONLY by the existing dedicated OIDC minter after successful signed
-- Google token verification including email_verified and Workspace hd.
-- No re-binding: a previously seen Google subject never claims an invite.
create function factact_private.setup_staff_claim(p_issuer text,p_subject text,p_email text)
 returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare inv factact_private.internal_operator_invitations%rowtype;
begin
 if p_issuer is distinct from 'https://accounts.google.com' or coalesce(length(p_subject),0) not between 1 and 255
 or p_email is null or p_email<>lower(p_email) or p_email !~ '^[^[:space:]@,;<>]+@atlib[.]jp$' then return false; end if;
 perform pg_advisory_xact_lock(hashtextextended('factact:staff-email:'||p_email,0));
 perform pg_advisory_xact_lock(hashtextextended('factact:google-subject:'||p_subject,0));
 select * into inv from factact_private.internal_operator_invitations where email=p_email and status='INVITED';
 if not found or inv.expires_at<=clock_timestamp() then return false; end if;
 perform set_config('factact.tenant_id',inv.tenant_id::text,true);
 if not exists(select 1 from factact.tenants where id=inv.tenant_id and status='ACTIVE')
 or not exists(select 1 from factact.operators o join factact_private.operator_identities i
  on (i.tenant_id,i.operator_id)=(o.tenant_id,o.id)
  join factact_private.scoped_grant_approvers g on (g.issuer,g.subject)=(i.issuer,i.subject)
  where o.tenant_id=inv.tenant_id and o.id=inv.invited_by and o.status='ACTIVE'
   and i.status='ACTIVE' and g.status='ACTIVE' and g.approved_email='yoshihisa.hagisaka@atlib.jp')
 or exists(select 1 from factact_private.operator_identities where issuer=p_issuer and subject=p_subject)
 or exists(select 1 from factact.operators where tenant_id=inv.tenant_id and lower(email)=p_email) then return false; end if;
 insert into factact.operators(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only)
 values(inv.id,inv.tenant_id,p_email,inv.display_name,'ACTIVE','SCOPED',false);
 insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,status,is_login_default)
 values(p_issuer,p_subject,inv.tenant_id,inv.id,'ACTIVE',true);
 update factact_private.internal_operator_invitations set status='CLAIMED' where id=inv.id and status='INVITED';
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
 values(gen_random_uuid(),inv.tenant_id,'OPERATOR',inv.id,'INTERNAL_OPERATOR_REGISTERED',inv.id,clock_timestamp(),
 jsonb_build_object('invitationId',inv.id,'approvedBy',inv.invited_by,'source','VERIFIED_GOOGLE_WORKSPACE','authority','NONE'));
 return true;
end $$;

create function factact_private.setup_staff_stop(p_session text,p_tenant uuid,p_id uuid,p_cancel_invite boolean,p_reason text)
 returns void language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; e text;
begin
 a:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 if p_id is null or p_cancel_invite is null or trim(coalesce(p_reason,''))='' or length(trim(p_reason))>1000
 then raise exception 'invalid stop request' using errcode='22023'; end if;
 if p_cancel_invite then
  select email into e from factact_private.internal_operator_invitations where tenant_id=p_tenant and id=p_id and status='INVITED';
  if not found then raise exception 'invitation unavailable' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('factact:staff-email:'||e,0));
  update factact_private.internal_operator_invitations set status='CANCELLED' where tenant_id=p_tenant and id=p_id and status='INVITED';
 else
  if p_id=a then raise exception 'approver cannot stop self' using errcode='42501'; end if;
  perform factact.lock_scoped_actor_authority(p_tenant,p_id);
  update factact.operators o set status='INACTIVE' where o.tenant_id=p_tenant and o.id=p_id and o.status='ACTIVE'
   and o.read_authority_mode='SCOPED' and not o.request_portal_only
   and not exists(select 1 from factact.operator_roles r where (r.tenant_id,r.operator_id)=(o.tenant_id,o.id))
   and exists(select 1 from factact_private.operator_identities i where (i.tenant_id,i.operator_id)=(o.tenant_id,o.id)
    and i.issuer='https://accounts.google.com' and i.status='ACTIVE');
 end if;
 if not found then raise exception 'staff unavailable' using errcode='42501'; end if;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
 values(gen_random_uuid(),p_tenant,case when p_cancel_invite then 'OPERATOR_INVITATION' else 'OPERATOR' end,p_id,
 case when p_cancel_invite then 'INTERNAL_OPERATOR_INVITE_CANCELLED' else 'INTERNAL_OPERATOR_STOPPED' end,a,clock_timestamp(),jsonb_build_object('reason',trim(p_reason)));
end $$;

-- Exact named RPCs only; no runtime/private-table grants.
grant create on schema factact_private to factact_setup_executor;
do $$
declare f record;
begin
 for f in select p.oid::regprocedure::text as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='factact_private' and p.proname in('setup_admin_overview','setup_create_service','setup_register_party','setup_attach_recipient',
   'setup_request_provider','setup_staff_invite','setup_staff_claim','setup_staff_stop') loop
  execute 'revoke all on function '||f.sig||' from public';
  execute 'alter function '||f.sig||' owner to factact_setup_executor';
 end loop;
end $$;
revoke create on schema factact_private from factact_setup_executor;
set local role factact_setup_executor;
grant execute on function factact_private.setup_admin_overview(text,uuid,uuid,text),
 factact_private.setup_create_service(text,uuid,uuid,uuid,uuid,text,text,text,text),
 factact_private.setup_register_party(text,uuid,uuid,text,text),
 factact_private.setup_attach_recipient(text,uuid,uuid,uuid,uuid,text),
 factact_private.setup_request_provider(text,uuid,uuid,uuid,uuid,uuid,boolean,boolean,boolean,boolean,text),
 factact_private.setup_staff_invite(text,uuid,uuid,text,text,text),
 factact_private.setup_staff_stop(text,uuid,uuid,boolean,text) to factact_runtime;
grant execute on function factact_private.setup_staff_claim(text,text,text) to factact_oidc_session_minter;
reset role;
do $$
begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_setup_executor to %I with admin true, set false, inherit false',current_user);
  execute format('grant factact_grant_executor to %I with admin true, set false, inherit false',current_user);
 else
  execute format('revoke factact_setup_executor from %I granted by %I',current_user,current_user);
  execute format('revoke factact_grant_executor from %I granted by %I',current_user,current_user);
 end if;
end $$;
commit;
