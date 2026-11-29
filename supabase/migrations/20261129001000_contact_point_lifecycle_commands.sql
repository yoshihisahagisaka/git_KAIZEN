-- B4a: preserve original phone identity, audit all lifecycle transitions.
begin;
alter table factact.contact_points add column usage_state text not null default 'ACTIVE' check(usage_state in ('ACTIVE','RETIRED')),
 add column contact_revision integer not null default 0 check(contact_revision>=0),
 add column usage_changed_at timestamptz,
 add constraint contact_points_tenant_id_key unique(tenant_id,id),
 add constraint contact_points_usage_time_check check(usage_state='ACTIVE' or usage_changed_at is not null);
-- Keep per-owner uniqueness even after retirement. A retired number is explicitly
-- reinstated, not silently inserted or activated by a later import.
create index contact_points_active_phone_lookup on factact.contact_points(tenant_id,normalized_phone) where usage_state='ACTIVE';

create table factact.contact_point_lifecycle_requests (
 id uuid primary key,tenant_id uuid not null,service_id uuid not null,contract_profile_id uuid not null,
 service_recipient_id uuid not null,actor_operator_id uuid not null,organization_id uuid not null,person_id uuid,
 contact_id uuid not null,operation text not null check(operation in ('VERIFY','RETIRE','REINSTATE','REPLACE')),
 expected_revision integer not null check(expected_revision>=0),
 previous_usage_state text not null check(previous_usage_state in ('ACTIVE','RETIRED')),
 previous_verification_state text not null check(previous_verification_state in ('UNVERIFIED','VERIFIED')),
 previous_verified_at timestamptz,previous_usage_changed_at timestamptz,
 evidence_at timestamptz,replacement_id uuid,replacement_display_phone text,replacement_normalized_phone text,
 source_label text not null check(length(btrim(source_label)) between 1 and 200),
 reason text not null check(length(btrim(reason)) between 1 and 1000),created_at timestamptz not null,
 unique(tenant_id,id),unique(tenant_id,id,contact_id,actor_operator_id),
 foreign key(tenant_id,service_id) references factact.services(tenant_id,id),
 foreign key(tenant_id,contract_profile_id,service_id) references factact.contract_profiles(tenant_id,id,service_id),
 foreign key(tenant_id,service_recipient_id,service_id) references factact.service_recipients(tenant_id,id,service_id),
 foreign key(tenant_id,actor_operator_id) references factact.operators(tenant_id,id),
 foreign key(tenant_id,organization_id) references factact.organizations(tenant_id,id),
 foreign key(tenant_id,person_id) references factact.people(tenant_id,id),
 foreign key(tenant_id,contact_id) references factact.contact_points(tenant_id,id),
 check((previous_verification_state='VERIFIED')=(previous_verified_at is not null)),
 check((operation='VERIFY')=(evidence_at is not null)),
 check((operation='REPLACE' and replacement_id is not null and replacement_display_phone is not null
   and length(replacement_display_phone) between 1 and 80 and replacement_normalized_phone ~ '^0[1-9][0-9]{8,9}$')
  or (operation<>'REPLACE' and replacement_id is null and replacement_display_phone is null and replacement_normalized_phone is null))
);
alter table factact.contact_point_lifecycle_requests enable row level security;
alter table factact.contact_point_lifecycle_requests force row level security;
revoke all on factact.contact_point_lifecycle_requests from public,factact_runtime;
create trigger contact_lifecycle_source_immutable before update or delete on factact.contact_point_lifecycle_requests
 for each row execute function factact_private.reject_contact_add_source_mutation();

