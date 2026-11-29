-- B4b: session-bound lifecycle workspace. No new mutation privilege.
begin;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set true, inherit false',current_user);
 else execute format('grant factact_contact_executor to %I with set true, inherit false',current_user);end if;
end $$;
grant create on schema factact to factact_contact_executor;
set local role factact_contact_executor;
create or replace function factact.contact_add_directory_session(p_session text,p_query text,p_limit integer,p_after uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;result jsonb;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'contact unavailable' using errcode='42501';end if;
 if p_query is null or length(p_query)>100 or p_query ~ '[[:cntrl:]]'
  or p_limit is null or p_limit not between 1 and 20 then raise exception 'invalid directory' using errcode='22023';end if;
 with candidates as materialized (
  select sr.id as recipient_id,s.id as service_id,s.name as service_name,o.id as organization_id,o.name as organization_name,
   factact_private.contact_add_authorized(t,a,s.id,c.id,sr.id,array['READ','CREATE']) as can_propose,
   factact_private.contact_add_authorized(t,a,s.id,c.id,sr.id,array['READ','UPDATE']) as can_update,
   factact_private.contact_add_authorized(t,a,s.id,c.id,sr.id,array['READ','REVIEW','APPROVE']) as can_review
  from factact.service_recipients sr
  join factact.organizations o on o.tenant_id=sr.tenant_id and o.id=sr.recipient_organization_id and o.status='ACTIVE'
  join factact.services s on s.tenant_id=sr.tenant_id and s.id=sr.service_id and s.status='ACTIVE'
  join factact.contract_profiles c on c.tenant_id=s.tenant_id and c.service_id=s.id and c.status='ACTIVE'
   and c.effective_from<=clock_timestamp() and (c.effective_to is null or c.effective_to>clock_timestamp())
  where sr.tenant_id=t and sr.recipient_type='ORGANIZATION' and sr.status='ACTIVE'
   and (p_after is null or sr.id>p_after)
   and (btrim(p_query)='' or strpos(lower(normalize(o.name,NFKC)),lower(normalize(btrim(p_query),NFKC)))>0
    or strpos(lower(normalize(s.name,NFKC)),lower(normalize(btrim(p_query),NFKC)))>0)
 ), eligible as (
  select * from candidates where can_propose or can_update or can_review order by recipient_id limit p_limit+1
 ), page as (select * from eligible order by recipient_id limit p_limit)
 select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object(
  'recipientId',recipient_id,'serviceId',service_id,'serviceName',service_name,'organizationId',organization_id,
  'organizationName',organization_name,'canPropose',can_propose,'canUpdate',can_update,'canReview',can_review) order by recipient_id) from page),'[]'::jsonb),
  'nextCursor',case when (select count(*) from eligible)>p_limit then (select recipient_id from page order by recipient_id desc limit 1) end)
 into result;
 return result;
end $$;


