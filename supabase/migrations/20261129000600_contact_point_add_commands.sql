-- B2b-1: typed Contact Point addition. No HTTP/UI activation.
-- Existing import Contact Points remain canonical, no new contact master.
begin;
create table factact.contact_point_add_requests (
 id uuid primary key,tenant_id uuid not null,service_id uuid not null,contract_profile_id uuid not null,
 service_recipient_id uuid not null,actor_operator_id uuid not null,organization_id uuid not null,
 person_id uuid,owner_id uuid generated always as (coalesce(person_id,organization_id)) stored,
 owner_type text generated always as (case when person_id is null then 'ORGANIZATION' else 'PERSON' end) stored,
 numbers jsonb not null check(jsonb_typeof(numbers)='array' and jsonb_array_length(numbers) between 1 and 10),
 source_label text not null check(length(btrim(source_label)) between 1 and 200),
 reason text not null check(length(btrim(reason)) between 1 and 1000),
 created_at timestamptz not null,
 unique(tenant_id,id),unique(tenant_id,id,owner_id,actor_operator_id,owner_type),
 foreign key(tenant_id,service_id) references factact.services(tenant_id,id),
 foreign key(tenant_id,contract_profile_id,service_id) references factact.contract_profiles(tenant_id,id,service_id),
 foreign key(tenant_id,service_recipient_id,service_id) references factact.service_recipients(tenant_id,id,service_id),
 foreign key(tenant_id,actor_operator_id) references factact.operators(tenant_id,id),
 foreign key(tenant_id,organization_id) references factact.organizations(tenant_id,id),
 foreign key(tenant_id,person_id) references factact.people(tenant_id,id)
);
alter table factact.contact_point_add_requests enable row level security;
alter table factact.contact_point_add_requests force row level security;
revoke all on factact.contact_point_add_requests from public,factact_runtime;

alter table factact.changes add column contact_point_add_request_id uuid,
 add column contact_point_owner_id uuid;
alter table factact.changes drop constraint changes_change_kind_check,drop constraint changes_exactly_one_source_check;
alter table factact.changes add constraint changes_change_kind_check check(change_kind in
 ('PRIMARY_DEVICE_ASSIGNMENT','PERSON_DISPLAY_NAME_CORRECTION','DEVICE_INITIAL_INFORMATION',
 'DEVICE_INFORMATION_CORRECTION','DEVICE_FIELD_VERIFICATION','ORGANIZATION_INITIAL_INFORMATION','CONTACT_POINT_ADDITION')),
 add constraint changes_exactly_one_source_check check(
 ((contact_point_add_request_id is null and contact_point_owner_id is null) and (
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
    and change_kind='ORGANIZATION_INITIAL_INFORMATION' and proposed_by_operator_id is not null)))
 or (contact_point_add_request_id is not null and contact_point_owner_id is not null
  and work_id is null and action_id is null and registry_edit_request_id is null
  and device_change_request_id is null and device_subject_id is null
  and initial_organization_import_request_id is null and import_organization_subject_id is null
  and change_type='KNOWLEDGE_STATE_CHANGE' and change_kind='CONTACT_POINT_ADDITION'
  and proposed_by_operator_id is not null
  and ((subject_type='ORGANIZATION' and subject_id is null)
   or (subject_type='PERSON' and subject_id is not null and subject_id=contact_point_owner_id)))),
 add constraint contact_point_add_change_source_fk foreign key
  (tenant_id,contact_point_add_request_id,contact_point_owner_id,proposed_by_operator_id,subject_type)
  references factact.contact_point_add_requests(tenant_id,id,owner_id,actor_operator_id,owner_type),
 add constraint contact_point_add_change_unique unique(tenant_id,contact_point_add_request_id),
 add constraint contact_point_add_two_actor_check check(contact_point_add_request_id is null or
  ((verified_by_operator_id is null or verified_by_operator_id<>proposed_by_operator_id)
   and (committed_by_operator_id is null or committed_by_operator_id<>proposed_by_operator_id)
   and (status<>'COMMITTED' or (verified_by_operator_id is not null and committed_by_operator_id is not null))));
create policy contact_add_runtime_select_deny on factact.changes as restrictive for select to factact_runtime
 using(contact_point_add_request_id is null and contact_point_owner_id is null);