alter table factact.changes add column contact_point_lifecycle_request_id uuid,add column contact_point_subject_id uuid;
alter table factact.changes drop constraint changes_change_kind_check,drop constraint changes_exactly_one_source_check,drop constraint changes_subject_type_check;
alter table factact.changes add constraint changes_change_kind_check check(change_kind in
 ('PRIMARY_DEVICE_ASSIGNMENT','PERSON_DISPLAY_NAME_CORRECTION','DEVICE_INITIAL_INFORMATION',
 'DEVICE_INFORMATION_CORRECTION','DEVICE_FIELD_VERIFICATION','ORGANIZATION_INITIAL_INFORMATION','CONTACT_POINT_ADDITION','AFFILIATED_PERSON_ADDITION','CONTACT_POINT_LIFECYCLE')),
 add constraint changes_subject_type_check check(subject_type in ('PERSON','DEVICE','ORGANIZATION','CONTACT_POINT')),
 add constraint changes_exactly_one_source_check check(
 ((contact_point_lifecycle_request_id is null and contact_point_subject_id is null) and (
 ((affiliated_person_add_request_id is null and new_person_subject_id is null) and (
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
   or (subject_type='PERSON' and subject_id is not null and subject_id=contact_point_owner_id)))))
 or (affiliated_person_add_request_id is not null and new_person_subject_id is not null
  and work_id is null and action_id is null and subject_id is null and registry_edit_request_id is null
  and device_change_request_id is null and device_subject_id is null
  and initial_organization_import_request_id is null and import_organization_subject_id is null
  and contact_point_add_request_id is null and contact_point_owner_id is null
  and subject_type='PERSON' and change_type='KNOWLEDGE_STATE_CHANGE' and change_kind='AFFILIATED_PERSON_ADDITION'
  and proposed_by_operator_id is not null)))
 or (contact_point_lifecycle_request_id is not null and contact_point_subject_id is not null
  and work_id is null and action_id is null and subject_id is null and registry_edit_request_id is null
  and device_change_request_id is null and device_subject_id is null
  and initial_organization_import_request_id is null and import_organization_subject_id is null
  and contact_point_add_request_id is null and contact_point_owner_id is null
  and affiliated_person_add_request_id is null and new_person_subject_id is null
  and subject_type='CONTACT_POINT' and change_type='KNOWLEDGE_STATE_CHANGE' and change_kind='CONTACT_POINT_LIFECYCLE'
  and proposed_by_operator_id is not null)),
 add constraint contact_lifecycle_source_fk foreign key
  (tenant_id,contact_point_lifecycle_request_id,contact_point_subject_id,proposed_by_operator_id)
  references factact.contact_point_lifecycle_requests(tenant_id,id,contact_id,actor_operator_id),
 add constraint contact_lifecycle_change_unique unique(tenant_id,contact_point_lifecycle_request_id),
 add constraint contact_lifecycle_two_actor_check check(contact_point_lifecycle_request_id is null or
  ((verified_by_operator_id is null or verified_by_operator_id<>proposed_by_operator_id)
   and (committed_by_operator_id is null or committed_by_operator_id<>proposed_by_operator_id)
   and (status<>'COMMITTED' or (verified_by_operator_id is not null and committed_by_operator_id is not null))));
create policy contact_lifecycle_runtime_select_deny on factact.changes as restrictive for select to factact_runtime
 using(contact_point_lifecycle_request_id is null and contact_point_subject_id is null);
create policy contact_lifecycle_runtime_insert_deny on factact.changes as restrictive for insert to factact_runtime
 with check(contact_point_lifecycle_request_id is null and contact_point_subject_id is null);
create policy contact_lifecycle_runtime_update_deny on factact.changes as restrictive for update to factact_runtime
 using(contact_point_lifecycle_request_id is null and contact_point_subject_id is null)
 with check(contact_point_lifecycle_request_id is null and contact_point_subject_id is null);

grant select,insert on factact.contact_point_lifecycle_requests to factact_contact_executor;
grant select(display_phone,observed_at,verification_state,verified_at,usage_state,usage_changed_at,contact_revision)
 on factact.contact_points to factact_contact_executor;
grant update(usage_state,usage_changed_at,contact_revision,verification_state,verified_at)
 on factact.contact_points to factact_contact_executor;
create policy contact_executor_tenant on factact.contact_point_lifecycle_requests to factact_contact_executor
 using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id());
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set true, inherit false',current_user);
 else execute format('grant factact_contact_executor to %I with set true, inherit false',current_user);end if;
end $$;
grant create on schema factact,factact_private to factact_contact_executor;
set local role factact_contact_executor;

create function factact_private.contact_lifecycle_ops(p_op text) returns text[]
language sql immutable set search_path=pg_catalog as $$
 select case when p_op='REPLACE' then array['READ','UPDATE','CREATE'] else array['READ','UPDATE'] end
$$;

create function factact_private.contact_lifecycle_validate(p_op text,p_usage text,p_verification text,p_verified_at timestamptz,
 p_observed_at timestamptz,p_usage_at timestamptz,p_evidence_at timestamptz,p_new_phone text,p_old_phone text)
returns void language plpgsql volatile set search_path=pg_catalog as $$
begin
 if p_op='REINSTATE' then
  if p_usage<>'RETIRED' then raise exception 'contact state conflict' using errcode='40001';end if;
 elsif p_usage<>'ACTIVE' then raise exception 'contact state conflict' using errcode='40001';end if;
 if p_op='VERIFY' then
  if p_evidence_at is null or not isfinite(p_evidence_at) or p_evidence_at>clock_timestamp()
   or p_evidence_at<greatest(p_observed_at,coalesce(p_usage_at,p_observed_at))
   or (p_verification='VERIFIED' and p_evidence_at<=p_verified_at)
  then raise exception 'invalid or stale verification evidence' using errcode='22023';end if;
 elsif p_evidence_at is not null then raise exception 'unexpected evidence date' using errcode='22023';end if;
 if p_op='REPLACE' and (p_new_phone is null or p_new_phone=p_old_phone)
 then raise exception 'invalid replacement' using errcode='22023';end if;
