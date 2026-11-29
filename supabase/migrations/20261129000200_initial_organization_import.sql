-- A3b-1: bounded Organization initial-information adoption.
-- Draft; no API/UI activation, no seeded Grant or production migration.
begin;
create table factact.initial_organization_import_requests (
 id uuid primary key,tenant_id uuid not null,service_id uuid not null,contract_profile_id uuid not null,
 actor_operator_id uuid not null,target_organization_id uuid not null,
 decision text not null check(decision in ('NEW','REUSE')),
 source_label text not null check(length(btrim(source_label)) between 1 and 200),
 source_row integer not null check(source_row between 2 and 5001),
 source_name text not null check(length(btrim(source_name)) between 1 and 200),
 source_phone text,normalized_phone text,add_phone boolean not null,
 enroll_new boolean not null,reason text not null check(length(btrim(reason)) between 1 and 1000),
 source_claim_sha256 text not null check(source_claim_sha256 ~ '^[0-9a-f]{64}$'),
 expected_existing_name text,created_at timestamptz not null,
 unique(tenant_id,id),unique(tenant_id,id,target_organization_id,actor_operator_id),
 foreign key(tenant_id,service_id) references factact.services(tenant_id,id),
 foreign key(tenant_id,contract_profile_id,service_id) references factact.contract_profiles(tenant_id,id,service_id),
 foreign key(tenant_id,actor_operator_id) references factact.operators(tenant_id,id),
 check((source_phone is null)=(normalized_phone is null)),
 check(source_phone is null or length(source_phone) between 1 and 80),
 check(normalized_phone is null or normalized_phone ~ '^0[1-9][0-9]{8,9}$'),
 check(not add_phone or normalized_phone is not null),
 check((decision='NEW' and enroll_new and expected_existing_name is null)
    or (decision='REUSE' and not enroll_new and expected_existing_name is not null))
);
alter table factact.initial_organization_import_requests enable row level security;
alter table factact.initial_organization_import_requests force row level security;
revoke all on factact.initial_organization_import_requests from public,factact_runtime;

-- Extend the existing Change source union. Preserve each earlier branch and
-- existing Person FK. A proposed Organization need not already exist.
alter table factact.changes add column initial_organization_import_request_id uuid,
 add column import_organization_subject_id uuid;
alter table factact.changes drop constraint changes_change_kind_check,
 drop constraint changes_subject_type_check,drop constraint changes_exactly_one_source_check;
alter table factact.changes
 add constraint changes_change_kind_check check(change_kind in
  ('PRIMARY_DEVICE_ASSIGNMENT','PERSON_DISPLAY_NAME_CORRECTION','DEVICE_INITIAL_INFORMATION',
   'DEVICE_INFORMATION_CORRECTION','DEVICE_FIELD_VERIFICATION','ORGANIZATION_INITIAL_INFORMATION')),
 add constraint changes_subject_type_check check(subject_type in ('PERSON','DEVICE','ORGANIZATION')),
 add constraint changes_exactly_one_source_check check(
  ((initial_organization_import_request_id is null and import_organization_subject_id is null) and (
    (work_id is not null and action_id is not null and device_change_request_id is null and device_subject_id is null
      and registry_edit_request_id is null and subject_type='PERSON' and subject_id is not null
      and change_type='REALITY_CHANGE' and change_kind='PRIMARY_DEVICE_ASSIGNMENT')
    or (work_id is null and action_id is null and registry_edit_request_id is not null
      and device_change_request_id is null and device_subject_id is null and subject_type='PERSON' and subject_id is not null
      and proposed_by_operator_id is not null and change_type='KNOWLEDGE_STATE_CHANGE' and change_kind='PERSON_DISPLAY_NAME_CORRECTION')
    or (work_id is null and action_id is null and device_change_request_id is not null and device_subject_id is not null
      and registry_edit_request_id is null and subject_type='DEVICE' and subject_id is null
      and proposed_by_operator_id is not null and change_type='KNOWLEDGE_STATE_CHANGE'
      and change_kind in ('DEVICE_INITIAL_INFORMATION','DEVICE_INFORMATION_CORRECTION','DEVICE_FIELD_VERIFICATION'))))
  or (initial_organization_import_request_id is not null and import_organization_subject_id is not null
    and work_id is null and action_id is null and subject_id is null
    and registry_edit_request_id is null and device_change_request_id is null and device_subject_id is null
    and subject_type='ORGANIZATION' and change_type='KNOWLEDGE_STATE_CHANGE'
    and change_kind='ORGANIZATION_INITIAL_INFORMATION' and proposed_by_operator_id is not null)),
 add constraint initial_org_import_change_source_fk foreign key
  (tenant_id,initial_organization_import_request_id,import_organization_subject_id,proposed_by_operator_id)
  references factact.initial_organization_import_requests(tenant_id,id,target_organization_id,actor_operator_id),
 add constraint initial_org_import_change_unique unique(tenant_id,initial_organization_import_request_id),
 add constraint initial_org_import_two_actor_check check(initial_organization_import_request_id is null or
  ((verified_by_operator_id is null or verified_by_operator_id<>proposed_by_operator_id)
   and (committed_by_operator_id is null or committed_by_operator_id<>proposed_by_operator_id)
   and (status<>'COMMITTED' or (verified_by_operator_id is not null and committed_by_operator_id is not null))));