create policy contact_add_runtime_insert_deny on factact.changes as restrictive for insert to factact_runtime
 with check(contact_point_add_request_id is null and contact_point_owner_id is null);
create policy contact_add_runtime_update_deny on factact.changes as restrictive for update to factact_runtime
 using(contact_point_add_request_id is null and contact_point_owner_id is null)
 with check(contact_point_add_request_id is null and contact_point_owner_id is null);
create function factact_private.reject_contact_add_source_mutation() returns trigger
 language plpgsql set search_path=pg_catalog as $$ begin
 raise exception 'contact addition source immutable' using errcode='55000';
 end $$;
revoke all on function factact_private.reject_contact_add_source_mutation() from public,factact_runtime;
create trigger contact_add_source_immutable before update or delete on factact.contact_point_add_requests
 for each row execute function factact_private.reject_contact_add_source_mutation();

create role factact_contact_executor nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set true, inherit false',current_user);
 else execute format('grant factact_contact_executor to %I with set true, inherit false',current_user);end if;
end $$;
grant usage on schema factact,factact_private to factact_contact_executor;
grant create on schema factact,factact_private to factact_contact_executor;
grant execute on function factact.current_tenant_id(),factact.lock_scoped_actor_authority(uuid,uuid),factact_private.read_session(text) to factact_contact_executor;
grant select(id,status) on factact.tenants to factact_contact_executor;
grant select(id,tenant_id,status,read_authority_mode,request_portal_only) on factact.operators to factact_contact_executor;
grant select(id,tenant_id,status) on factact.organizations,factact.services to factact_contact_executor;
grant select(id,tenant_id,organization_id,lifecycle_status) on factact.people to factact_contact_executor;
grant select(id,tenant_id,service_id,status,effective_from,effective_to) on factact.contract_profiles to factact_contact_executor;
grant select(id,tenant_id,service_id,recipient_type,recipient_organization_id,status) on factact.service_recipients to factact_contact_executor;
grant select(tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,service_recipient_id,object_kind,operations,status,effective_from,effective_until)
 on factact.scoped_actor_grants to factact_contact_executor;
grant select(tenant_id,service_id) on factact_private.operator_policy_activation_events to factact_contact_executor;
grant select on factact.contact_point_add_requests,factact.changes to factact_contact_executor;
grant select(id,tenant_id,organization_id,person_id,normalized_phone) on factact.contact_points to factact_contact_executor;
grant insert on factact.contact_point_add_requests,factact.changes,factact.contact_points,factact.audit_events to factact_contact_executor;
grant update(status,verification_summary,verified_by_operator_id,verified_at,committed_by_operator_id,committed_at)
 on factact.changes to factact_contact_executor;
-- Row locking only; no business value update in the command.
grant update(updated_at) on factact.tenants,factact.organizations,factact.services,factact.people to factact_contact_executor;
grant update(created_at) on factact.contract_profiles,factact.service_recipients to factact_contact_executor;
grant usage on sequence factact.audit_events_sequence_seq to factact_contact_executor;
do $$ declare t text;begin
 foreach t in array array['operators','organizations','services','people','contract_profiles','service_recipients','scoped_actor_grants',
  'contact_points','contact_point_add_requests','changes','audit_events'] loop
  execute format('create policy contact_executor_tenant on factact.%I for all to factact_contact_executor
   using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id())',t);
 end loop;
end $$;
create policy contact_executor_tenant on factact.tenants to factact_contact_executor
 using(id=factact.current_tenant_id()) with check(id=factact.current_tenant_id());
set local role factact_contact_executor;

