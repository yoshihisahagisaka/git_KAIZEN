-- A3d-2: explicit adoption of the proposer's own previously received affiliation.
-- No tenant-wide search, hidden customer lookup or implicit enrollment.
begin;
alter table factact.initial_organization_import_requests add column source_support_event_id uuid,
 add constraint initial_org_source_event_fk foreign key(tenant_id,source_support_event_id) references factact.support_events(tenant_id,id);
do $$ declare n text; begin
 select conname into strict n from pg_constraint where conrelid='factact.initial_organization_import_requests'::regclass
  and contype='c' and pg_get_constraintdef(oid) like '%enroll_new%' and pg_get_constraintdef(oid) like '%expected_existing_name%';
 execute format('alter table factact.initial_organization_import_requests drop constraint %I',n);
end $$;
alter table factact.initial_organization_import_requests add constraint initial_org_enrollment_shape check(
 (decision='NEW' and enroll_new and expected_existing_name is null and source_support_event_id is null)
 or (decision='REUSE' and expected_existing_name is not null and enroll_new=(source_support_event_id is not null)));
grant select(id,tenant_id,organization_id) on factact.people to factact_initial_import_executor;
grant select(id,tenant_id,service_id,contract_profile_id,service_recipient_id,created_by_operator_id,caller_input_snapshot)
 on factact.support_events to factact_initial_import_executor;
create policy initial_import_executor_tenant on factact.people for select to factact_initial_import_executor using(tenant_id=factact.current_tenant_id());
create policy initial_import_executor_tenant on factact.support_events for select to factact_initial_import_executor using(tenant_id=factact.current_tenant_id());
do $$ begin execute format('grant factact_initial_import_executor to %I with set true, inherit false',current_user);end $$;
grant create on schema factact,factact_private to factact_initial_import_executor;
set local role factact_initial_import_executor;

create function factact_private.initial_import_own_affiliation(p_tenant uuid,p_actor uuid,p_service uuid,p_contract uuid,p_org uuid,p_event uuid)
returns uuid language sql volatile set search_path=pg_catalog as $$
 select e.id from factact.support_events e
 join factact.service_recipients r on r.tenant_id=e.tenant_id and r.id=e.service_recipient_id
  and r.service_id=e.service_id and r.recipient_type='PERSON'
 join factact.people p on p.tenant_id=r.tenant_id and p.id=r.recipient_id
 join factact.organizations o on o.tenant_id=p.tenant_id and o.id=p.organization_id and o.status='ACTIVE'
 where e.tenant_id=p_tenant and p_tenant=factact.current_tenant_id() and e.created_by_operator_id=p_actor
  and e.service_id=p_service and e.contract_profile_id=p_contract and o.id=p_org
  and (p_event is null or e.id=p_event)
  and e.caller_input_snapshot->>'kind'='NEW'
  and e.caller_input_snapshot->>'organizationId'=''
  and e.caller_input_snapshot->>'organizationName'=o.name
  and exists(select 1 from factact.contract_profiles c where c.tenant_id=p_tenant and c.service_id=p_service and c.id=p_contract and c.configuration_json->'support'->>'enabled'='true')
  and exists(select 1 from factact.scoped_actor_grants g where g.tenant_id=p_tenant and g.actor_operator_id=p_actor
   and g.service_id=p_service and g.contract_profile_id=p_contract and g.scope_kind='SERVICE' and g.object_kind='SUPPORT'
   and 'CREATE'=any(g.operations) and g.status='ACTIVE' and g.effective_from<=clock_timestamp()
   and (g.effective_until is null or g.effective_until>clock_timestamp()))
 order by e.id limit 1