create policy initial_org_import_runtime_select_deny on factact.changes as restrictive for select to factact_runtime
 using(initial_organization_import_request_id is null and import_organization_subject_id is null);
create policy initial_org_import_runtime_insert_deny on factact.changes as restrictive for insert to factact_runtime
 with check(initial_organization_import_request_id is null and import_organization_subject_id is null);
create policy initial_org_import_runtime_update_deny on factact.changes as restrictive for update to factact_runtime
 using(initial_organization_import_request_id is null and import_organization_subject_id is null)
 with check(initial_organization_import_request_id is null and import_organization_subject_id is null);

create role factact_initial_import_executor nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_initial_import_executor to %I with admin true, set true, inherit false',current_user);
 else execute format('grant factact_initial_import_executor to %I with set true, inherit false',current_user);
 end if;
end $$;
grant usage on schema factact,factact_private to factact_initial_import_executor;
grant create on schema factact,factact_private to factact_initial_import_executor;
grant execute on function factact.current_tenant_id(),factact.lock_scoped_actor_authority(uuid,uuid),
 factact_private.read_session(text) to factact_initial_import_executor;
grant select on factact.tenants,factact.operators,factact.organizations,factact.services,
 factact.contract_profiles,factact.service_recipients,factact.scoped_actor_grants,
 factact.contact_points,factact.initial_organization_import_requests,factact.changes to factact_initial_import_executor;
grant select(tenant_id,service_id) on factact_private.operator_policy_activation_events to factact_initial_import_executor;
grant insert on factact.organizations,factact.service_recipients,factact.contact_points,
 factact.initial_organization_import_requests,factact.changes,factact.audit_events to factact_initial_import_executor;
grant update(status,verification_summary,verified_by_operator_id,verified_at,committed_by_operator_id,committed_at)
 on factact.changes to factact_initial_import_executor;
-- Bookkeeping-only row-lock privileges, no existing business value update.
grant update(updated_at) on factact.tenants,factact.organizations,factact.services to factact_initial_import_executor;
grant update(created_at) on factact.contract_profiles,factact.service_recipients to factact_initial_import_executor;
grant usage on sequence factact.audit_events_sequence_seq to factact_initial_import_executor;
do $$ declare t text; begin
 foreach t in array array['operators','organizations','services','contract_profiles','service_recipients','scoped_actor_grants',
  'contact_points','initial_organization_import_requests','changes','audit_events'] loop
  execute format('create policy initial_import_executor_tenant on factact.%I for all to factact_initial_import_executor
   using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id())',t);
 end loop;
end $$;
create policy initial_import_executor_tenant on factact.tenants for all to factact_initial_import_executor
 using(id=factact.current_tenant_id()) with check(id=factact.current_tenant_id());
set local role factact_initial_import_executor;

create function factact_private.initial_import_name_key(p_name text) returns text
language sql immutable strict set search_path=pg_catalog as $$
 select regexp_replace(regexp_replace(lower(normalize(p_name,NFKC)),'[[:space:]・]','','g'),
 '^(株式会社|有限会社|合同会社|合資会社|合名会社|一般社団法人|一般財団法人|公益社団法人|公益財団法人|\(株\)|\(有\)|\(合\))|(株式会社|有限会社|合同会社|合資会社|合名会社|一般社団法人|一般財団法人|公益社団法人|公益財団法人|\(株\)|\(有\)|\(合\))$','','g')
