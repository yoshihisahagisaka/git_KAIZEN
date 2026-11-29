-- A3b-2: session-bound, service-scoped read projection for initial adoption.
-- No table grants or new Registry mutation authority.
begin;
do $$ begin
 execute format('grant factact_initial_import_executor to %I with set true, inherit false',current_user);
end $$;
grant create on schema factact to factact_initial_import_executor;
set local role factact_initial_import_executor;
create function factact.initial_org_import_queue_session(p_session text,p_service uuid,p_mode text,p_limit integer,p_after uuid)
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
    r.expected_existing_name,r.add_phone,r.enroll_new,r.reason,r.created_at,r.target_organization_id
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
    'existingName',expected_existing_name,'addPhone',add_phone,'enrollNew',enroll_new,'reason',reason,
    'createdAt',created_at,'organizationId',case when status='COMMITTED' then target_organization_id end)
    order by change_id) from page),'[]'::jsonb),
   'nextCursor',case when (select count(*) from eligible)>p_limit then (select change_id from page order by change_id desc limit 1) end)
 into result;
 return result;
end $$;
reset role;
revoke all on function factact.initial_org_import_queue_session(text,uuid,text,integer,uuid) from public,factact_runtime;
grant execute on function factact.initial_org_import_queue_session(text,uuid,text,integer,uuid) to factact_runtime;
revoke create on schema factact from factact_initial_import_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_initial_import_executor to %I with admin true, set false, inherit false',current_user);
 else execute format('revoke factact_initial_import_executor from %I granted by %I',current_user,current_user);
 end if;
end $$;
commit;
