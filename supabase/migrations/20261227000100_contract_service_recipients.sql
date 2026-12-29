begin;
-- Explicit contract-version membership; existing service recipients stay unchanged.
create table factact.contract_service_recipients (
 id uuid primary key,
 tenant_id uuid not null,
 service_id uuid not null,
 contract_profile_id uuid not null,
 service_recipient_id uuid not null,
 status text not null default 'ACTIVE' check(status in ('ACTIVE','REVOKED')),
 effective_from timestamptz not null,
 effective_until timestamptz,
 issued_by_operator_id uuid not null,
 issued_at timestamptz not null,
 issued_reason text not null check(length(btrim(issued_reason)) between 1 and 1000),
 revoked_by_operator_id uuid,
 revoked_at timestamptz,
 revocation_reason text,
 unique(tenant_id,id),
 unique(tenant_id,id,service_id,contract_profile_id,service_recipient_id),
 check(effective_until is null or effective_until > effective_from),
 check((status='ACTIVE' and revoked_by_operator_id is null and revoked_at is null and revocation_reason is null)
    or (status='REVOKED' and revoked_by_operator_id is not null and revoked_at is not null
        and revoked_at>=issued_at and revocation_reason is not null
        and length(btrim(revocation_reason)) between 1 and 1000)),
 foreign key(tenant_id,contract_profile_id,service_id)
   references factact.contract_profiles(tenant_id,id,service_id),
 foreign key(tenant_id,service_recipient_id,service_id)
   references factact.service_recipients(tenant_id,id,service_id),
 foreign key(tenant_id,issued_by_operator_id) references factact.operators(tenant_id,id),
 foreign key(tenant_id,revoked_by_operator_id) references factact.operators(tenant_id,id)
);
create unique index contract_service_recipients_one_unrevoked
 on factact.contract_service_recipients(tenant_id,service_id,contract_profile_id,service_recipient_id)
 where status='ACTIVE';
alter table factact.contract_service_recipients enable row level security;
alter table factact.contract_service_recipients force row level security;
revoke all on factact.contract_service_recipients from public,factact_runtime;

grant select,insert on factact.contract_service_recipients to factact_setup_executor;
grant update(status,revoked_by_operator_id,revoked_at,revocation_reason)
 on factact.contract_service_recipients to factact_setup_executor;
grant select(recipient_id) on factact.service_recipients to factact_setup_executor;
grant select(id,tenant_id,lifecycle_status,display_name) on factact.people to factact_setup_executor;
-- A column-level UPDATE privilege is required for PostgreSQL row locks.
grant update(id) on factact.tenants,factact.services,factact.contract_profiles,
 factact.service_recipients,factact.organizations,factact.people to factact_setup_executor;
create policy setup_executor_tenant on factact.people for select to factact_setup_executor
 using(tenant_id=factact.current_tenant_id());
create policy setup_executor_tenant_row_lock on factact.people for update to factact_setup_executor
 using(tenant_id=factact.current_tenant_id()) with check(false);
create policy setup_executor_tenant_row_lock on factact.tenants for update to factact_setup_executor
 using(id=factact.current_tenant_id()) with check(false);
create policy setup_executor_tenant on factact.contract_service_recipients to factact_setup_executor
 using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id());
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_setup_executor to %I with admin true, set true, inherit false',current_user);
 else
  execute format('grant factact_setup_executor to %I with set true, inherit false',current_user);
 end if;
end $$;
grant create on schema factact_private to factact_setup_executor;
set local role factact_setup_executor;