create function factact_private.contact_add_authorized(t uuid,a uuid,s uuid,c uuid,r uuid,ops text[])
returns boolean language sql volatile set search_path=pg_catalog as $$
 select t=factact.current_tenant_id()
  and exists(select 1 from factact.operators o join factact.tenants ten on ten.id=o.tenant_id
   where o.tenant_id=t and o.id=a and o.status='ACTIVE' and o.read_authority_mode='SCOPED' and not o.request_portal_only and ten.status='ACTIVE')
  and exists(select 1 from factact.services svc join factact.contract_profiles cp on cp.tenant_id=svc.tenant_id and cp.service_id=svc.id
   where svc.tenant_id=t and svc.id=s and svc.status='ACTIVE' and cp.id=c and cp.status='ACTIVE'
   and cp.effective_from<=clock_timestamp() and (cp.effective_to is null or cp.effective_to>clock_timestamp()))
  and (select count(*) from factact.contract_profiles cp where cp.tenant_id=t and cp.service_id=s and cp.status='ACTIVE'
   and cp.effective_from<=clock_timestamp() and (cp.effective_to is null or cp.effective_to>clock_timestamp()))=1
  and exists(select 1 from factact.service_recipients sr join factact.organizations o on o.tenant_id=sr.tenant_id and o.id=sr.recipient_organization_id
   where sr.tenant_id=t and sr.id=r and sr.service_id=s and sr.recipient_type='ORGANIZATION' and sr.status='ACTIVE' and o.status='ACTIVE')
  -- No approved policy category yet; never fall back after ACTIVATE or STOP.
  and not exists(select 1 from factact_private.operator_policy_activation_events e where e.tenant_id=t and e.service_id=s)
  and not exists(select 1 from unnest(ops) op where not exists(
   select 1 from factact.scoped_actor_grants g where g.tenant_id=t and g.actor_operator_id=a
   and g.service_id=s and g.contract_profile_id=c and g.object_kind='REGISTRY' and op=any(g.operations)
   and g.status='ACTIVE' and g.effective_from<=clock_timestamp() and (g.effective_until is null or g.effective_until>clock_timestamp())
   and (g.scope_kind='SERVICE' or (g.scope_kind='SERVICE_RECIPIENT' and g.service_recipient_id=r))))
$$;

create function factact_private.contact_add_lock_context(t uuid,s uuid,c uuid,r uuid,o uuid,p uuid)
returns boolean language plpgsql set search_path=pg_catalog as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('factact:operator-policy:'||t::text||':'||s::text,0));
 -- Coordinate with initial import and SUPPORT affiliation creation.
 perform pg_advisory_xact_lock(hashtextextended('factact:initial-org-import:'||t::text,0));
 perform 1 from factact.tenants ten join factact.services svc on svc.tenant_id=ten.id
 join factact.contract_profiles cp on cp.tenant_id=ten.id and cp.service_id=svc.id
 join factact.service_recipients sr on sr.tenant_id=ten.id and sr.service_id=svc.id
 join factact.organizations org on org.tenant_id=ten.id and org.id=sr.recipient_organization_id
 where ten.id=t and ten.status='ACTIVE' and svc.id=s and svc.status='ACTIVE'
 and cp.id=c and cp.status='ACTIVE' and cp.effective_from<=clock_timestamp()
 and (cp.effective_to is null or cp.effective_to>clock_timestamp())
 and sr.id=r and sr.status='ACTIVE' and sr.recipient_type='ORGANIZATION'
 and org.id=o and org.status='ACTIVE' for share of ten,svc,cp,sr,org;
 if not found then return false;end if;
 if p is not null then
  perform 1 from factact.people person where person.tenant_id=t and person.id=p
   and person.organization_id=o and person.lifecycle_status='ACTIVE' for share;
  if not found then return false;end if;
 end if;
 return true;
end $$;

create function factact_private.contact_add_numbers(p_phones text[]) returns jsonb
language plpgsql immutable set search_path=pg_catalog as $$
declare raw text;normalized text;result jsonb:='[]'::jsonb;seen text[]:='{}';
begin
 if p_phones is null or array_ndims(p_phones) is distinct from 1 or cardinality(p_phones) not between 1 and 10
  or array_position(p_phones,null) is not null then raise exception 'invalid phone batch' using errcode='22023';end if;
 foreach raw in array p_phones loop
  if length(raw) not between 1 and 80 or raw ~ '[[:cntrl:]]' then raise exception 'invalid phone' using errcode='22023';end if;
  normalized:=regexp_replace(normalize(raw,NFKC),'[[:space:]()‐-‒–—−-]','','g');
  if left(normalized,3)='+81' then normalized:='0'||substr(normalized,4);end if;
  if normalized !~ '^0[1-9][0-9]{8,9}$' or normalized=any(seen) then raise exception 'invalid or duplicate phone' using errcode='22023';end if;
  seen:=array_append(seen,normalized);
  result:=result||jsonb_build_array(jsonb_build_object('displayPhone',btrim(raw),'normalizedPhone',normalized));
 end loop;
 return result;