$$;
create or replace function factact.initial_org_import_propose_session(p_session text,p_request uuid,p_service uuid,
 p_existing uuid,p_source_label text,p_row integer,p_name text,p_phone text,p_add_phone boolean,p_enroll_new boolean,p_reason text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;c uuid;target uuid;previous_name text;phone text;claim_hash text;existing record;change_id uuid;at timestamptz;source_event uuid;
begin
 select s.tenant_id,s.operator_id into t,a from factact_private.read_session(p_session) s;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'initial import unavailable' using errcode='42501';end if;
 if p_request is null or p_service is null or p_row is null or p_row not between 2 and 5001
  or p_name is null or length(btrim(p_name)) not between 1 and 200 or p_name ~ '[[:cntrl:]]'
  or length(factact_private.initial_import_name_key(p_name))=0
  or p_source_label is null or length(btrim(p_source_label)) not between 1 and 200 or p_source_label ~ '[[:cntrl:]]'
  or p_reason is null or length(btrim(p_reason)) not between 1 and 1000
  or p_add_phone is null or p_enroll_new is null or (p_existing is null and not p_enroll_new) then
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
 select r.actor_operator_id,r.contract_profile_id,r.source_claim_sha256,r.source_support_event_id,ch.id into existing
  from factact.initial_organization_import_requests r join factact.changes ch
   on ch.tenant_id=r.tenant_id and ch.initial_organization_import_request_id=r.id where r.tenant_id=t and r.id=p_request;
 if found then
  if existing.actor_operator_id=a and existing.contract_profile_id=c and existing.source_claim_sha256=claim_hash then
   if existing.source_support_event_id is not null and factact_private.initial_import_own_affiliation(t,a,p_service,c,p_existing,existing.source_support_event_id) is null then raise exception 'initial import target unavailable' using errcode='42501';end if;
   return existing.id;
  end if;
  raise exception 'initial import retry conflict' using errcode='23505';
 end if;
 if p_existing is not null then
  if p_enroll_new then
   source_event:=factact_private.initial_import_own_affiliation(t,a,p_service,c,p_existing,null);
   if source_event is null then raise exception 'initial import target unavailable' using errcode='42501';end if;
   select o.name into previous_name from factact.organizations o where o.tenant_id=t and o.id=p_existing and o.status='ACTIVE' for share;
   if not found or factact_private.initial_import_name_key(previous_name) is distinct from factact_private.initial_import_name_key(p_name)
    or exists(select 1 from factact.service_recipients r where r.tenant_id=t and r.service_id=p_service
     and r.recipient_type='ORGANIZATION' and r.recipient_organization_id=p_existing)
   then raise exception 'initial import target changed' using errcode='40001';end if;
  else
  select o.name into previous_name from factact.organizations o join factact.service_recipients r
   on r.tenant_id=o.tenant_id and r.recipient_organization_id=o.id
   where o.tenant_id=t and o.id=p_existing and o.status='ACTIVE' and r.service_id=p_service
   and r.recipient_type='ORGANIZATION' and r.status='ACTIVE' for share of o,r;
  if not found then raise exception 'initial import target unavailable' using errcode='42501';end if;
  end if;
  target:=p_existing;
 else
  if exists(select 1 from factact.organizations o where o.tenant_id=t
   and factact_private.initial_import_name_key(o.name)=factact_private.initial_import_name_key(p_name)) then
   raise exception 'initial import requires duplicate review' using errcode='40001';end if;
  target:=gen_random_uuid();
 end if;
 at:=clock_timestamp();change_id:=gen_random_uuid();
 insert into factact.initial_organization_import_requests(id,tenant_id,service_id,contract_profile_id,actor_operator_id,target_organization_id,
  decision,source_label,source_row,source_name,source_phone,normalized_phone,add_phone,enroll_new,reason,source_claim_sha256,expected_existing_name,created_at,source_support_event_id)
 values(p_request,t,p_service,c,a,target,case when p_existing is null then 'NEW' else 'REUSE' end,btrim(p_source_label),p_row,btrim(p_name),p_phone,
  phone,p_add_phone,p_enroll_new,btrim(p_reason),claim_hash,previous_name,at,source_event);
 insert into factact.changes(id,tenant_id,change_type,change_kind,status,subject_type,proposed_effect_json,created_at,
  proposed_by_operator_id,initial_organization_import_request_id,import_organization_subject_id)
 values(change_id,t,'KNOWLEDGE_STATE_CHANGE','ORGANIZATION_INITIAL_INFORMATION','PROPOSED','ORGANIZATION',
  jsonb_build_object('requestId',p_request,'organizationId',target,'enrollNew',p_enroll_new,'addPhone',p_add_phone),at,a,p_request,target);
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'INITIAL_IMPORT_CHANGE',change_id,'INITIAL_IMPORT_PROPOSED',a,jsonb_build_object('requestId',p_request));
 return change_id;
end $$;