create function factact_private.contract_recipient_is_effective(
 p_tenant uuid,p_service uuid,p_contract uuid,p_recipient uuid,p_binding uuid
) returns boolean language sql security definer set search_path=pg_catalog as $$
 select exists(
  select 1 from factact.contract_service_recipients b
  join factact.tenants t on t.id=b.tenant_id and t.status='ACTIVE'
  join factact.services s on (s.tenant_id,s.id)=(b.tenant_id,b.service_id) and s.status='ACTIVE'
  join factact.contract_profiles c on (c.tenant_id,c.service_id,c.id)=(b.tenant_id,b.service_id,b.contract_profile_id)
  join factact.service_recipients r on (r.tenant_id,r.service_id,r.id)=(b.tenant_id,b.service_id,b.service_recipient_id)
  cross join (select statement_timestamp() as at) now
  where (b.tenant_id,b.service_id,b.contract_profile_id,b.service_recipient_id,b.id)
    =(p_tenant,p_service,p_contract,p_recipient,p_binding)
   and b.tenant_id=factact.current_tenant_id() and b.status='ACTIVE'
   and b.effective_from<=now.at and (b.effective_until is null or now.at<b.effective_until)
   and c.status='ACTIVE' and c.effective_from<=now.at and (c.effective_to is null or now.at<c.effective_to)
   and not exists(select 1 from factact.contract_profiles other
    where other.tenant_id=p_tenant and other.service_id=p_service and other.id<>p_contract
     and other.status='ACTIVE' and other.effective_from<=now.at and (other.effective_to is null or now.at<other.effective_to))
   and r.status='ACTIVE'
   and ((r.recipient_type='ORGANIZATION' and exists(select 1 from factact.organizations o
     where o.tenant_id=r.tenant_id and o.id=r.recipient_organization_id and o.status='ACTIVE'))
    or (r.recipient_type='PERSON' and exists(select 1 from factact.people p
     where p.tenant_id=r.tenant_id and p.id=r.recipient_id and p.lifecycle_status='ACTIVE')))
 )
$$;
revoke all on function factact_private.contract_recipient_is_effective(uuid,uuid,uuid,uuid,uuid) from public;
grant execute on function factact_private.contract_recipient_is_effective(uuid,uuid,uuid,uuid,uuid) to factact_portal_executor;

