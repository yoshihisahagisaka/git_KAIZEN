-- B3b: session-bound review projection; no new write authority.
begin;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set true, inherit false',current_user);
 else execute format('grant factact_contact_executor to %I with set true, inherit false',current_user);end if;
end $$;
grant create on schema factact to factact_contact_executor;
set local role factact_contact_executor;
create function factact.affiliated_person_queue_session(p_session text,p_service uuid,p_org uuid,p_mode text,p_limit integer,p_after uuid)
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
 if n<>1 then raise exception 'person unavailable' using errcode='42501';end if;
 can_propose:=factact_private.contact_add_authorized(t,a,p_service,c,r,array['READ','CREATE']);
 can_review:=factact_private.contact_add_authorized(t,a,p_service,c,r,array['READ','REVIEW','APPROVE']);
 if not coalesce(can_propose,false) and not coalesce(can_review,false) then raise exception 'person unavailable' using errcode='42501';end if;
 with eligible as (
  select ch.id as change_id,ch.status,req.target_person_id,req.display_name,req.email,req.lifecycle_status,
   req.distinct_person_confirmed,req.source_label,req.reason,req.created_at
  from factact.affiliated_person_add_requests req join factact.changes ch
   on ch.tenant_id=req.tenant_id and ch.affiliated_person_add_request_id=req.id
  where req.tenant_id=t and req.service_id=p_service and req.contract_profile_id=c
   and req.service_recipient_id=r and req.organization_id=p_org and (p_after is null or ch.id>p_after)
   and ((p_mode='OWN' and can_propose and req.actor_operator_id=a)
    or (p_mode='REVIEW' and can_review and req.actor_operator_id<>a and ch.status='PROPOSED'
     and factact_private.contact_add_authorized(t,req.actor_operator_id,p_service,c,r,array['READ','CREATE'])))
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

reset role;
revoke all on function factact.affiliated_person_queue_session(text,uuid,uuid,text,integer,uuid) from public,factact_runtime;
grant execute on function factact.affiliated_person_queue_session(text,uuid,uuid,text,integer,uuid) to factact_runtime;
revoke create on schema factact from factact_contact_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set false, inherit false',current_user);
 else execute format('revoke factact_contact_executor from %I granted by %I',current_user,current_user);end if;
end $$;
commit;
