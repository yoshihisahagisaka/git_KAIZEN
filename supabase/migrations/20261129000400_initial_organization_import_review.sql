-- A3c: atomic bounded review batch and append-only source-preserving return.
-- No new grant issuance, table or business data mutation outside existing confirmation.
begin;
alter table factact.changes add constraint initial_org_import_rejection_check check(
 initial_organization_import_request_id is null or
 ((status='REJECTED' and rejected_by_operator_id is not null
   and rejected_by_operator_id<>proposed_by_operator_id and rejected_at is not null
   and rejection_reason is not null and length(btrim(rejection_reason)) between 1 and 1000)
  or (status<>'REJECTED' and rejected_by_operator_id is null and rejected_at is null and rejection_reason is null)));
grant update(rejected_by_operator_id,rejected_at,rejection_reason) on factact.changes to factact_initial_import_executor;
do $$ begin
 execute format('grant factact_initial_import_executor to %I with set true, inherit false',current_user);
end $$;
grant create on schema factact to factact_initial_import_executor;
set local role factact_initial_import_executor;

create function factact.initial_org_import_confirm_batch_session(p_session text,p_service uuid,p_changes uuid[],p_summary text)
returns uuid[] language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;c uuid;v_actor uuid;v_change uuid;n integer;contracts integer;
begin
 select s.tenant_id,s.operator_id into t,a from factact_private.read_session(p_session) s;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'initial import unavailable' using errcode='42501';end if;
 if p_service is null or p_changes is null or array_ndims(p_changes) is distinct from 1
  or cardinality(p_changes) not between 1 and 20 or array_position(p_changes,null) is not null
  or (select count(distinct x) from unnest(p_changes) x)<>cardinality(p_changes)
  or length(btrim(coalesce(p_summary,''))) not between 1 and 1000 then
  raise exception 'invalid batch' using errcode='22023';end if;
 -- Resolve all actors and one exact service/contract before locking. No mixed
 -- service batches, no self-confirmation. Immutable source binds these IDs.
 select count(*)::integer,count(distinct r.contract_profile_id)::integer,(array_agg(r.contract_profile_id))[1]
 into n,contracts,c
 from factact.changes ch join factact.initial_organization_import_requests r
 on r.tenant_id=ch.tenant_id and r.id=ch.initial_organization_import_request_id
 where ch.tenant_id=t and ch.id=any(p_changes) and r.service_id=p_service and r.actor_operator_id<>a;
 if n<>cardinality(p_changes) or contracts<>1 then raise exception 'initial import unavailable' using errcode='42501';end if;
 -- Acquire the complete actor set before the service/tenant locks. Calling
 -- single-row confirmation repeatedly without this would invert lock order
 -- when concurrent batches have different proposers.
 for v_actor in
  select distinct x from (
   select a as x union all select r.actor_operator_id from factact.changes ch
   join factact.initial_organization_import_requests r on r.tenant_id=ch.tenant_id
   and r.id=ch.initial_organization_import_request_id
   where ch.tenant_id=t and ch.id=any(p_changes)
  ) actors order by x
 loop perform factact.lock_scoped_actor_authority(t,v_actor);end loop;
 perform factact_private.initial_import_lock_context(t,p_service,c);
 if not factact_private.initial_import_authorized(t,a,p_service,c,array['READ','REVIEW','APPROVE']) then
  raise exception 'initial import unavailable' using errcode='42501';end if;
 for v_change in select x from unnest(p_changes) x order by x loop
  perform factact.initial_org_import_confirm_session(p_session,v_change,p_summary);
 end loop;
 return p_changes;
end $$;

create function factact.initial_org_import_return_session(p_session text,p_change uuid,p_reason text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;src record;st text;prior_actor uuid;prior_reason text;v_actor uuid;at timestamptz;
begin
 select s.tenant_id,s.operator_id into t,a from factact_private.read_session(p_session) s;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'initial import unavailable' using errcode='42501';end if;
 if p_change is null or length(btrim(coalesce(p_reason,''))) not between 1 and 1000 then raise exception 'return reason required' using errcode='22023';end if;
 select r.* into src from factact.initial_organization_import_requests r join factact.changes ch
  on ch.tenant_id=r.tenant_id and ch.initial_organization_import_request_id=r.id
  where r.tenant_id=t and ch.id=p_change;
 if not found or a=src.actor_operator_id then raise exception 'initial import unavailable' using errcode='42501';end if;
 for v_actor in select x from unnest(array[a,src.actor_operator_id]) x order by x loop
  perform factact.lock_scoped_actor_authority(t,v_actor);
 end loop;
 perform factact_private.initial_import_lock_context(t,src.service_id,src.contract_profile_id);
 if not factact_private.initial_import_authorized(t,a,src.service_id,src.contract_profile_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.initial_import_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,array['READ','CREATE'])
 then raise exception 'initial import unavailable' using errcode='42501';end if;
 select status,rejected_by_operator_id,rejection_reason into st,prior_actor,prior_reason
 from factact.changes where tenant_id=t and id=p_change for update;
 if st='REJECTED' and prior_actor=a and prior_reason=btrim(p_reason) then return p_change;end if;
 if st is distinct from 'PROPOSED' then raise exception 'initial import return conflict' using errcode='40001';end if;
 at:=clock_timestamp();
 update factact.changes set status='REJECTED',rejected_by_operator_id=a,rejected_at=at,rejection_reason=btrim(p_reason)
 where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'INITIAL_IMPORT_CHANGE',p_change,'INITIAL_IMPORT_RETURNED',a,jsonb_build_object('requestId',src.id));
 if not factact_private.initial_import_authorized(t,a,src.service_id,src.contract_profile_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.initial_import_authorized(t,src.actor_operator_id,src.service_id,src.contract_profile_id,array['READ','CREATE'])
  or not exists(select 1 from factact_private.read_session(p_session) s where s.tenant_id=t and s.operator_id=a)
 then raise exception 'initial import authority changed' using errcode='42501';end if;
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
    ch.rejection_reason,r.expected_existing_name,r.add_phone,r.enroll_new,r.reason,r.created_at,r.target_organization_id
  from factact.initial_organization_import_requests r join factact.changes ch
    on ch.tenant_id=r.tenant_id and ch.initial_organization_import_request_id=r.id
  where r.tenant_id=t and r.service_id=p_service and r.contract_profile_id=c
   and (p_after is null or ch.id>p_after)
   and ((p_mode='OWN' and can_propose and r.actor_operator_id=a)
    or (p_mode='REVIEW' and can_review and r.actor_operator_id<>a and ch.status='PROPOSED'
     and factact_private.initial_import_authorized(t,r.actor_operator_id,p_service,c,array['READ','CREATE'])))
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
revoke all on function factact.initial_org_import_confirm_batch_session(text,uuid,uuid[],text),
 factact.initial_org_import_return_session(text,uuid,text) from public,factact_runtime;
grant execute on function factact.initial_org_import_confirm_batch_session(text,uuid,uuid[],text),
 factact.initial_org_import_return_session(text,uuid,text) to factact_runtime;
revoke create on schema factact from factact_initial_import_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_initial_import_executor to %I with admin true, set false, inherit false',current_user);
 else execute format('revoke factact_initial_import_executor from %I granted by %I',current_user,current_user);end if;
end $$;
commit;