create function factact_private.setup_bind_contract_recipients(
 p_session text,p_tenant uuid,p_service uuid,p_contract uuid,p_bindings jsonb,p_reason text
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 prior_tenant text:=current_setting('factact.tenant_id',true);
 actor uuid; item jsonb; bid uuid; rid uuid; owner_kind text; person_id uuid; org_id uuid;
 starts timestamptz; ends timestamptz; at_time timestamptz; seen_ids uuid[]:='{}';
 seen_recipients uuid[]:='{}'; previous factact.contract_service_recipients%rowtype;
 result jsonb:='[]';
begin
 if p_tenant is null or p_service is null or p_contract is null
  or coalesce(length(btrim(p_reason)),0) not between 1 and 1000
  or p_reason ~ '[[:cntrl:]]'
  or jsonb_typeof(p_bindings) is distinct from 'array' then
  raise exception 'invalid contract recipient input' using errcode='22023'; end if;
 if jsonb_array_length(p_bindings) not between 1 and 200 then
  raise exception 'invalid contract recipient input' using errcode='22023'; end if;
 for item in select value from jsonb_array_elements(p_bindings) loop
  if jsonb_typeof(item) is distinct from 'object' then
   raise exception 'invalid contract recipient input' using errcode='22023'; end if;
  if (item - 'bindingId' - 'recipientId') <> '{}'::jsonb
   or jsonb_typeof(item->'bindingId') is distinct from 'string'
   or jsonb_typeof(item->'recipientId') is distinct from 'string' then
   raise exception 'invalid contract recipient input' using errcode='22023'; end if;
  bid:=(item->>'bindingId')::uuid; rid:=(item->>'recipientId')::uuid;
  if bid=any(seen_ids) or rid=any(seen_recipients) then
   raise exception 'duplicate contract recipient input' using errcode='22023'; end if;
  seen_ids:=array_append(seen_ids,bid); seen_recipients:=array_append(seen_recipients,rid);
 end loop;
 actor:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 perform factact.lock_scoped_actor_authority(p_tenant,actor);
 perform factact.lock_service_request_context(p_tenant,p_service,p_contract);
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform 1 from factact.tenants where id=p_tenant and status='ACTIVE' for share;
 if not found then raise exception 'binding context unavailable' using errcode='42501'; end if;
 perform 1 from factact.services where tenant_id=p_tenant and id=p_service and status='ACTIVE' for share;
 if not found then raise exception 'binding context unavailable' using errcode='42501'; end if;
 select effective_from,effective_to into starts,ends from factact.contract_profiles
  where tenant_id=p_tenant and service_id=p_service and id=p_contract and status='ACTIVE' for share;
 if not found then raise exception 'binding context unavailable' using errcode='42501'; end if;
 for bid,rid in select * from unnest(seen_ids,seen_recipients) as x(b,r) order by r loop
  select recipient_type,recipient_id,recipient_organization_id into owner_kind,person_id,org_id
   from factact.service_recipients
   where tenant_id=p_tenant and service_id=p_service and id=rid and status='ACTIVE' for share;
  if not found then raise exception 'binding context unavailable' using errcode='42501'; end if;
  if owner_kind='ORGANIZATION' then
   perform 1 from factact.organizations where tenant_id=p_tenant and id=org_id and status='ACTIVE' for share;
  elsif owner_kind='PERSON' then
   perform 1 from factact.people where tenant_id=p_tenant and id=person_id and lifecycle_status='ACTIVE' for share;
  else
   raise exception 'binding context unavailable' using errcode='42501';
  end if;
  if not found then raise exception 'binding context unavailable' using errcode='42501'; end if;
 end loop;
 at_time:=clock_timestamp();
 starts:=greatest(starts,at_time);
 if ends is not null and ends<=starts then
  raise exception 'binding context unavailable' using errcode='42501'; end if;
 for bid,rid in select * from unnest(seen_ids,seen_recipients) loop
  select * into previous from factact.contract_service_recipients
   where tenant_id=p_tenant and id=bid for update;
  if found then
   if (previous.service_id,previous.contract_profile_id,previous.service_recipient_id,
       previous.issued_by_operator_id,previous.issued_reason,previous.status)
     is distinct from (p_service,p_contract,rid,actor,btrim(p_reason),'ACTIVE'::text) then
    raise exception 'binding conflict' using errcode='23505'; end if;
  else
   insert into factact.contract_service_recipients(id,tenant_id,service_id,contract_profile_id,
    service_recipient_id,effective_from,effective_until,issued_by_operator_id,issued_at,issued_reason)
   values(bid,p_tenant,p_service,p_contract,rid,starts,ends,actor,at_time,btrim(p_reason))
   on conflict do nothing;
   if not found then raise exception 'binding conflict' using errcode='23505'; end if;
   insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
   values(gen_random_uuid(),p_tenant,'CONTRACT_SERVICE_RECIPIENT',bid,'CONTRACT_RECIPIENT_BOUND',actor,at_time,
    jsonb_build_object('serviceId',p_service,'contractProfileId',p_contract,'recipientId',rid,'reason',btrim(p_reason)));
  end if;
  result:=result || jsonb_build_array(jsonb_build_object('bindingId',bid,'recipientId',rid));
 end loop;
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 return result;
exception when others then
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 raise;
end $$;

create function factact_private.setup_revoke_contract_recipient(
 p_session text,p_tenant uuid,p_service uuid,p_contract uuid,p_binding uuid,p_reason text
) returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; previous factact.contract_service_recipients%rowtype; at_time timestamptz;
 prior_tenant text:=current_setting('factact.tenant_id',true);
begin
 if p_tenant is null or p_service is null or p_contract is null or p_binding is null
  or coalesce(length(btrim(p_reason)),0) not between 1 and 1000 or p_reason ~ '[[:cntrl:]]' then
  raise exception 'invalid contract recipient input' using errcode='22023'; end if;
 actor:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 perform factact.lock_scoped_actor_authority(p_tenant,actor);
 perform factact.lock_service_request_context(p_tenant,p_service,p_contract);
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 select * into previous from factact.contract_service_recipients
  where (tenant_id,service_id,contract_profile_id,id)=(p_tenant,p_service,p_contract,p_binding) for update;
 if not found then raise exception 'binding context unavailable' using errcode='42501'; end if;
 if previous.status='REVOKED' then
  if (previous.revoked_by_operator_id,previous.revocation_reason) is distinct from (actor,btrim(p_reason))
   then raise exception 'binding conflict' using errcode='23505'; end if;
  perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
  return true;
 end if;
 at_time:=clock_timestamp();
 update factact.contract_service_recipients set status='REVOKED',revoked_at=at_time,
  revoked_by_operator_id=actor,revocation_reason=btrim(p_reason)
  where tenant_id=p_tenant and id=p_binding;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
 values(gen_random_uuid(),p_tenant,'CONTRACT_SERVICE_RECIPIENT',p_binding,'CONTRACT_RECIPIENT_REVOKED',actor,at_time,
  jsonb_build_object('serviceId',p_service,'contractProfileId',p_contract,'recipientId',previous.service_recipient_id,'reason',btrim(p_reason)));
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 return true;
exception when others then
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 raise;
end $$;
revoke all on function factact_private.setup_bind_contract_recipients(text,uuid,uuid,uuid,jsonb,text),
 factact_private.setup_revoke_contract_recipient(text,uuid,uuid,uuid,uuid,text) from public;
grant execute on function factact_private.setup_bind_contract_recipients(text,uuid,uuid,uuid,jsonb,text),
 factact_private.setup_revoke_contract_recipient(text,uuid,uuid,uuid,uuid,text) to factact_runtime;

create function factact_private.setup_contract_recipient_overview(
 p_session text,p_tenant uuid,p_service uuid,p_contract uuid
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare result jsonb; prior_tenant text:=current_setting('factact.tenant_id',true);
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 if not exists(select 1 from factact.contract_profiles c
  where (c.tenant_id,c.service_id,c.id)=(p_tenant,p_service,p_contract)) then
  raise exception 'binding context unavailable' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object(
  'recipientId',r.id,'kind',r.recipient_type,'name',coalesce(o.name,p.display_name),
  'bindingId',b.id,'status',case
   when b.id is null then 'UNBOUND'
   when b.status='REVOKED' then 'REVOKED'
   when factact_private.contract_recipient_is_effective(p_tenant,p_service,p_contract,r.id,b.id) then 'EFFECTIVE'
   when b.effective_from>statement_timestamp() then 'PENDING'
   else 'EXPIRED' end,
  'effectiveFrom',b.effective_from,'effectiveUntil',b.effective_until)
  order by coalesce(o.name,p.display_name),r.id),'[]'::jsonb) into result
 from factact.service_recipients r
 left join factact.organizations o on (o.tenant_id,o.id)=(r.tenant_id,r.recipient_organization_id)
 left join factact.people p on (p.tenant_id,p.id)=(r.tenant_id,r.recipient_id)
 left join lateral (
  select x.id,x.status,x.effective_from,x.effective_until
  from factact.contract_service_recipients x
  where (x.tenant_id,x.service_id,x.contract_profile_id,x.service_recipient_id)
   =(p_tenant,p_service,p_contract,r.id)
  order by (x.status='ACTIVE') desc,x.issued_at desc,x.id desc limit 1
 ) b on true
 where (r.tenant_id,r.service_id)=(p_tenant,p_service) and r.status='ACTIVE'
  and (o.status='ACTIVE' or p.lifecycle_status='ACTIVE');
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 return result;
exception when others then
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 raise;
end $$;
revoke all on function factact_private.setup_contract_recipient_overview(text,uuid,uuid,uuid) from public;
grant execute on function factact_private.setup_contract_recipient_overview(text,uuid,uuid,uuid) to factact_runtime;
create function factact_private.contract_recipient_label(
 p_tenant uuid,p_service uuid,p_contract uuid,p_recipient uuid,p_binding uuid
) returns text language sql security definer set search_path=pg_catalog as $$
 select case when r.recipient_type='PERSON' then p.display_name else o.name end
 from factact.service_recipients r
 left join factact.people p on (p.tenant_id,p.id)=(r.tenant_id,r.recipient_id) and r.recipient_type='PERSON'
 left join factact.organizations o on (o.tenant_id,o.id)=(r.tenant_id,r.recipient_organization_id)
 where (r.tenant_id,r.service_id,r.id)=(p_tenant,p_service,p_recipient)
  and factact_private.contract_recipient_is_effective(p_tenant,p_service,p_contract,p_recipient,p_binding)