create function factact.contact_lifecycle_queue_session(p_session text,p_service uuid,p_org uuid,p_mode text,p_limit integer,p_after uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid;a uuid;c uuid;r uuid;n integer;can_propose boolean;can_update boolean;can_replace boolean;can_review boolean;result jsonb;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then raise exception 'contact unavailable' using errcode='42501';end if;
 if p_service is null or p_org is null or p_mode is null or p_mode not in ('OWN','REVIEW')
  or p_limit is null or p_limit not between 1 and 20 then raise exception 'invalid queue' using errcode='22023';end if;
 select count(*)::integer,(array_agg(cp.id))[1],(array_agg(sr.id))[1] into n,c,r
 from factact.contract_profiles cp join factact.service_recipients sr on sr.tenant_id=cp.tenant_id and sr.service_id=cp.service_id
 where cp.tenant_id=t and cp.service_id=p_service and cp.status='ACTIVE' and cp.effective_from<=clock_timestamp()
  and (cp.effective_to is null or cp.effective_to>clock_timestamp()) and sr.recipient_type='ORGANIZATION'
  and sr.recipient_organization_id=p_org and sr.status='ACTIVE';
 if n<>1 then raise exception 'contact unavailable' using errcode='42501';end if;
 can_propose:=factact_private.contact_add_authorized(t,a,p_service,c,r,array['READ','CREATE']);
 can_update:=factact_private.contact_add_authorized(t,a,p_service,c,r,array['READ','UPDATE']);
 can_replace:=factact_private.contact_add_authorized(t,a,p_service,c,r,array['READ','UPDATE','CREATE']);
 can_review:=factact_private.contact_add_authorized(t,a,p_service,c,r,array['READ','REVIEW','APPROVE']);
 if not coalesce(can_propose,false) and not coalesce(can_update,false) and not coalesce(can_review,false) then raise exception 'contact unavailable' using errcode='42501';end if;
 with eligible as (
  select ch.id as change_id,ch.status,req.contact_id,cp.display_phone as phone,req.person_id,p.display_name as person_name,
   req.operation,req.expected_revision,req.previous_usage_state,req.previous_verification_state,
   req.previous_verified_at,req.evidence_at,req.replacement_display_phone,req.source_label,req.reason,req.created_at
  from factact.contact_point_lifecycle_requests req join factact.changes ch
   on ch.tenant_id=req.tenant_id and ch.contact_point_lifecycle_request_id=req.id
  join factact.contact_points cp on cp.tenant_id=req.tenant_id and cp.id=req.contact_id
   and cp.person_id is not distinct from req.person_id
  left join factact.people p on p.tenant_id=req.tenant_id and p.id=req.person_id
   and p.organization_id=req.organization_id and p.lifecycle_status='ACTIVE'
  where req.tenant_id=t and req.service_id=p_service and req.contract_profile_id=c
   and req.service_recipient_id=r and req.organization_id=p_org and (p_after is null or ch.id>p_after)
   and ((req.person_id is null and cp.organization_id=req.organization_id) or p.id is not null)
   and ((p_mode='OWN' and can_update and req.actor_operator_id=a
     and (req.operation<>'REPLACE' or can_replace))
    or (p_mode='REVIEW' and can_review and req.actor_operator_id<>a and ch.status='PROPOSED'
     and factact_private.contact_add_authorized(t,req.actor_operator_id,p_service,c,r,factact_private.contact_lifecycle_ops(req.operation))))
  order by ch.id limit p_limit+1
 ), page as (select * from eligible order by change_id limit p_limit)
 select jsonb_build_object('canPropose',can_propose,'canUpdate',can_update,'canReplace',can_replace,'canReview',can_review,
  'items',coalesce((select jsonb_agg(jsonb_build_object('changeId',change_id,'status',status,'personId',person_id,
   'personName',person_name,'contactId',contact_id,'phone',phone,'operation',operation,'expectedRevision',expected_revision,
   'previousUsageState',previous_usage_state,'previousVerificationState',previous_verification_state,'previousVerifiedAt',previous_verified_at,
   'evidenceAt',evidence_at,'replacementPhone',replacement_display_phone,'sourceLabel',source_label,'reason',reason,'createdAt',created_at)
   order by change_id) from page),'[]'::jsonb),
  'nextCursor',case when (select count(*) from eligible)>p_limit then (select change_id from page order by change_id desc limit 1) end)
 into result;
 return result;
end $$;

reset role;
revoke all on function factact.contact_lifecycle_queue_session(text,uuid,uuid,text,integer,uuid) from public,factact_runtime;
grant execute on function factact.contact_lifecycle_queue_session(text,uuid,uuid,text,integer,uuid) to factact_runtime;
revoke create on schema factact from factact_contact_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set false, inherit false',current_user);
 else execute format('revoke factact_contact_executor from %I granted by %I',current_user,current_user);end if;
end $$;
commit;