end $$;

create function factact.contact_lifecycle_propose_session(p_session text,p_request uuid,p_service uuid,p_org uuid,p_contact uuid,
 p_operation text,p_revision integer,p_evidence_at timestamptz,p_replacement text,p_source text,p_reason text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;c uuid;r uuid;n integer;owner_person uuid;point record;prior record;replacement jsonb;change_id uuid;new_id uuid;at timestamptz;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'contact unavailable' using errcode='42501';end if;
 if p_request is null or p_service is null or p_org is null or p_contact is null or p_revision is null or p_revision not between 0 and 2147483646
  or p_operation is null or p_operation not in ('VERIFY','RETIRE','REINSTATE','REPLACE')
  or ((p_operation='REPLACE') is distinct from (p_replacement is not null))
  or ((p_operation='VERIFY') is distinct from (p_evidence_at is not null))
  or length(btrim(coalesce(p_source,''))) not between 1 and 200 or p_source ~ '[[:cntrl:]]'
  or length(btrim(coalesce(p_reason,''))) not between 1 and 1000 or p_reason ~ '[[:cntrl:]]'
 then raise exception 'invalid contact lifecycle source' using errcode='22023';end if;
 if p_operation='REPLACE' then replacement:=factact_private.contact_add_numbers(array[p_replacement])->0;end if;
 perform factact.lock_scoped_actor_authority(t,a);
 select count(*)::integer,(array_agg(cp.id))[1],(array_agg(sr.id))[1] into n,c,r
 from factact.contract_profiles cp join factact.service_recipients sr on sr.tenant_id=cp.tenant_id and sr.service_id=cp.service_id
 where cp.tenant_id=t and cp.service_id=p_service and cp.status='ACTIVE' and cp.effective_from<=clock_timestamp()
 and (cp.effective_to is null or cp.effective_to>clock_timestamp()) and sr.recipient_type='ORGANIZATION'
 and sr.recipient_organization_id=p_org and sr.status='ACTIVE';
 if n<>1 or not factact_private.contact_add_authorized(t,a,p_service,c,r,factact_private.contact_lifecycle_ops(p_operation))
 then raise exception 'contact unavailable' using errcode='42501';end if;
 select cp.person_id into owner_person from factact.contact_points cp left join factact.people p on p.tenant_id=cp.tenant_id and p.id=cp.person_id
 where cp.tenant_id=t and cp.id=p_contact and (cp.organization_id=p_org or (p.organization_id=p_org and p.lifecycle_status='ACTIVE'));
 if not found or not factact_private.contact_add_lock_context(t,p_service,c,r,p_org,owner_person)
  or not factact_private.contact_add_authorized(t,a,p_service,c,r,factact_private.contact_lifecycle_ops(p_operation))
 then raise exception 'contact unavailable' using errcode='42501';end if;
 select req.*,ch.id as change_id into prior from factact.contact_point_lifecycle_requests req join factact.changes ch
  on ch.tenant_id=req.tenant_id and ch.contact_point_lifecycle_request_id=req.id where req.tenant_id=t and req.id=p_request;
 if found then
  if prior.actor_operator_id=a and prior.service_id=p_service and prior.contract_profile_id=c and prior.service_recipient_id=r
   and prior.organization_id=p_org and prior.person_id is not distinct from owner_person and prior.contact_id=p_contact
   and prior.operation=p_operation and prior.expected_revision=p_revision and prior.evidence_at is not distinct from p_evidence_at
   and prior.replacement_display_phone is not distinct from (replacement->>'displayPhone')
   and prior.source_label=btrim(p_source) and prior.reason=btrim(p_reason) then return prior.change_id;end if;
  raise exception 'contact retry conflict' using errcode='23505';
 end if;
 select cp.id,cp.organization_id,cp.person_id,cp.normalized_phone,cp.observed_at,cp.usage_state,cp.contact_revision,
  cp.usage_changed_at,cp.verification_state,cp.verified_at into point from factact.contact_points cp
 where cp.tenant_id=t and cp.id=p_contact for update;
 if not found or point.person_id is distinct from owner_person or
  (owner_person is null and point.organization_id is distinct from p_org)
 then raise exception 'contact unavailable' using errcode='42501';end if;
 if point.contact_revision<>p_revision then raise exception 'contact revision conflict' using errcode='40001';end if;
 perform factact_private.contact_lifecycle_validate(p_operation,point.usage_state,point.verification_state,point.verified_at,point.observed_at,
  point.usage_changed_at,p_evidence_at,replacement->>'normalizedPhone',point.normalized_phone);
 if p_operation='REPLACE' and exists(select 1 from factact.contact_points cp where cp.tenant_id=t
  and cp.normalized_phone=replacement->>'normalizedPhone' and ((owner_person is null and cp.organization_id=p_org) or cp.person_id=owner_person))
 then raise exception 'replacement already registered' using errcode='40001';end if;
 at:=clock_timestamp();change_id:=gen_random_uuid();
 if p_operation='REPLACE' then new_id:=gen_random_uuid();end if;
 insert into factact.contact_point_lifecycle_requests(id,tenant_id,service_id,contract_profile_id,service_recipient_id,actor_operator_id,
  organization_id,person_id,contact_id,operation,expected_revision,previous_usage_state,previous_verification_state,
  previous_verified_at,previous_usage_changed_at,evidence_at,replacement_id,replacement_display_phone,replacement_normalized_phone,source_label,reason,created_at)
 values(p_request,t,p_service,c,r,a,p_org,owner_person,p_contact,p_operation,p_revision,point.usage_state,point.verification_state,
  point.verified_at,point.usage_changed_at,p_evidence_at,new_id,replacement->>'displayPhone',replacement->>'normalizedPhone',btrim(p_source),btrim(p_reason),at);
 insert into factact.changes(id,tenant_id,change_type,change_kind,status,subject_type,proposed_effect_json,created_at,proposed_by_operator_id,
  contact_point_lifecycle_request_id,contact_point_subject_id)
 values(change_id,t,'KNOWLEDGE_STATE_CHANGE','CONTACT_POINT_LIFECYCLE','PROPOSED','CONTACT_POINT',
  jsonb_build_object('requestId',p_request,'contactId',p_contact,'operation',p_operation,'expectedRevision',p_revision),at,a,p_request,p_contact);
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'CONTACT_POINT_CHANGE',change_id,'CONTACT_LIFECYCLE_PROPOSED',a,jsonb_build_object('requestId',p_request,'operation',p_operation));
 return change_id;