$$;
revoke all on function factact_private.contract_recipient_label(uuid,uuid,uuid,uuid,uuid) from public;
grant execute on function factact_private.contract_recipient_label(uuid,uuid,uuid,uuid,uuid) to factact_portal_executor;

create function factact_private.request_provider_recipient_targets(
 p_tenant uuid,p_actor uuid,p_service uuid,p_contract uuid,p_after uuid,p_limit integer
) returns table(binding_id uuid,recipient_id uuid,recipient_name text)
 language sql security definer set search_path=pg_catalog as $$
 select b.id,b.service_recipient_id,label.name
 from factact.contract_service_recipients b
 cross join lateral (select factact_private.contract_recipient_label(
  b.tenant_id,b.service_id,b.contract_profile_id,b.service_recipient_id,b.id) name) label
 where (b.tenant_id,b.service_id,b.contract_profile_id)=(p_tenant,p_service,p_contract)
  and b.tenant_id=factact.current_tenant_id() and label.name is not null
  and (p_after is null or p_after<b.id)
  and exists(select 1 from factact.service_request_participants p
   join factact.operators o on (o.tenant_id,o.id)=(p.tenant_id,p.actor_operator_id)
   join factact.service_request_channels c on (c.tenant_id,c.service_id,c.contract_profile_id)=(p.tenant_id,p.service_id,p.contract_profile_id)
   where (p.tenant_id,p.actor_operator_id,p.service_id,p.contract_profile_id)=(p_tenant,p_actor,p_service,p_contract)
    and p.party_role='PROVIDER' and p.enabled and p.can_create and p.can_read and c.enabled
    and o.status='ACTIVE' and not o.request_portal_only)
 order by b.id limit greatest(0,least(coalesce(p_limit,0),51))
