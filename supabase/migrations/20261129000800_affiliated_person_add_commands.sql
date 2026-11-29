-- B3a: standalone affiliated Person adoption, without fabricated SUPPORT Work.
begin;
create table factact.affiliated_person_add_requests (
 id uuid primary key,tenant_id uuid not null,service_id uuid not null,contract_profile_id uuid not null,
 service_recipient_id uuid not null,actor_operator_id uuid not null,organization_id uuid not null,
 target_person_id uuid not null,display_name text not null check(length(btrim(display_name)) between 1 and 200),
 email text check(email is null or length(email) between 1 and 320),
 lifecycle_status text not null check(lifecycle_status in ('JOINING','ACTIVE')),
 distinct_person_confirmed boolean not null,
 source_label text not null check(length(btrim(source_label)) between 1 and 200),
 reason text not null check(length(btrim(reason)) between 1 and 1000),created_at timestamptz not null,
 unique(tenant_id,id),unique(tenant_id,id,target_person_id,actor_operator_id),
 foreign key(tenant_id,service_id) references factact.services(tenant_id,id),
 foreign key(tenant_id,contract_profile_id,service_id) references factact.contract_profiles(tenant_id,id,service_id),
 foreign key(tenant_id,service_recipient_id,service_id) references factact.service_recipients(tenant_id,id,service_id),
 foreign key(tenant_id,actor_operator_id) references factact.operators(tenant_id,id),
 foreign key(tenant_id,organization_id) references factact.organizations(tenant_id,id)
);
alter table factact.affiliated_person_add_requests enable row level security;
alter table factact.affiliated_person_add_requests force row level security;
revoke all on factact.affiliated_person_add_requests from public,factact_runtime;
create trigger affiliated_person_add_source_immutable before update or delete on factact.affiliated_person_add_requests
 for each row execute function factact_private.reject_contact_add_source_mutation();

alter table factact.changes add column affiliated_person_add_request_id uuid,add column new_person_subject_id uuid;
alter table factact.changes drop constraint changes_change_kind_check,drop constraint changes_exactly_one_source_check;
alter table factact.changes add constraint changes_change_kind_check check(change_kind in
 ('PRIMARY_DEVICE_ASSIGNMENT','PERSON_DISPLAY_NAME_CORRECTION','DEVICE_INITIAL_INFORMATION',
 'DEVICE_INFORMATION_CORRECTION','DEVICE_FIELD_VERIFICATION','ORGANIZATION_INITIAL_INFORMATION','CONTACT_POINT_ADDITION','AFFILIATED_PERSON_ADDITION')),
 add constraint changes_exactly_one_source_check check(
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
  and proposed_by_operator_id is not null)),
 add constraint affiliated_person_add_source_fk foreign key
  (tenant_id,affiliated_person_add_request_id,new_person_subject_id,proposed_by_operator_id)
  references factact.affiliated_person_add_requests(tenant_id,id,target_person_id,actor_operator_id),
 add constraint affiliated_person_add_change_unique unique(tenant_id,affiliated_person_add_request_id),
 add constraint affiliated_person_add_two_actor_check check(affiliated_person_add_request_id is null or
  ((verified_by_operator_id is null or verified_by_operator_id<>proposed_by_operator_id)
   and (committed_by_operator_id is null or committed_by_operator_id<>proposed_by_operator_id)
   and (status<>'COMMITTED' or (verified_by_operator_id is not null and committed_by_operator_id is not null))));
create policy affiliated_person_add_runtime_select_deny on factact.changes as restrictive for select to factact_runtime
 using(affiliated_person_add_request_id is null and new_person_subject_id is null);
create policy affiliated_person_add_runtime_insert_deny on factact.changes as restrictive for insert to factact_runtime
 with check(affiliated_person_add_request_id is null and new_person_subject_id is null);
create policy affiliated_person_add_runtime_update_deny on factact.changes as restrictive for update to factact_runtime
 using(affiliated_person_add_request_id is null and new_person_subject_id is null)
 with check(affiliated_person_add_request_id is null and new_person_subject_id is null);