end $$;

create function factact.contact_add_propose_session(p_session text,p_request uuid,p_service uuid,p_org uuid,p_person uuid,p_phones text[],p_source text,p_reason text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;c uuid;r uuid;n integer;nums jsonb;prior record;change_id uuid;at timestamptz;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'contact unavailable' using errcode='42501';end if;
 if p_request is null or p_service is null or p_org is null or length(btrim(coalesce(p_source,''))) not between 1 and 200
  or length(btrim(coalesce(p_reason,''))) not between 1 and 1000 or p_source ~ '[[:cntrl:]]' or p_reason ~ '[[:cntrl:]]'
  then raise exception 'invalid source' using errcode='22023';end if;
 nums:=factact_private.contact_add_numbers(p_phones);
 perform factact.lock_scoped_actor_authority(t,a);
 select count(*)::integer,(array_agg(cp.id))[1],(array_agg(sr.id))[1] into n,c,r
 from factact.contract_profiles cp join factact.service_recipients sr on sr.tenant_id=cp.tenant_id and sr.service_id=cp.service_id
 where cp.tenant_id=t and cp.service_id=p_service and cp.status='ACTIVE' and cp.effective_from<=clock_timestamp()
 and (cp.effective_to is null or cp.effective_to>clock_timestamp()) and sr.recipient_type='ORGANIZATION'
 and sr.recipient_organization_id=p_org and sr.status='ACTIVE';
 if n<>1 or not factact_private.contact_add_lock_context(t,p_service,c,r,p_org,p_person)
  or not factact_private.contact_add_authorized(t,a,p_service,c,r,array['READ','CREATE']) then raise exception 'contact unavailable' using errcode='42501';end if;
 select req.*,ch.id as change_id into prior from factact.contact_point_add_requests req join factact.changes ch
  on ch.tenant_id=req.tenant_id and ch.contact_point_add_request_id=req.id where req.tenant_id=t and req.id=p_request;
 if found then
  if prior.actor_operator_id=a and prior.service_id=p_service and prior.contract_profile_id=c and prior.service_recipient_id=r
   and prior.organization_id=p_org and prior.person_id is not distinct from p_person and prior.numbers=nums
   and prior.source_label=btrim(p_source) and prior.reason=btrim(p_reason) then return prior.change_id;end if;
  raise exception 'contact retry conflict' using errcode='23505';
 end if;
 if exists(select 1 from factact.contact_points cp join jsonb_array_elements(nums) v on cp.normalized_phone=v->>'normalizedPhone'
  where cp.tenant_id=t and ((p_person is null and cp.organization_id=p_org) or cp.person_id=p_person))
  then raise exception 'contact duplicate' using errcode='40001';end if;
 at:=clock_timestamp();change_id:=gen_random_uuid();
 insert into factact.contact_point_add_requests(id,tenant_id,service_id,contract_profile_id,service_recipient_id,actor_operator_id,organization_id,person_id,numbers,source_label,reason,created_at)
 values(p_request,t,p_service,c,r,a,p_org,p_person,nums,btrim(p_source),btrim(p_reason),at);
 insert into factact.changes(id,tenant_id,change_type,change_kind,status,subject_type,subject_id,proposed_effect_json,created_at,proposed_by_operator_id,contact_point_add_request_id,contact_point_owner_id)
 values(change_id,t,'KNOWLEDGE_STATE_CHANGE','CONTACT_POINT_ADDITION','PROPOSED',case when p_person is null then 'ORGANIZATION' else 'PERSON' end,p_person,
  jsonb_build_object('requestId',p_request,'numberCount',jsonb_array_length(nums)),at,a,p_request,coalesce(p_person,p_org));
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'CONTACT_POINT_CHANGE',change_id,'CONTACT_ADD_PROPOSED',a,jsonb_build_object('requestId',p_request));
 return change_id;
end $$;

