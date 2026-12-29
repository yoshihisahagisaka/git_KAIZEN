begin;
alter table factact.contact_point_add_requests
 alter column organization_id drop not null,
 add column contract_service_recipient_id uuid,
 add constraint contact_add_source_scope_check check(
  (organization_id is not null and contract_service_recipient_id is null)
  or (organization_id is null and person_id is not null and contract_service_recipient_id is not null)),
 add constraint contact_add_source_binding_fk
  foreign key (tenant_id,contract_service_recipient_id,service_id,contract_profile_id,service_recipient_id)
  references factact.contract_service_recipients(tenant_id,id,service_id,contract_profile_id,service_recipient_id);

alter table factact.contact_point_lifecycle_requests
 alter column organization_id drop not null,
 add column contract_service_recipient_id uuid,
 add constraint contact_lifecycle_source_scope_check check(
  (organization_id is not null and contract_service_recipient_id is null)
  or (organization_id is null and person_id is not null and contract_service_recipient_id is not null)),
 add constraint contact_lifecycle_source_binding_fk
  foreign key (tenant_id,contract_service_recipient_id,service_id,contract_profile_id,service_recipient_id)
  references factact.contract_service_recipients(tenant_id,id,service_id,contract_profile_id,service_recipient_id);

do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set true, inherit false',current_user);
 else
  execute format('grant factact_contact_executor to %I with set true, inherit false',current_user);
 end if;
end $$;
grant create on schema factact,factact_private to factact_contact_executor;
grant select(display_phone) on factact.contact_points to factact_contact_executor;
set local role factact_contact_executor;

create function factact_private.direct_person_contact_scope(
 t uuid,a uuid,s uuid,c uuid,r uuid,p uuid,b uuid,ops text[]
) returns boolean language sql volatile set search_path=pg_catalog as $$
 select exists(select 1 from factact.service_recipients sr where
  (sr.tenant_id,sr.service_id,sr.id,sr.recipient_id)=(t,s,r,p) and sr.recipient_type='PERSON')
  and coalesce(factact_private.contract_recipient_effective_binding(t,s,c,r)=b,false)
  and factact_private.business_account_scope(t,a,s,c,r,'PERSON',p,ops)
$$;
revoke all on function factact_private.direct_person_contact_scope(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text[]) from public;

create function factact.direct_person_contact_propose_session(
 p_session text,p_request uuid,p_service uuid,p_contract uuid,p_recipient uuid,p_person uuid,
 p_phones text[],p_source text,p_reason text
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid; a uuid; b uuid; nums jsonb; prior record; change_id uuid; at timestamptz;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then
  raise exception 'contact unavailable' using errcode='42501';
 end if;
 if p_request is null or length(btrim(coalesce(p_source,''))) not between 1 and 200
  or length(btrim(coalesce(p_reason,''))) not between 1 and 1000
  or p_source ~ '[[:cntrl:]]' or p_reason ~ '[[:cntrl:]]' then
  raise exception 'invalid source' using errcode='22023';
 end if;
 nums:=factact_private.contact_add_numbers(p_phones);
 perform factact.lock_scoped_actor_authority(t,a);
 perform factact.lock_service_request_context(t,p_service,p_contract);
 perform pg_advisory_xact_lock(hashtextextended('factact:operator-policy:'||t::text||':'||p_service::text,0));
 b:=factact_private.contract_recipient_effective_binding(t,p_service,p_contract,p_recipient);
 if not factact_private.business_account_lock_owner(t,p_service,p_contract,p_recipient,'PERSON',p_person)
  or not factact_private.direct_person_contact_scope(t,a,p_service,p_contract,p_recipient,p_person,b,array['READ','CREATE']) then
  raise exception 'contact unavailable' using errcode='42501';
 end if;
 select req.*,ch.id as change_id into prior from factact.contact_point_add_requests req
 join factact.changes ch on (ch.tenant_id,ch.contact_point_add_request_id)=(req.tenant_id,req.id)
 where (req.tenant_id,req.id)=(t,p_request);
 if found then
  if prior.actor_operator_id=a and prior.person_id=p_person and prior.contract_service_recipient_id=b
   and prior.numbers=nums and prior.source_label=btrim(p_source) and prior.reason=btrim(p_reason) then
   return prior.change_id;
  end if;
  raise exception 'contact retry conflict' using errcode='23505';
 end if;
 if exists(select 1 from factact.contact_points cp join jsonb_array_elements(nums) v
  on cp.normalized_phone=v->>'normalizedPhone' where (cp.tenant_id,cp.person_id)=(t,p_person)) then
  raise exception 'contact duplicate' using errcode='40001';
 end if;
 at:=clock_timestamp(); change_id:=gen_random_uuid();
 insert into factact.contact_point_add_requests(
  id,tenant_id,service_id,contract_profile_id,service_recipient_id,actor_operator_id,person_id,
  contract_service_recipient_id,numbers,source_label,reason,created_at)
 values(p_request,t,p_service,p_contract,p_recipient,a,p_person,b,nums,btrim(p_source),btrim(p_reason),at);
 insert into factact.changes(id,tenant_id,change_type,change_kind,status,subject_type,subject_id,
  proposed_effect_json,created_at,proposed_by_operator_id,contact_point_add_request_id,contact_point_owner_id)
 values(change_id,t,'KNOWLEDGE_STATE_CHANGE','CONTACT_POINT_ADDITION','PROPOSED','PERSON',p_person,
  jsonb_build_object('requestId',p_request,'numberCount',jsonb_array_length(nums)),at,a,p_request,p_person);
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'CONTACT_POINT_CHANGE',change_id,'CONTACT_ADD_PROPOSED',a,jsonb_build_object('requestId',p_request));
 return change_id;