$$;
revoke all on function factact_private.request_provider_recipient_targets(uuid,uuid,uuid,uuid,uuid,integer) from public;
grant execute on function factact_private.request_provider_recipient_targets(uuid,uuid,uuid,uuid,uuid,integer) to factact_runtime;

create function factact_private.request_provider_recipient_target(
 p_tenant uuid,p_actor uuid,p_service uuid,p_contract uuid,p_binding uuid
) returns uuid language sql security definer set search_path=pg_catalog as $$
 select b.service_recipient_id from factact.contract_service_recipients b
 where (b.tenant_id,b.service_id,b.contract_profile_id,b.id)=(p_tenant,p_service,p_contract,p_binding)
  and factact_private.contract_recipient_is_effective(p_tenant,p_service,p_contract,b.service_recipient_id,b.id)
  and exists(select 1 from factact.service_request_participants p
   join factact.operators o on (o.tenant_id,o.id)=(p.tenant_id,p.actor_operator_id)
   join factact.service_request_channels c on (c.tenant_id,c.service_id,c.contract_profile_id)=(p.tenant_id,p.service_id,p.contract_profile_id)
   where (p.tenant_id,p.actor_operator_id,p.service_id,p.contract_profile_id)=(p_tenant,p_actor,p_service,p_contract)
    and p.party_role='PROVIDER' and p.enabled and p.can_create and p.can_read and c.enabled
    and o.status='ACTIVE' and not o.request_portal_only)
$$;
revoke all on function factact_private.request_provider_recipient_target(uuid,uuid,uuid,uuid,uuid) from public;
grant execute on function factact_private.request_provider_recipient_target(uuid,uuid,uuid,uuid,uuid) to factact_runtime;

create function factact_private.setup_person_recipient_candidates(
 p_session text,p_tenant uuid,p_service uuid,p_query text
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare result jsonb; previous_tenant text:=current_setting('factact.tenant_id',true);
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 if length(btrim(coalesce(p_query,''))) not between 1 and 100 or p_query ~ '[[:cntrl:]]' then
  raise exception 'invalid person search' using errcode='22023';end if;
 perform set_config('factact.tenant_id',p_tenant::text,true);
 if not exists(select 1 from factact.services s where (s.tenant_id,s.id)=(p_tenant,p_service) and s.status='ACTIVE')
 then raise exception 'recipient context unavailable' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.display_name) order by x.display_name,x.id),'[]')
 into result from (
  select p.id,p.display_name from factact.people p where p.tenant_id=p_tenant and p.lifecycle_status='ACTIVE'
   and strpos(lower(p.display_name),lower(btrim(p_query)))>0
  order by p.display_name,p.id limit 25
 ) x;
 perform set_config('factact.tenant_id',coalesce(previous_tenant,''),true);
 return result;
end $$;
revoke all on function factact_private.setup_person_recipient_candidates(text,uuid,uuid,text) from public;
grant execute on function factact_private.setup_person_recipient_candidates(text,uuid,uuid,text) to factact_runtime;

create function factact_private.setup_attach_person_recipient(
 p_session text,p_tenant uuid,p_service uuid,p_person uuid,p_id uuid,p_reason text
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; r uuid; previous_tenant text:=current_setting('factact.tenant_id',true);
begin
 a:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 if p_id is null or length(btrim(coalesce(p_reason,''))) not between 1 and 1000 or p_reason ~ '[[:cntrl:]]'
 then raise exception 'invalid recipient' using errcode='22023'; end if;
 perform set_config('factact.tenant_id',p_tenant::text,true);
 perform 1 from factact.services s join factact.people p on p.tenant_id=s.tenant_id
 where (s.tenant_id,s.id,p.id)=(p_tenant,p_service,p_person) and s.status='ACTIVE' and p.lifecycle_status='ACTIVE'
 for share of s,p;
 if not found then raise exception 'recipient context unavailable' using errcode='42501'; end if;
 insert into factact.service_recipients(id,tenant_id,service_id,recipient_type,recipient_id)
 values(p_id,p_tenant,p_service,'PERSON',p_person)
 on conflict(tenant_id,service_id,recipient_id) do nothing returning id into r;
 if r is null then
  select sr.id into r from factact.service_recipients sr where (sr.tenant_id,sr.service_id,sr.recipient_id)=(p_tenant,p_service,p_person)
   and sr.recipient_type='PERSON' and sr.status='ACTIVE';
  if r is null then raise exception 'recipient unavailable' using errcode='42501';end if;
 else
  insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,occurred_at,metadata_json)
  values(gen_random_uuid(),p_tenant,'SERVICE_RECIPIENT',r,'SERVICE_RECIPIENT_ATTACHED',a,clock_timestamp(),
   jsonb_build_object('serviceId',p_service,'personId',p_person,'reason',btrim(p_reason)));
 end if;
 perform set_config('factact.tenant_id',coalesce(previous_tenant,''),true);
 return r;