create function factact.contact_add_confirm_session(p_session text,p_change uuid,p_summary text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;src record;v_actor uuid;st text;reviewer uuid;at timestamptz;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'contact unavailable' using errcode='42501';end if;
 if p_change is null or length(btrim(coalesce(p_summary,''))) not between 1 and 1000 or p_summary ~ '[[:cntrl:]]' then raise exception 'invalid review' using errcode='22023';end if;
 select req.* into src from factact.contact_point_add_requests req join factact.changes ch on ch.tenant_id=req.tenant_id
  and ch.contact_point_add_request_id=req.id where req.tenant_id=t and ch.id=p_change;
 if not found or a=src.actor_operator_id then raise exception 'contact unavailable' using errcode='42501';end if;
 for v_actor in select x from unnest(array[a,src.actor_operator_id]) x order by x loop
  perform factact.lock_scoped_actor_authority(t,v_actor);
 end loop;
 if not factact_private.contact_add_lock_context(t,src.service_id,src.contract_profile_id,src.service_recipient_id,src.organization_id,src.person_id)
  or not factact_private.contact_add_authorized(t,a,src.service_id,src.contract_profile_id,src.service_recipient_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.contact_add_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,src.service_recipient_id,array['READ','CREATE'])
  then raise exception 'contact unavailable' using errcode='42501';end if;
 select status,committed_by_operator_id into st,reviewer from factact.changes where tenant_id=t and id=p_change for update;
 if st='COMMITTED' and reviewer=a then
  if exists(select 1 from factact.changes where tenant_id=t and id=p_change and verification_summary=btrim(p_summary)) then return p_change;end if;
  raise exception 'contact retry conflict' using errcode='23505';
 end if;
 if st is distinct from 'PROPOSED' then raise exception 'contact unavailable' using errcode='42501';end if;
 at:=clock_timestamp();
 update factact.changes set status='VERIFIED',verification_summary=btrim(p_summary),verified_by_operator_id=a,verified_at=at
 where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'CONTACT_POINT_CHANGE',p_change,'CONTACT_ADD_VERIFIED',a,jsonb_build_object('requestId',src.id));
 -- Unique owner/phone indexes handle conflicts even with a privileged concurrent
 -- writer. No ON CONFLICT overwrite or silent partial adoption.
 insert into factact.contact_points(id,tenant_id,organization_id,person_id,display_phone,normalized_phone,source,observed_at,verification_state)
 select gen_random_uuid(),t,case when src.person_id is null then src.organization_id end,src.person_id,
  v->>'displayPhone',v->>'normalizedPhone','contact-add:'||src.id::text,src.created_at,'UNVERIFIED'
 from jsonb_array_elements(src.numbers) v;
 if not factact_private.contact_add_authorized(t,a,src.service_id,src.contract_profile_id,src.service_recipient_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.contact_add_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,src.service_recipient_id,array['READ','CREATE'])
  or not exists(select 1 from factact_private.read_session(p_session) ss where ss.tenant_id=t and ss.operator_id=a)
  then raise exception 'contact authority changed' using errcode='42501';end if;
 update factact.changes set status='COMMITTED',committed_by_operator_id=a,committed_at=clock_timestamp() where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'CONTACT_POINT_CHANGE',p_change,'CONTACT_ADD_COMMITTED',a,jsonb_build_object('requestId',src.id,'numberCount',jsonb_array_length(src.numbers)));
 return p_change;
end $$;
reset role;
revoke all on function factact_private.contact_add_authorized(uuid,uuid,uuid,uuid,uuid,text[]),
 factact_private.contact_add_lock_context(uuid,uuid,uuid,uuid,uuid,uuid),factact_private.contact_add_numbers(text[]),
 factact.contact_add_propose_session(text,uuid,uuid,uuid,uuid,text[],text,text),factact.contact_add_confirm_session(text,uuid,text) from public,factact_runtime;
grant execute on function factact.contact_add_propose_session(text,uuid,uuid,uuid,uuid,text[],text,text),
 factact.contact_add_confirm_session(text,uuid,text) to factact_runtime;
revoke create on schema factact,factact_private from factact_contact_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set false, inherit false',current_user);
 else execute format('revoke factact_contact_executor from %I granted by %I',current_user,current_user);end if;
end $$;
commit;