end $$;
revoke all on function factact.direct_person_contact_propose_session(text,uuid,uuid,uuid,uuid,uuid,text[],text,text) from public;
grant execute on function factact.direct_person_contact_propose_session(text,uuid,uuid,uuid,uuid,uuid,text[],text,text) to factact_runtime;

create function factact_private.contact_add_source_authorized(
 src factact.contact_point_add_requests, actor uuid, ops text[]
) returns boolean language plpgsql set search_path=pg_catalog as $$
begin
 if src.contract_service_recipient_id is null then
  return factact_private.contact_add_lock_context(src.tenant_id,src.service_id,src.contract_profile_id,
    src.service_recipient_id,src.organization_id,src.person_id)
   and factact_private.contact_add_authorized(src.tenant_id,actor,src.service_id,src.contract_profile_id,src.service_recipient_id,ops);
 end if;
 perform factact.lock_service_request_context(src.tenant_id,src.service_id,src.contract_profile_id);
 perform pg_advisory_xact_lock(hashtextextended('factact:operator-policy:'||src.tenant_id::text||':'||src.service_id::text,0));
 return factact_private.business_account_lock_owner(src.tenant_id,src.service_id,src.contract_profile_id,src.service_recipient_id,'PERSON',src.person_id)
  and factact_private.direct_person_contact_scope(src.tenant_id,actor,src.service_id,src.contract_profile_id,
    src.service_recipient_id,src.person_id,src.contract_service_recipient_id,ops);
end $$;
revoke all on function factact_private.contact_add_source_authorized(factact.contact_point_add_requests,uuid,text[]) from public;

create or replace function factact.contact_add_confirm_session(p_session text,p_change uuid,p_summary text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;src factact.contact_point_add_requests%rowtype;v_actor uuid;st text;reviewer uuid;at timestamptz;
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
 if not factact_private.contact_add_source_authorized(src,a,array['READ','REVIEW','APPROVE'])
  or not factact_private.contact_add_source_authorized(src,src.actor_operator_id,array['READ','CREATE'])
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
 if not factact_private.contact_add_source_authorized(src,a,array['READ','REVIEW','APPROVE'])
  or not factact_private.contact_add_source_authorized(src,src.actor_operator_id,array['READ','CREATE'])
  or not exists(select 1 from factact_private.read_session(p_session) ss where ss.tenant_id=t and ss.operator_id=a)
  then raise exception 'contact authority changed' using errcode='42501';end if;
 update factact.changes set status='COMMITTED',committed_by_operator_id=a,committed_at=clock_timestamp() where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'CONTACT_POINT_CHANGE',p_change,'CONTACT_ADD_COMMITTED',a,jsonb_build_object('requestId',src.id,'numberCount',jsonb_array_length(src.numbers)));
 return p_change;