create or replace function factact.initial_org_import_confirm_session(p_session text,p_change uuid,p_summary text)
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
 if src.source_support_event_id is not null and factact_private.initial_import_own_affiliation(t,src.actor_operator_id,src.service_id,src.contract_profile_id,src.target_organization_id,src.source_support_event_id) is null then raise exception 'initial import target unavailable' using errcode='42501';end if;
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
 elsif src.enroll_new then
  if src.source_support_event_id is null or factact_private.initial_import_own_affiliation(t,src.actor_operator_id,src.service_id,
    src.contract_profile_id,src.target_organization_id,src.source_support_event_id) is null
   then raise exception 'initial import target unavailable' using errcode='42501';end if;
  select o.name into org_name from factact.organizations o where o.tenant_id=t and o.id=src.target_organization_id and o.status='ACTIVE' for share;
  if not found or org_name is distinct from src.expected_existing_name or exists(
   select 1 from factact.service_recipients r where r.tenant_id=t and r.service_id=src.service_id
    and r.recipient_type='ORGANIZATION' and r.recipient_organization_id=src.target_organization_id)
   then raise exception 'initial import target changed' using errcode='40001';end if;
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
  or (src.source_support_event_id is not null and factact_private.initial_import_own_affiliation(t,src.actor_operator_id,src.service_id,
    src.contract_profile_id,src.target_organization_id,src.source_support_event_id) is null)
  or not exists(select 1 from factact_private.read_session(p_session) s where s.tenant_id=t and s.operator_id=a)
 then raise exception 'initial import authority changed' using errcode='42501';end if;
 update factact.changes set status='COMMITTED',committed_by_operator_id=a,committed_at=clock_timestamp()
  where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'INITIAL_IMPORT_CHANGE',p_change,'INITIAL_IMPORT_COMMITTED',a,jsonb_build_object('requestId',src.id,'organizationId',src.target_organization_id));
 return p_change;
end $$;

create or replace function factact.initial_org_import_queue_session(p_session text,p_service uuid,p_mode text,p_limit integer,p_after uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;c uuid;can_propose boolean;can_review boolean;result jsonb;
begin
 select s.tenant_id,s.operator_id into t,a from factact_private.read_session(p_session) s;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'initial import unavailable' using errcode='42501';end if;
 if p_service is null or p_mode is null or p_mode not in ('OWN','REVIEW')
 or p_limit is null or p_limit not between 1 and 20 then raise exception 'invalid import queue' using errcode='22023';end if;
 select id into c from factact.contract_profiles where tenant_id=t and service_id=p_service and status='ACTIVE'
 and effective_from<=clock_timestamp() and (effective_to is null or effective_to>clock_timestamp()) order by id limit 1;
 if c is null then raise exception 'initial import unavailable' using errcode='42501';end if;
 can_propose:=factact_private.initial_import_authorized(t,a,p_service,c,array['READ','CREATE']);
 can_review:=factact_private.initial_import_authorized(t,a,p_service,c,array['READ','REVIEW','APPROVE']);
 if not coalesce(can_propose,false) and not coalesce(can_review,false) then raise exception 'initial import unavailable' using errcode='42501';end if;
 with eligible as (
  select ch.id as change_id,ch.status,r.source_label,r.source_row,r.source_name,r.source_phone,r.decision,
    ch.rejection_reason,r.source_support_event_id,r.expected_existing_name,r.add_phone,r.enroll_new,r.reason,r.created_at,r.target_organization_id
  from factact.initial_organization_import_requests r join factact.changes ch
    on ch.tenant_id=r.tenant_id and ch.initial_organization_import_request_id=r.id
  where r.tenant_id=t and r.service_id=p_service and r.contract_profile_id=c
   and (p_after is null or ch.id>p_after)
   and ((p_mode='OWN' and can_propose and r.actor_operator_id=a)
    or (p_mode='REVIEW' and can_review and r.actor_operator_id<>a and ch.status='PROPOSED'
     and factact_private.initial_import_authorized(t,r.actor_operator_id,p_service,c,array['READ','CREATE'])
     and (r.source_support_event_id is null or factact_private.initial_import_own_affiliation(t,r.actor_operator_id,p_service,c,r.target_organization_id,r.source_support_event_id) is not null)))
  order by ch.id limit p_limit+1
 ), page as (select * from eligible order by change_id limit p_limit)
 select jsonb_build_object('canPropose',can_propose,'canReview',can_review,
   'items',coalesce((select jsonb_agg(jsonb_build_object('changeId',change_id,'status',status,
    'sourceLabel',source_label,'row',source_row,'name',source_name,'phone',source_phone,'decision',decision,
    'existingName',expected_existing_name,'rejectionReason',rejection_reason,'addPhone',add_phone,'enrollNew',enroll_new,'reason',reason,
    'createdAt',created_at,'organizationId',case when status='COMMITTED' then target_organization_id end)
    order by change_id) from page),'[]'::jsonb),
   'nextCursor',case when (select count(*) from eligible)>p_limit then (select change_id from page order by change_id desc limit 1) end)
 into result;
 return result;
end $$;


reset role;
revoke all on function factact_private.initial_import_own_affiliation(uuid,uuid,uuid,uuid,uuid,uuid) from public,factact_runtime;
revoke create on schema factact,factact_private from factact_initial_import_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_initial_import_executor to %I with admin true, set false, inherit false',current_user);
 else execute format('revoke factact_initial_import_executor from %I granted by %I',current_user,current_user);end if;
end $$;
commit;