$$;
create function factact_private.initial_import_authorized(p_tenant uuid,p_actor uuid,p_service uuid,p_contract uuid,p_ops text[])
returns boolean language sql volatile set search_path=pg_catalog as $$
 select p_tenant=factact.current_tenant_id()
  and exists(select 1 from factact.operators a join factact.tenants t on t.id=a.tenant_id
   where a.tenant_id=p_tenant and a.id=p_actor and a.status='ACTIVE'
    and a.read_authority_mode='SCOPED' and not a.request_portal_only and t.status='ACTIVE')
  and exists(select 1 from factact.services s join factact.contract_profiles c
   on c.tenant_id=s.tenant_id and c.service_id=s.id
   where s.tenant_id=p_tenant and s.id=p_service and s.status='ACTIVE' and c.id=p_contract
    and c.status='ACTIVE' and c.effective_from<=clock_timestamp()
    and (c.effective_to is null or c.effective_to>clock_timestamp()))
  and (select count(*) from factact.contract_profiles c where c.tenant_id=p_tenant and c.service_id=p_service
    and c.status='ACTIVE' and c.effective_from<=clock_timestamp()
    and (c.effective_to is null or c.effective_to>clock_timestamp()))=1
  -- No approved import category for services that have ever activated policy.
  and not exists(select 1 from factact_private.operator_policy_activation_events e where e.tenant_id=p_tenant and e.service_id=p_service)
  and not exists(select 1 from unnest(p_ops) op where not exists(
   select 1 from factact.scoped_actor_grants g where g.tenant_id=p_tenant and g.actor_operator_id=p_actor
    and g.service_id=p_service and g.contract_profile_id=p_contract and g.scope_kind='SERVICE'
    and g.object_kind='REGISTRY' and op=any(g.operations) and g.status='ACTIVE'
    and g.effective_from<=clock_timestamp() and (g.effective_until is null or g.effective_until>clock_timestamp())))
$$;
create function factact_private.initial_import_lock_context(p_tenant uuid,p_service uuid,p_contract uuid)
returns void language plpgsql set search_path=pg_catalog as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('factact:operator-policy:'||p_tenant::text||':'||p_service::text,0));
 perform pg_advisory_xact_lock(hashtextextended('factact:initial-org-import:'||p_tenant::text,0));
 perform 1 from factact.tenants where id=p_tenant for share;
 perform 1 from factact.services where tenant_id=p_tenant and id=p_service for share;
 perform 1 from factact.contract_profiles where tenant_id=p_tenant and service_id=p_service and id=p_contract for share;
end $$;