end $$;
create function factact.direct_person_contacts_session(
 p_session text,p_service uuid,p_contract uuid,p_recipient uuid,p_person uuid,p_review boolean,p_after uuid,p_limit integer
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid; a uuid; b uuid; result jsonb;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then
  raise exception 'contact unavailable' using errcode='42501';
 end if;
 if p_limit is null or p_limit not between 1 and 50 or p_review is null then
  raise exception 'invalid contact page' using errcode='22023';
 end if;
 b:=factact_private.contract_recipient_effective_binding(t,p_service,p_contract,p_recipient);
 if not factact_private.direct_person_contact_scope(t,a,p_service,p_contract,p_recipient,p_person,b,
    case when p_review then array['READ','REVIEW','APPROVE'] else array['READ'] end) then
  raise exception 'contact unavailable' using errcode='42501';
 end if;
 with candidates as (
  select ch.id,ch.status,req.numbers,req.created_at,req.source_label,req.reason,'ADD'::text operation
  from factact.contact_point_add_requests req
  join factact.changes ch on (ch.tenant_id,ch.contact_point_add_request_id)=(req.tenant_id,req.id)
  where (req.tenant_id,req.contract_service_recipient_id,req.person_id)=(t,b,p_person)
   and (p_after is null or p_after<ch.id)
   and (case when p_review then req.actor_operator_id<>a and ch.status='PROPOSED' else req.actor_operator_id=a end)
  union all
  select ch.id,ch.status,case when req.replacement_display_phone is null then '[]'::jsonb
   else jsonb_build_array(jsonb_build_object('displayPhone',req.replacement_display_phone)) end,
   req.created_at,req.source_label,req.reason,req.operation
  from factact.contact_point_lifecycle_requests req
  join factact.changes ch on (ch.tenant_id,ch.contact_point_lifecycle_request_id)=(req.tenant_id,req.id)
  where (req.tenant_id,req.contract_service_recipient_id,req.person_id)=(t,b,p_person)
   and (p_after is null or p_after<ch.id)
   and (case when p_review then req.actor_operator_id<>a and ch.status='PROPOSED' else req.actor_operator_id=a end)
  order by id limit p_limit+1
 ), page as (select * from candidates order by id limit p_limit)
 select jsonb_build_object(
  'contacts',coalesce((select jsonb_agg(jsonb_build_object(
   'id',cp.id,'phone',cp.display_phone,'verification',cp.verification_state,'usage',cp.usage_state,'revision',cp.contact_revision) order by cp.id)
   from factact.contact_points cp where (cp.tenant_id,cp.person_id)=(t,p_person)),'[]'::jsonb),
  'requests',coalesce((select jsonb_agg(jsonb_build_object(
   'id',p.id,'status',p.status,'operation',p.operation,'numbers',p.numbers,'createdAt',p.created_at,'sourceLabel',p.source_label,'reason',p.reason)
    order by p.id) from page p),'[]'::jsonb),
  'nextCursor',case when (select count(*) from candidates)>p_limit then (select id from page order by id desc limit 1) end
 ) into result;
 return result;
end $$;
revoke all on function factact.direct_person_contacts_session(text,uuid,uuid,uuid,uuid,boolean,uuid,integer) from public;
grant execute on function factact.direct_person_contacts_session(text,uuid,uuid,uuid,uuid,boolean,uuid,integer) to factact_runtime;

create function factact_private.contact_lifecycle_source_authorized(
 t uuid,a uuid,s uuid,c uuid,r uuid,p uuid,b uuid,ops text[]
) returns boolean language sql volatile set search_path=pg_catalog as $$
 select case when b is null then factact_private.contact_add_authorized(t,a,s,c,r,ops)
  else factact_private.direct_person_contact_scope(t,a,s,c,r,p,b,ops) end
$$;
revoke all on function factact_private.contact_lifecycle_source_authorized(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text[]) from public;
create function factact.direct_person_contact_lifecycle_propose_session(p_session text,p_request uuid,p_service uuid,c uuid,r uuid,owner_person uuid,p_contact uuid,
 p_operation text,p_revision integer,p_evidence_at timestamptz,p_replacement text,p_source text,p_reason text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;b uuid;point record;prior record;replacement jsonb;change_id uuid;new_id uuid;at timestamptz;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'contact unavailable' using errcode='42501';end if;
 if p_request is null or p_service is null or owner_person is null or c is null or r is null or p_contact is null or p_revision is null or p_revision not between 0 and 2147483646
  or p_operation is null or p_operation not in ('VERIFY','RETIRE','REINSTATE','REPLACE')
  or ((p_operation='REPLACE') is distinct from (p_replacement is not null))
  or ((p_operation='VERIFY') is distinct from (p_evidence_at is not null))
  or length(btrim(coalesce(p_source,''))) not between 1 and 200 or p_source ~ '[[:cntrl:]]'
  or length(btrim(coalesce(p_reason,''))) not between 1 and 1000 or p_reason ~ '[[:cntrl:]]'
 then raise exception 'invalid contact lifecycle source' using errcode='22023';end if;
 if p_operation='REPLACE' then replacement:=factact_private.contact_add_numbers(array[p_replacement])->0;end if;
 perform factact.lock_scoped_actor_authority(t,a);
 perform factact.lock_service_request_context(t,p_service,c);
 perform pg_advisory_xact_lock(hashtextextended('factact:operator-policy:'||t::text||':'||p_service::text,0));
 b:=factact_private.contract_recipient_effective_binding(t,p_service,c,r);
 if not factact_private.business_account_lock_owner(t,p_service,c,r,'PERSON',owner_person)
  or not factact_private.direct_person_contact_scope(t,a,p_service,c,r,owner_person,b,factact_private.contact_lifecycle_ops(p_operation))
 then raise exception 'contact unavailable' using errcode='42501';end if;
 select req.*,ch.id as change_id into prior from factact.contact_point_lifecycle_requests req join factact.changes ch
  on ch.tenant_id=req.tenant_id and ch.contact_point_lifecycle_request_id=req.id where req.tenant_id=t and req.id=p_request;
 if found then
  if prior.actor_operator_id=a and prior.service_id=p_service and prior.contract_profile_id=c and prior.service_recipient_id=r
   and prior.contract_service_recipient_id=b and prior.person_id=owner_person and prior.contact_id=p_contact
   and prior.operation=p_operation and prior.expected_revision=p_revision and prior.evidence_at is not distinct from p_evidence_at
   and prior.replacement_display_phone is not distinct from (replacement->>'displayPhone')
   and prior.source_label=btrim(p_source) and prior.reason=btrim(p_reason) then return prior.change_id;end if;
  raise exception 'contact retry conflict' using errcode='23505';
 end if;
 select cp.id,cp.organization_id,cp.person_id,cp.normalized_phone,cp.observed_at,cp.usage_state,cp.contact_revision,
  cp.usage_changed_at,cp.verification_state,cp.verified_at into point from factact.contact_points cp
 where cp.tenant_id=t and cp.id=p_contact for update;
 if not found or point.person_id is distinct from owner_person
 then raise exception 'contact unavailable' using errcode='42501';end if;
 if point.contact_revision<>p_revision then raise exception 'contact revision conflict' using errcode='40001';end if;
 perform factact_private.contact_lifecycle_validate(p_operation,point.usage_state,point.verification_state,point.verified_at,point.observed_at,
  point.usage_changed_at,p_evidence_at,replacement->>'normalizedPhone',point.normalized_phone);
 if p_operation='REPLACE' and exists(select 1 from factact.contact_points cp where cp.tenant_id=t
  and cp.normalized_phone=replacement->>'normalizedPhone' and cp.person_id=owner_person)
 then raise exception 'replacement already registered' using errcode='40001';end if;
 at:=clock_timestamp();change_id:=gen_random_uuid();
 if p_operation='REPLACE' then new_id:=gen_random_uuid();end if;
 insert into factact.contact_point_lifecycle_requests(id,tenant_id,service_id,contract_profile_id,service_recipient_id,actor_operator_id,
  contract_service_recipient_id,person_id,contact_id,operation,expected_revision,previous_usage_state,previous_verification_state,
  previous_verified_at,previous_usage_changed_at,evidence_at,replacement_id,replacement_display_phone,replacement_normalized_phone,source_label,reason,created_at)
 values(p_request,t,p_service,c,r,a,b,owner_person,p_contact,p_operation,p_revision,point.usage_state,point.verification_state,
  point.verified_at,point.usage_changed_at,p_evidence_at,new_id,replacement->>'displayPhone',replacement->>'normalizedPhone',btrim(p_source),btrim(p_reason),at);
 insert into factact.changes(id,tenant_id,change_type,change_kind,status,subject_type,proposed_effect_json,created_at,proposed_by_operator_id,
  contact_point_lifecycle_request_id,contact_point_subject_id)
 values(change_id,t,'KNOWLEDGE_STATE_CHANGE','CONTACT_POINT_LIFECYCLE','PROPOSED','CONTACT_POINT',
  jsonb_build_object('requestId',p_request,'contactId',p_contact,'operation',p_operation,'expectedRevision',p_revision),at,a,p_request,p_contact);
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'CONTACT_POINT_CHANGE',change_id,'CONTACT_LIFECYCLE_PROPOSED',a,jsonb_build_object('requestId',p_request,'operation',p_operation));
 return change_id;
end $$;
create or replace function factact.contact_lifecycle_confirm_session(p_session text,p_change uuid,p_summary text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;src record;point record;v_actor uuid;st text;reviewer uuid;at timestamptz;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'contact unavailable' using errcode='42501';end if;
 if p_change is null or length(btrim(coalesce(p_summary,''))) not between 1 and 1000 or p_summary ~ '[[:cntrl:]]'
 then raise exception 'invalid review' using errcode='22023';end if;
 select req.* into src from factact.contact_point_lifecycle_requests req join factact.changes ch
  on ch.tenant_id=req.tenant_id and ch.contact_point_lifecycle_request_id=req.id where req.tenant_id=t and ch.id=p_change;
 if not found or a=src.actor_operator_id then raise exception 'contact unavailable' using errcode='42501';end if;
 for v_actor in select x from unnest(array[a,src.actor_operator_id]) x order by x loop
  perform factact.lock_scoped_actor_authority(t,v_actor);
 end loop;
 if src.contract_service_recipient_id is not null then
  perform factact.lock_service_request_context(t,src.service_id,src.contract_profile_id);
  perform pg_advisory_xact_lock(hashtextextended('factact:operator-policy:'||t::text||':'||src.service_id::text,0));
  if not factact_private.business_account_lock_owner(t,src.service_id,src.contract_profile_id,src.service_recipient_id,'PERSON',src.person_id)
  then raise exception 'contact unavailable' using errcode='42501';end if;
 end if;
 if (src.contract_service_recipient_id is null and
  not factact_private.contact_add_lock_context(t,src.service_id,src.contract_profile_id,src.service_recipient_id,src.organization_id,src.person_id))
  or not factact_private.contact_lifecycle_source_authorized(t,a,src.service_id,src.contract_profile_id,src.service_recipient_id,src.person_id,src.contract_service_recipient_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.contact_lifecycle_source_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,src.service_recipient_id,src.person_id,src.contract_service_recipient_id,factact_private.contact_lifecycle_ops(src.operation))
 then raise exception 'contact unavailable' using errcode='42501';end if;
 select cp.id,cp.organization_id,cp.person_id,cp.normalized_phone,cp.observed_at,cp.usage_state,cp.contact_revision,
  cp.usage_changed_at,cp.verification_state,cp.verified_at into point from factact.contact_points cp
 where cp.tenant_id=t and cp.id=src.contact_id for update;
 if not found or point.person_id is distinct from src.person_id
  or (src.person_id is null and point.organization_id is distinct from src.organization_id)
 then raise exception 'contact unavailable' using errcode='42501';end if;
 select status,committed_by_operator_id into st,reviewer from factact.changes where tenant_id=t and id=p_change for update;
 if st='COMMITTED' and reviewer=a then
  if exists(select 1 from factact.changes where tenant_id=t and id=p_change and verification_summary=btrim(p_summary)) then return p_change;end if;
  raise exception 'contact retry conflict' using errcode='23505';
 end if;
 if st is distinct from 'PROPOSED' then raise exception 'contact unavailable' using errcode='42501';end if;
 if point.contact_revision<>src.expected_revision or point.usage_state<>src.previous_usage_state
  or point.verification_state<>src.previous_verification_state or point.verified_at is distinct from src.previous_verified_at
  or point.usage_changed_at is distinct from src.previous_usage_changed_at
 then raise exception 'contact revision conflict' using errcode='40001';end if;
 perform factact_private.contact_lifecycle_validate(src.operation,point.usage_state,point.verification_state,point.verified_at,point.observed_at,
  point.usage_changed_at,src.evidence_at,src.replacement_normalized_phone,point.normalized_phone);
 at:=clock_timestamp();
 update factact.changes set status='VERIFIED',verification_summary=btrim(p_summary),verified_by_operator_id=a,verified_at=at
 where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'CONTACT_POINT_CHANGE',p_change,'CONTACT_LIFECYCLE_VERIFIED',a,jsonb_build_object('requestId',src.id));
 if src.operation='VERIFY' then
  update factact.contact_points set verification_state='VERIFIED',verified_at=src.evidence_at,contact_revision=contact_revision+1
  where tenant_id=t and id=src.contact_id;
 elsif src.operation='REINSTATE' then
  update factact.contact_points set usage_state='ACTIVE',usage_changed_at=at,verification_state='UNVERIFIED',verified_at=null,
   contact_revision=contact_revision+1 where tenant_id=t and id=src.contact_id;
 else
  update factact.contact_points set usage_state='RETIRED',usage_changed_at=at,contact_revision=contact_revision+1
   where tenant_id=t and id=src.contact_id;
  if src.operation='REPLACE' then
   insert into factact.contact_points(id,tenant_id,organization_id,person_id,display_phone,normalized_phone,source,observed_at,verification_state)
   values(src.replacement_id,t,case when src.person_id is null then src.organization_id end,src.person_id,src.replacement_display_phone,
    src.replacement_normalized_phone,'contact-lifecycle:'||src.id::text,src.created_at,'UNVERIFIED');
  end if;
 end if;
 if not factact_private.contact_lifecycle_source_authorized(t,a,src.service_id,src.contract_profile_id,src.service_recipient_id,src.person_id,src.contract_service_recipient_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.contact_lifecycle_source_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,src.service_recipient_id,src.person_id,src.contract_service_recipient_id,factact_private.contact_lifecycle_ops(src.operation))
  or not exists(select 1 from factact_private.read_session(p_session) ss where ss.tenant_id=t and ss.operator_id=a)
 then raise exception 'contact authority changed' using errcode='42501';end if;
 update factact.changes set status='COMMITTED',committed_by_operator_id=a,committed_at=clock_timestamp() where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'CONTACT_POINT_CHANGE',p_change,'CONTACT_LIFECYCLE_COMMITTED',a,
  jsonb_build_object('requestId',src.id,'operation',src.operation,'contactId',src.contact_id,'replacementId',src.replacement_id));
 return p_change;
end $$;
revoke all on function factact.direct_person_contact_lifecycle_propose_session(text,uuid,uuid,uuid,uuid,uuid,uuid,text,integer,timestamptz,text,text,text) from public;
grant execute on function factact.direct_person_contact_lifecycle_propose_session(text,uuid,uuid,uuid,uuid,uuid,uuid,text,integer,timestamptz,text,text,text) to factact_runtime;
reset role;
revoke create on schema factact,factact_private from factact_contact_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set false, inherit false',current_user);
 else
  execute format('revoke factact_contact_executor from %I granted by %I',current_user,current_user);
 end if;
end $$;
commit;