end $$;

create function factact.contact_lifecycle_confirm_session(p_session text,p_change uuid,p_summary text)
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
 if not factact_private.contact_add_lock_context(t,src.service_id,src.contract_profile_id,src.service_recipient_id,src.organization_id,src.person_id)
  or not factact_private.contact_add_authorized(t,a,src.service_id,src.contract_profile_id,src.service_recipient_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.contact_add_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,src.service_recipient_id,factact_private.contact_lifecycle_ops(src.operation))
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
 if not factact_private.contact_add_authorized(t,a,src.service_id,src.contract_profile_id,src.service_recipient_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.contact_add_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,src.service_recipient_id,factact_private.contact_lifecycle_ops(src.operation))
  or not exists(select 1 from factact_private.read_session(p_session) ss where ss.tenant_id=t and ss.operator_id=a)
 then raise exception 'contact authority changed' using errcode='42501';end if;
 update factact.changes set status='COMMITTED',committed_by_operator_id=a,committed_at=clock_timestamp() where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'CONTACT_POINT_CHANGE',p_change,'CONTACT_LIFECYCLE_COMMITTED',a,
  jsonb_build_object('requestId',src.id,'operation',src.operation,'contactId',src.contact_id,'replacementId',src.replacement_id));
 return p_change;
end $$;
reset role;
revoke all on function factact_private.contact_lifecycle_ops(text),
 factact_private.contact_lifecycle_validate(text,text,text,timestamptz,timestamptz,timestamptz,timestamptz,text,text),
 factact.contact_lifecycle_propose_session(text,uuid,uuid,uuid,uuid,text,integer,timestamptz,text,text,text),
 factact.contact_lifecycle_confirm_session(text,uuid,text) from public,factact_runtime;
grant execute on function factact.contact_lifecycle_propose_session(text,uuid,uuid,uuid,uuid,text,integer,timestamptz,text,text,text),
 factact.contact_lifecycle_confirm_session(text,uuid,text) to factact_runtime;
revoke create on schema factact,factact_private from factact_contact_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set false, inherit false',current_user);
 else execute format('revoke factact_contact_executor from %I granted by %I',current_user,current_user);end if;
end $$;
commit;