end $$;
revoke all on function factact_private.setup_attach_person_recipient(text,uuid,uuid,uuid,uuid,text) from public;
grant execute on function factact_private.setup_attach_person_recipient(text,uuid,uuid,uuid,uuid,text) to factact_runtime;

reset role;
revoke create on schema factact_private from factact_setup_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_setup_executor to %I with admin true, set false, inherit false',current_user);
 else
  execute format('revoke factact_setup_executor from %I granted by %I',current_user,current_user);
 end if;
end $$;

do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_portal_executor to %I with admin true, set true, inherit false',current_user);
 else
  execute format('grant factact_portal_executor to %I with set true, inherit false',current_user);
 end if;
end $$;
grant create on schema factact_private to factact_portal_executor;
set local role factact_portal_executor;
create function factact_private.portal_admin_list_scoped(
 p_session text,p_tenant uuid,p_service uuid,p_contract uuid,
 p_status text,p_role text,p_query text,p_cursor uuid,p_limit integer
) returns table(identity_id uuid,operator_id uuid,email text,status text,invited_until timestamptz,
 display_name text,role text,service_recipient_id uuid)
 language plpgsql security definer set search_path=pg_catalog as $$
declare prior_tenant text:=current_setting('factact.tenant_id',true);
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 if p_service is null or p_contract is null or p_limit is null or p_limit not between 1 and 51
  or p_status is null or p_status not in('CURRENT','INVITED','ACTIVE','REVOKED','ALL')
  or p_role is null or p_role not in('ALL','CONTRACT_PARTNER','RECIPIENT')
  or coalesce(length(p_query),0)>200 or p_query ~ '[[:cntrl:]]' then
  raise exception 'invalid portal list filter' using errcode='22023';
 end if;
 perform set_config('factact.tenant_id',p_tenant::text,true);
 if not exists(select 1 from factact_private.portal_admin_contexts(p_session,p_tenant) c
  where c.service_id=p_service and c.contract_profile_id=p_contract) then
  raise exception 'portal context unavailable' using errcode='42501';
 end if;
 return query
 select i.id,i.operator_id,i.email,i.status,i.invited_until,o.display_name,'CONTRACT_PARTNER'::text,null::uuid
 from factact_private.portal_identities i
 join factact.operators o on (o.tenant_id,o.id)=(i.tenant_id,i.operator_id)
 join factact.service_request_participants part
  on (part.tenant_id,part.actor_operator_id)=(i.tenant_id,i.operator_id)
  and part.service_id=p_service and part.contract_profile_id=p_contract and part.party_role='PARTNER'
 where i.tenant_id=p_tenant and p_role in('ALL','CONTRACT_PARTNER')
  and (p_status='ALL' or (p_status='CURRENT' and i.status<>'REVOKED') or i.status=p_status)
  and (p_cursor is null or i.id>p_cursor)
  and (strpos(lower(i.email),lower(coalesce(p_query,'')))>0
    or strpos(lower(o.display_name),lower(coalesce(p_query,'')))>0)
 order by i.id limit p_limit;
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
exception when others then
 perform set_config('factact.tenant_id',coalesce(prior_tenant,''),true);
 raise;
end $$;
revoke all on function factact_private.portal_admin_list_scoped(text,uuid,uuid,uuid,text,text,text,uuid,integer) from public;
grant execute on function factact_private.portal_admin_list_scoped(text,uuid,uuid,uuid,text,text,text,uuid,integer) to factact_runtime;
reset role;
revoke create on schema factact_private from factact_portal_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_portal_executor to %I with admin true, set false, inherit false',current_user);
 else
  execute format('revoke factact_portal_executor from %I granted by %I',current_user,current_user);
 end if;
end $$;
commit;