-- One source row per command; server session, never a client-selected Actor.
create function factact.initial_org_import_propose_session(p_session text,p_request uuid,p_service uuid,
 p_existing uuid,p_source_label text,p_row integer,p_name text,p_phone text,p_add_phone boolean,p_enroll_new boolean,p_reason text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;c uuid;target uuid;previous_name text;phone text;claim_hash text;existing record;change_id uuid;at timestamptz;
begin
 select s.tenant_id,s.operator_id into t,a from factact_private.read_session(p_session) s;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'initial import unavailable' using errcode='42501';end if;
 if p_request is null or p_service is null or p_row is null or p_row not between 2 and 5001
  or p_name is null or length(btrim(p_name)) not between 1 and 200 or p_name ~ '[[:cntrl:]]'
  or length(factact_private.initial_import_name_key(p_name))=0
  or p_source_label is null or length(btrim(p_source_label)) not between 1 and 200 or p_source_label ~ '[[:cntrl:]]'
  or p_reason is null or length(btrim(p_reason)) not between 1 and 1000
  or p_add_phone is null or p_enroll_new is null or p_enroll_new is distinct from (p_existing is null) then
  raise exception 'invalid initial source' using errcode='22023';end if;
 if p_phone is not null then
  if length(btrim(p_phone)) not between 1 and 80 or p_phone ~ '[[:cntrl:]]' then raise exception 'invalid phone' using errcode='22023';end if;
  phone:=translate(normalize(p_phone,NFKC),' ()-‐‑‒–—−','');
  if left(phone,3)='+81' then phone:='0'||substr(phone,4);end if;
  if phone !~ '^0[1-9][0-9]{8,9}$' then raise exception 'invalid phone' using errcode='22023';end if;
 end if;
 if p_add_phone and phone is null then raise exception 'phone required' using errcode='22023';end if;
 perform factact.lock_scoped_actor_authority(t,a);
 select id into c from factact.contract_profiles where tenant_id=t and service_id=p_service and status='ACTIVE'
  and effective_from<=clock_timestamp() and (effective_to is null or effective_to>clock_timestamp()) order by id limit 1;
 if c is null then raise exception 'initial import unavailable' using errcode='42501';end if;
 perform factact_private.initial_import_lock_context(t,p_service,c);
 if not factact_private.initial_import_authorized(t,a,p_service,c,array['READ','CREATE']) then raise exception 'initial import unavailable' using errcode='42501';end if;
 claim_hash:=encode(sha256(convert_to(jsonb_build_object('service',p_service,'existing',p_existing,'source',btrim(p_source_label),
  'row',p_row,'name',btrim(p_name),'phone',p_phone,'addPhone',p_add_phone,'enrollNew',p_enroll_new,'reason',btrim(p_reason))::text,'UTF8')),'hex');
 select r.actor_operator_id,r.contract_profile_id,r.source_claim_sha256,ch.id into existing
  from factact.initial_organization_import_requests r join factact.changes ch
   on ch.tenant_id=r.tenant_id and ch.initial_organization_import_request_id=r.id where r.tenant_id=t and r.id=p_request;
 if found then
  if existing.actor_operator_id=a and existing.contract_profile_id=c and existing.source_claim_sha256=claim_hash then return existing.id;end if;
  raise exception 'initial import retry conflict' using errcode='23505';
 end if;
 if p_existing is not null then
  select o.name into previous_name from factact.organizations o join factact.service_recipients r
   on r.tenant_id=o.tenant_id and r.recipient_organization_id=o.id
   where o.tenant_id=t and o.id=p_existing and o.status='ACTIVE' and r.service_id=p_service
   and r.recipient_type='ORGANIZATION' and r.status='ACTIVE' for share of o,r;
  if not found then raise exception 'initial import target unavailable' using errcode='42501';end if;
  target:=p_existing;
 else
  if exists(select 1 from factact.organizations o where o.tenant_id=t
   and factact_private.initial_import_name_key(o.name)=factact_private.initial_import_name_key(p_name)) then
   raise exception 'initial import requires duplicate review' using errcode='40001';end if;
  target:=gen_random_uuid();
 end if;
 at:=clock_timestamp();change_id:=gen_random_uuid();
 insert into factact.initial_organization_import_requests(id,tenant_id,service_id,contract_profile_id,actor_operator_id,target_organization_id,
  decision,source_label,source_row,source_name,source_phone,normalized_phone,add_phone,enroll_new,reason,source_claim_sha256,expected_existing_name,created_at)
 values(p_request,t,p_service,c,a,target,case when p_existing is null then 'NEW' else 'REUSE' end,btrim(p_source_label),p_row,btrim(p_name),p_phone,
  phone,p_add_phone,p_enroll_new,btrim(p_reason),claim_hash,previous_name,at);
 insert into factact.changes(id,tenant_id,change_type,change_kind,status,subject_type,proposed_effect_json,created_at,
  proposed_by_operator_id,initial_organization_import_request_id,import_organization_subject_id)
 values(change_id,t,'KNOWLEDGE_STATE_CHANGE','ORGANIZATION_INITIAL_INFORMATION','PROPOSED','ORGANIZATION',
  jsonb_build_object('requestId',p_request,'organizationId',target,'enrollNew',p_enroll_new,'addPhone',p_add_phone),at,a,p_request,target);
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'INITIAL_IMPORT_CHANGE',change_id,'INITIAL_IMPORT_PROPOSED',a,jsonb_build_object('requestId',p_request));
 return change_id;
end $$;