-- Reuse the bounded Registry/contact executor and its current-context helpers.
-- Only the explicit Person creation command adds this narrow INSERT capability.
grant select,insert on factact.affiliated_person_add_requests to factact_contact_executor;
grant insert(id,tenant_id,organization_id,display_name,email,lifecycle_status) on factact.people to factact_contact_executor;
create policy contact_executor_tenant on factact.affiliated_person_add_requests to factact_contact_executor
 using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id());
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set true, inherit false',current_user);
 else execute format('grant factact_contact_executor to %I with set true, inherit false',current_user);end if;
end $$;
grant create on schema factact,factact_private to factact_contact_executor;
set local role factact_contact_executor;

create function factact_private.affiliated_person_name_key(p_name text)
returns text language sql immutable strict set search_path=pg_catalog as $$
 select lower(btrim(normalize(p_name,NFKC)))
$$;
create function factact_private.affiliated_person_check_distinct(t uuid,o uuid,p_name text,p_distinct boolean)
returns void language plpgsql set search_path=pg_catalog as $$
begin
 -- Match the existing SUPPORT caller-name transaction lock namespace.
 perform pg_advisory_xact_lock(hashtextextended(t::text||':caller:person:'||o::text||':'||
  factact_private.affiliated_person_name_key(p_name),0));
 if not p_distinct and exists(select 1 from factact.people p where p.tenant_id=t and p.organization_id=o
  and factact_private.affiliated_person_name_key(p.display_name)=factact_private.affiliated_person_name_key(p_name))
 then raise exception 'person candidate requires distinct confirmation' using errcode='40001';end if;
end $$;

create function factact.affiliated_person_propose_session(p_session text,p_request uuid,p_service uuid,p_org uuid,
 p_name text,p_email text,p_status text,p_distinct boolean,p_source text,p_reason text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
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
 if n<>1 or not factact_private.contact_add_lock_context(t,p_service,c,r,p_org,null)
  or not factact_private.contact_add_authorized(t,a,p_service,c,r,array['READ','CREATE'])
 then raise exception 'person unavailable' using errcode='42501';end if;
 select req.*,ch.id as change_id into prior from factact.affiliated_person_add_requests req join factact.changes ch
  on ch.tenant_id=req.tenant_id and ch.affiliated_person_add_request_id=req.id where req.tenant_id=t and req.id=p_request;
 if found then
  if prior.actor_operator_id=a and prior.service_id=p_service and prior.contract_profile_id=c and prior.service_recipient_id=r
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

create function factact.affiliated_person_confirm_session(p_session text,p_change uuid,p_summary text)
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
 if not factact_private.contact_add_lock_context(t,src.service_id,src.contract_profile_id,src.service_recipient_id,src.organization_id,null)
  or not factact_private.contact_add_authorized(t,a,src.service_id,src.contract_profile_id,src.service_recipient_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.contact_add_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,src.service_recipient_id,array['READ','CREATE'])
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
 if not factact_private.contact_add_authorized(t,a,src.service_id,src.contract_profile_id,src.service_recipient_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.contact_add_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,src.service_recipient_id,array['READ','CREATE'])
  or not exists(select 1 from factact_private.read_session(p_session) ss where ss.tenant_id=t and ss.operator_id=a)
 then raise exception 'person authority changed' using errcode='42501';end if;
 update factact.changes set status='COMMITTED',committed_by_operator_id=a,committed_at=clock_timestamp() where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'AFFILIATED_PERSON_CHANGE',p_change,'AFFILIATED_PERSON_COMMITTED',a,jsonb_build_object('requestId',src.id,'personId',src.target_person_id));
 return p_change;
end $$;
reset role;
revoke all on function factact_private.affiliated_person_name_key(text),factact_private.affiliated_person_check_distinct(uuid,uuid,text,boolean),
 factact.affiliated_person_propose_session(text,uuid,uuid,uuid,text,text,text,boolean,text,text),
 factact.affiliated_person_confirm_session(text,uuid,text) from public,factact_runtime;
grant execute on function factact.affiliated_person_propose_session(text,uuid,uuid,uuid,text,text,text,boolean,text,text),
 factact.affiliated_person_confirm_session(text,uuid,text) to factact_runtime;
revoke create on schema factact,factact_private from factact_contact_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set false, inherit false',current_user);
 else execute format('revoke factact_contact_executor from %I granted by %I',current_user,current_user);end if;
end $$;
commit;