create function factact.initial_org_import_confirm_session(p_session text,p_change uuid,p_summary text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;src record;st text;reviewer uuid;recipient uuid;org_name text;at timestamptz;actor_id uuid;
begin
 select s.tenant_id,s.operator_id into t,a from factact_private.read_session(p_session) s;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'initial import unavailable' using errcode='42501';end if;
 if p_change is null or length(btrim(coalesce(p_summary,''))) not between 1 and 1000 then raise exception 'review required' using errcode='22023';end if;
 select r.* into src from factact.initial_organization_import_requests r join factact.changes ch
  on ch.tenant_id=r.tenant_id and ch.initial_organization_import_request_id=r.id where r.tenant_id=t and ch.id=p_change;
 if not found or a=src.actor_operator_id then raise exception 'initial import unavailable' using errcode='42501';end if;
 for actor_id in select x from unnest(array[a,src.actor_operator_id]) x order by x loop
  perform factact.lock_scoped_actor_authority(t,actor_id);
 end loop;
 perform factact_private.initial_import_lock_context(t,src.service_id,src.contract_profile_id);
 if not factact_private.initial_import_authorized(t,a,src.service_id,src.contract_profile_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.initial_import_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,array['READ','CREATE'])
 then raise exception 'initial import unavailable' using errcode='42501';end if;
 select status,committed_by_operator_id into st,reviewer from factact.changes
  where tenant_id=t and id=p_change for update;
 if st='COMMITTED' and reviewer=a then
  if exists(select 1 from factact.changes where tenant_id=t and id=p_change and verification_summary=btrim(p_summary)) then return p_change;end if;
  raise exception 'initial import retry conflict' using errcode='23505';
 end if;
 if st is distinct from 'PROPOSED' then raise exception 'initial import unavailable' using errcode='42501';end if;
 at:=clock_timestamp();
 -- Source adoption is not factual verification of a phone/identity.
 update factact.changes set status='VERIFIED',verification_summary=btrim(p_summary),verified_by_operator_id=a,verified_at=at
  where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'INITIAL_IMPORT_CHANGE',p_change,'INITIAL_IMPORT_VERIFIED',a,jsonb_build_object('requestId',src.id));
 if src.decision='NEW' then
  if exists(select 1 from factact.organizations o where o.tenant_id=t and factact_private.initial_import_name_key(o.name)=factact_private.initial_import_name_key(src.source_name)) then
   raise exception 'initial import requires duplicate review' using errcode='40001';end if;
  insert into factact.organizations(id,tenant_id,name,status) values(src.target_organization_id,t,src.source_name,'ACTIVE');
  insert into factact.service_recipients(id,tenant_id,service_id,recipient_type,recipient_organization_id)
   values(gen_random_uuid(),t,src.service_id,'ORGANIZATION',src.target_organization_id);
 else
  select o.name,r.id into org_name,recipient from factact.organizations o join factact.service_recipients r
   on r.tenant_id=o.tenant_id and r.recipient_organization_id=o.id
   where o.tenant_id=t and o.id=src.target_organization_id and o.status='ACTIVE' and r.service_id=src.service_id
   and r.recipient_type='ORGANIZATION' and r.status='ACTIVE' for share of o,r;
  if not found or org_name is distinct from src.expected_existing_name then raise exception 'initial import target changed' using errcode='40001';end if;
 end if;
 if src.add_phone then
  insert into factact.contact_points(id,tenant_id,organization_id,display_phone,normalized_phone,source,observed_at,verification_state)
   values(gen_random_uuid(),t,src.target_organization_id,src.source_phone,src.normalized_phone,'initial-import:'||src.id::text,src.created_at,'UNVERIFIED')
   on conflict(tenant_id,organization_id,normalized_phone) where organization_id is not null do nothing;
 end if;
 if not factact_private.initial_import_authorized(t,a,src.service_id,src.contract_profile_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.initial_import_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,array['READ','CREATE'])
  or not exists(select 1 from factact_private.read_session(p_session) s where s.tenant_id=t and s.operator_id=a)
 then raise exception 'initial import authority changed' using errcode='42501';end if;
 update factact.changes set status='COMMITTED',committed_by_operator_id=a,committed_at=clock_timestamp()
  where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'INITIAL_IMPORT_CHANGE',p_change,'INITIAL_IMPORT_COMMITTED',a,jsonb_build_object('requestId',src.id,'organizationId',src.target_organization_id));
 return p_change;
end $$;
reset role;

revoke all on function factact_private.initial_import_name_key(text),
 factact_private.initial_import_authorized(uuid,uuid,uuid,uuid,text[]),
 factact_private.initial_import_lock_context(uuid,uuid,uuid),
 factact.initial_org_import_propose_session(text,uuid,uuid,uuid,text,integer,text,text,boolean,boolean,text),
 factact.initial_org_import_confirm_session(text,uuid,text) from public,factact_runtime;
-- The SQL capability is available to the authenticated server adapter only;
-- no HTTP endpoint or browser integration is introduced in this migration.
grant execute on function factact.initial_org_import_propose_session(text,uuid,uuid,uuid,text,integer,text,text,boolean,boolean,text),
 factact.initial_org_import_confirm_session(text,uuid,text) to factact_runtime;
revoke create on schema factact,factact_private from factact_initial_import_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_initial_import_executor to %I with admin true, set false, inherit false',current_user);
 else execute format('revoke factact_initial_import_executor from %I granted by %I',current_user,current_user);
 end if;
end $$;
commit;
