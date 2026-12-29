begin;

-- Existing requests keep NULL targets. Recipient visibility must be explicitly linked.
alter table factact.service_requests
 add column service_recipient_id uuid,
 add column contract_service_recipient_id uuid,
 add constraint service_requests_recipient_pair_check
  check ((service_recipient_id is null) = (contract_service_recipient_id is null)),
 add constraint service_requests_recipient_binding_fkey
  foreign key (tenant_id,contract_service_recipient_id,service_id,contract_profile_id,service_recipient_id)
  references factact.contract_service_recipients
   (tenant_id,id,service_id,contract_profile_id,service_recipient_id);

alter table factact_private.portal_identities add constraint portal_identities_operator_tuple_key
 unique (tenant_id,id,operator_id);

-- The qualification expires independently of the underlying login identity.
create table factact_private.portal_recipient_qualifications (
 id uuid primary key,
 tenant_id uuid not null,
 identity_id uuid not null,
 operator_id uuid not null,
 service_id uuid not null,
 contract_profile_id uuid not null,
 service_recipient_id uuid not null,
 contract_service_recipient_id uuid not null,
 can_create boolean not null,
 can_read boolean not null,
 can_respond boolean not null,
 effective_from timestamptz not null,
 effective_until timestamptz,
 issued_at timestamptz not null,
 issued_by_operator_id uuid not null,
 revoked_at timestamptz,
 revoked_by_operator_id uuid,
 check (can_create or can_read),
 check (not can_respond or can_read),
 check (effective_until is null or effective_until > effective_from),
 check ((revoked_at is null) = (revoked_by_operator_id is null)),
 check (revoked_at is null or revoked_at >= issued_at),
 foreign key (tenant_id,identity_id,operator_id)
  references factact_private.portal_identities(tenant_id,id,operator_id),
 foreign key (tenant_id,contract_service_recipient_id,service_id,contract_profile_id,service_recipient_id)
  references factact.contract_service_recipients
   (tenant_id,id,service_id,contract_profile_id,service_recipient_id),
 foreign key (tenant_id,issued_by_operator_id) references factact.operators(tenant_id,id),
 foreign key (tenant_id,revoked_by_operator_id) references factact.operators(tenant_id,id)
);
create unique index portal_recipient_qualifications_one_unrevoked
 on factact_private.portal_recipient_qualifications(tenant_id,identity_id,contract_service_recipient_id)
 where revoked_at is null;
alter table factact_private.portal_recipient_qualifications enable row level security;
alter table factact_private.portal_recipient_qualifications force row level security;
revoke all on factact_private.portal_recipient_qualifications from public,factact_runtime,factact_portal_runtime;


do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_portal_executor to %I with admin true, set true, inherit false',current_user);
 else
  execute format('grant factact_portal_executor to %I with set true, inherit false',current_user);
 end if;
end $$;
grant create on schema factact_private to factact_portal_executor;
grant select,insert on factact_private.portal_recipient_qualifications to factact_portal_executor;
grant update(revoked_at,revoked_by_operator_id) on factact_private.portal_recipient_qualifications
 to factact_portal_executor;
create policy portal_executor_qualification_tenant on factact_private.portal_recipient_qualifications
 to factact_portal_executor using(tenant_id=factact.current_tenant_id())
 with check(tenant_id=factact.current_tenant_id());

set local role factact_portal_executor;
create function factact_private.portal_admin_issue_recipient_qualification(
 p_session text,p_tenant uuid,p_id uuid,p_identity uuid,p_service uuid,p_contract uuid,
 p_recipient uuid,p_binding uuid,p_create boolean,p_read boolean,p_respond boolean,p_until timestamptz
) returns uuid language plpgsql security definer set search_path=pg_catalog
 as $$
declare previous_tenant text:=current_setting('factact.tenant_id',true); a uuid; op uuid; at timestamptz;
begin
 a:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 select i.operator_id into op from factact_private.portal_identities i
 where i.tenant_id=p_tenant and i.id=p_identity;
 if not found then raise exception 'qualification unavailable' using errcode='42501'; end if;
 perform factact.lock_scoped_actor_authority(p_tenant,op);
 perform factact.lock_service_request_context(p_tenant,p_service,p_contract);
 if not factact_private.portal_identity_eligible(p_identity,true)
  or not factact_private.contract_recipient_is_effective(p_tenant,p_service,p_contract,p_recipient,p_binding)
  or not exists(select 1 from factact.service_request_channels c where
    (c.tenant_id,c.service_id,c.contract_profile_id)=(p_tenant,p_service,p_contract) and c.enabled)
 then raise exception 'qualification unavailable' using errcode='42501'; end if;
 at:=clock_timestamp();
 if p_until<=at or (p_create or p_read) is not true or (p_respond and not p_read)
 then raise exception 'invalid qualification' using errcode='22023'; end if;
 insert into factact_private.portal_recipient_qualifications(
  id,tenant_id,identity_id,operator_id,service_id,contract_profile_id,service_recipient_id,
  contract_service_recipient_id,can_create,can_read,can_respond,effective_from,effective_until,issued_by_operator_id,issued_at)
 values(p_id,p_tenant,p_identity,op,p_service,p_contract,p_recipient,p_binding,p_create,p_read,p_respond,at,p_until,a,at);
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),p_tenant,'PORTAL_QUALIFICATION',p_id,'PORTAL_RECIPIENT_QUALIFICATION_ISSUED',a,
  jsonb_build_object('bindingId',p_binding));
 perform set_config('factact.tenant_id',coalesce(previous_tenant,''),true);
 return p_id;
end $$;

create function factact_private.portal_admin_revoke_recipient_qualification(
 p_session text,p_tenant uuid,p_id uuid,p_service uuid,p_contract uuid
) returns boolean language plpgsql security definer set search_path=pg_catalog
 as $$
declare previous_tenant text:=current_setting('factact.tenant_id',true); a uuid; op uuid;
begin
 a:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 select q.operator_id into op from factact_private.portal_recipient_qualifications q
 where (q.tenant_id,q.id,q.service_id,q.contract_profile_id)=(p_tenant,p_id,p_service,p_contract);
 if not found then
  perform set_config('factact.tenant_id',coalesce(previous_tenant,''),true);
  return false;
 end if;
 perform factact.lock_scoped_actor_authority(p_tenant,op);
 perform factact.lock_service_request_context(p_tenant,p_service,p_contract);
 update factact_private.portal_recipient_qualifications
 set revoked_at=clock_timestamp(),revoked_by_operator_id=a
 where (tenant_id,id,service_id,contract_profile_id)=(p_tenant,p_id,p_service,p_contract) and revoked_at is null;
 if found then
  insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
  values(gen_random_uuid(),p_tenant,'PORTAL_QUALIFICATION',p_id,'PORTAL_RECIPIENT_QUALIFICATION_REVOKED',a,'{}');
 end if;
 perform set_config('factact.tenant_id',coalesce(previous_tenant,''),true);
 return true;
end $$;
revoke all on function
 factact_private.portal_admin_issue_recipient_qualification(text,uuid,uuid,uuid,uuid,uuid,uuid,uuid,boolean,boolean,boolean,timestamptz),
 factact_private.portal_admin_revoke_recipient_qualification(text,uuid,uuid,uuid,uuid) from public;
grant execute on function
 factact_private.portal_admin_issue_recipient_qualification(text,uuid,uuid,uuid,uuid,uuid,uuid,uuid,boolean,boolean,boolean,timestamptz),
 factact_private.portal_admin_revoke_recipient_qualification(text,uuid,uuid,uuid,uuid) to factact_runtime;
create function factact_private.portal_recipient_qualification_effective(
 p_tenant uuid,p_operator uuid,p_service uuid,p_contract uuid,p_binding uuid
) returns table(binding_id uuid,recipient_id uuid,can_create boolean,can_read boolean,can_respond boolean,service_id uuid,contract_profile_id uuid,recipient_name text)
 language sql security definer set search_path=pg_catalog as $$
 select q.contract_service_recipient_id,q.service_recipient_id,q.can_create,q.can_read,q.can_respond,q.service_id,q.contract_profile_id,
  factact_private.contract_recipient_label(q.tenant_id,q.service_id,q.contract_profile_id,q.service_recipient_id,q.contract_service_recipient_id)
 from factact_private.portal_recipient_qualifications q
 where (q.tenant_id,q.operator_id)=(p_tenant,p_operator)
  and (p_service is null or q.service_id=p_service) and (p_contract is null or q.contract_profile_id=p_contract)
  and q.tenant_id=factact.current_tenant_id()
  and (p_binding is null or q.contract_service_recipient_id=p_binding)
  and q.revoked_at is null and q.effective_from<=statement_timestamp()
  and (q.effective_until is null or statement_timestamp()<q.effective_until)
  and factact_private.portal_identity_eligible(q.identity_id,false)
  and factact_private.contract_recipient_is_effective(q.tenant_id,q.service_id,q.contract_profile_id,
    q.service_recipient_id,q.contract_service_recipient_id)
$$;
revoke all on function factact_private.portal_recipient_qualification_effective(uuid,uuid,uuid,uuid,uuid) from public;
grant execute on function factact_private.portal_recipient_qualification_effective(uuid,uuid,uuid,uuid,uuid) to factact_portal_runtime;

create function factact_private.portal_admin_recipient_qualifications(
 p_session text,p_tenant uuid,p_service uuid,p_contract uuid,p_identity uuid,p_after uuid,p_limit integer
) returns table(id uuid,binding_id uuid,recipient_id uuid,can_create boolean,can_read boolean,can_respond boolean,
 effective_until timestamptz,status text)
 language plpgsql security definer set search_path=pg_catalog as $$
declare previous_tenant text:=current_setting('factact.tenant_id',true);
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 if p_limit is null or p_limit not between 1 and 51 then
  raise exception 'invalid qualification page' using errcode='22023';
 end if;
 perform set_config('factact.tenant_id',p_tenant::text,true);
 return query select q.id,q.contract_service_recipient_id,q.service_recipient_id,q.can_create,q.can_read,q.can_respond,
  q.effective_until,case when q.revoked_at is not null then 'REVOKED'
    when e.binding_id is not null then 'EFFECTIVE' else 'INACTIVE' end
 from factact_private.portal_recipient_qualifications q
 left join lateral factact_private.portal_recipient_qualification_effective(
  q.tenant_id,q.operator_id,q.service_id,q.contract_profile_id,q.contract_service_recipient_id) e
  on q.revoked_at is null
 where (q.tenant_id,q.service_id,q.contract_profile_id,q.identity_id)=(p_tenant,p_service,p_contract,p_identity)
  and (p_after is null or p_after<q.id)
 order by q.id limit p_limit;
 perform set_config('factact.tenant_id',coalesce(previous_tenant,''),true);
end $$;
revoke all on function factact_private.portal_admin_recipient_qualifications(text,uuid,uuid,uuid,uuid,uuid,integer) from public;
grant execute on function factact_private.portal_admin_recipient_qualifications(text,uuid,uuid,uuid,uuid,uuid,integer) to factact_runtime;

-- Resolve recipients only for an explicitly linked request. The effective
-- predicate is reused for insertion, unread visibility and the worker recheck.
create function factact_private.portal_request_recipient_readers(
 p_tenant uuid,p_service uuid,p_contract uuid,p_binding uuid
) returns table(operator_id uuid)
 language sql security definer set search_path=pg_catalog as $$
 select distinct q.operator_id
 from factact_private.portal_recipient_qualifications q
 cross join lateral factact_private.portal_recipient_qualification_effective(
  p_tenant,q.operator_id,p_service,p_contract,p_binding) effective
 where p_binding is not null and q.tenant_id=factact.current_tenant_id()
  and (q.tenant_id,q.service_id,q.contract_profile_id,q.contract_service_recipient_id)
   =(p_tenant,p_service,p_contract,p_binding)
  and q.revoked_at is null and q.can_read and effective.can_read
$$;
revoke all on function factact_private.portal_request_recipient_readers(uuid,uuid,uuid,uuid) from public;
grant execute on function factact_private.portal_request_recipient_readers(uuid,uuid,uuid,uuid)
 to factact_runtime,factact_portal_runtime;

create function factact_private.portal_admin_invite_recipient(
 p_session text,p_tenant uuid,p_operator uuid,p_identity uuid,p_email text,p_name text,
 p_qualification uuid,p_service uuid,p_contract uuid,p_recipient uuid,p_binding uuid,
 p_create boolean,p_read boolean,p_respond boolean,p_until timestamptz
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; previous_tenant text:=current_setting('factact.tenant_id',true);
begin
 a:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 if p_email is null or p_email<>lower(p_email) or length(p_email)>254
  or p_email !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+$' or p_email ~ '@atlib[.]jp$'
  or length(btrim(coalesce(p_name,''))) not between 1 and 500 then
  raise exception 'invalid portal invite' using errcode='22023';
 end if;
 perform set_config('factact.tenant_id',p_tenant::text,true);
 perform factact.lock_scoped_actor_authority(p_tenant,p_operator);
 perform factact.lock_service_request_context(p_tenant,p_service,p_contract);
 -- Existing identities must use explicit qualification issuance instead.
 insert into factact.operators(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only)
 values(p_operator,p_tenant,p_email,btrim(p_name),'ACTIVE','SCOPED',true);
 insert into factact_private.portal_identities(id,tenant_id,operator_id,email,status,invited_until)
 values(p_identity,p_tenant,p_operator,p_email,'INVITED',clock_timestamp()+interval '24 hours');
 perform factact_private.portal_admin_issue_recipient_qualification(p_session,p_tenant,p_qualification,
  p_identity,p_service,p_contract,p_recipient,p_binding,p_create,p_read,p_respond,p_until);
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),p_tenant,'OPERATOR',p_operator,'PORTAL_IDENTITY_INVITED',a,
  jsonb_build_object('identityId',p_identity,'serviceId',p_service,'contractProfileId',p_contract,'bindingId',p_binding));
 perform set_config('factact.tenant_id',coalesce(previous_tenant,''),true);
 return p_identity;
end $$;
revoke all on function factact_private.portal_admin_invite_recipient(
 text,uuid,uuid,uuid,text,text,uuid,uuid,uuid,uuid,uuid,boolean,boolean,boolean,timestamptz) from public;
grant execute on function factact_private.portal_admin_invite_recipient(
 text,uuid,uuid,uuid,text,text,uuid,uuid,uuid,uuid,uuid,boolean,boolean,boolean,timestamptz) to factact_runtime;

create or replace function factact_private.portal_admin_list_scoped(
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
 select i.id,i.operator_id,i.email,i.status,i.invited_until,o.display_name,
  case when part.present then 'CONTRACT_PARTNER' else 'RECIPIENT' end,
  case when not part.present then recipient.recipient_id end
 from factact_private.portal_identities i
 join factact.operators o on (o.tenant_id,o.id)=(i.tenant_id,i.operator_id)
 cross join lateral (select p_role in('ALL','CONTRACT_PARTNER') and exists(
  select 1 from factact.service_request_participants p
  where (p.tenant_id,p.actor_operator_id,p.service_id,p.contract_profile_id)=(i.tenant_id,i.operator_id,p_service,p_contract)
   and p.party_role='PARTNER') as present) part
 left join lateral (
  select q.service_recipient_id recipient_id from factact_private.portal_recipient_qualifications q
  where p_role in('ALL','RECIPIENT')
   and (q.tenant_id,q.identity_id,q.service_id,q.contract_profile_id)=(i.tenant_id,i.id,p_service,p_contract)
  order by (q.revoked_at is null) desc,q.id limit 1
 ) recipient on true
 where i.tenant_id=p_tenant and (part.present or recipient.recipient_id is not null)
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
create function factact_private.portal_admin_existing_identity(
 p_session text,p_tenant uuid,p_service uuid,p_contract uuid,p_email text
) returns table(identity_id uuid,display_name text)
 language plpgsql security definer set search_path=pg_catalog as $$
declare previous_tenant text:=current_setting('factact.tenant_id',true);
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 if p_email is null or p_email<>lower(p_email) or length(p_email)>254
  or p_email !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+$' or p_email ~ '@atlib[.]jp$'
 then raise exception 'invalid portal lookup' using errcode='22023'; end if;
 perform set_config('factact.tenant_id',p_tenant::text,true);
 if not exists(select 1 from factact_private.portal_admin_contexts(p_session,p_tenant) c
  where (c.service_id,c.contract_profile_id)=(p_service,p_contract))
 then raise exception 'portal context unavailable' using errcode='42501'; end if;
 return query select i.id,o.display_name
 from factact_private.portal_identities i
 join factact.operators o on (o.tenant_id,o.id)=(i.tenant_id,i.operator_id)
 where i.tenant_id=p_tenant and i.email=p_email and i.status='ACTIVE'
  and factact_private.portal_identity_eligible(i.id,false);
 perform set_config('factact.tenant_id',coalesce(previous_tenant,''),true);
end $$;
revoke all on function factact_private.portal_admin_existing_identity(text,uuid,uuid,uuid,text) from public;
grant execute on function factact_private.portal_admin_existing_identity(text,uuid,uuid,uuid,text) to factact_runtime;

create function factact_private.portal_admin_identity_impact(p_session text,p_tenant uuid,p_identity uuid)
returns table(service_name text,contract_start timestamptz,role text)
language plpgsql security definer set search_path=pg_catalog as $$
declare previous_tenant text:=current_setting('factact.tenant_id',true);
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 if not exists(select 1 from factact_private.portal_identities i where (i.tenant_id,i.id)=(p_tenant,p_identity))
 then raise exception 'portal identity unavailable' using errcode='42501';end if;
 return query
 select s.name, c.effective_from, scopes.role
 from (
  select p.service_id,p.contract_profile_id,'CONTRACT_PARTNER'::text role
  from factact_private.portal_identities i
  join factact.service_request_participants p on (p.tenant_id,p.actor_operator_id)=(i.tenant_id,i.operator_id)
  where (i.tenant_id,i.id)=(p_tenant,p_identity) and p.party_role='PARTNER' and p.enabled
  union
  select q.service_id,q.contract_profile_id,'RECIPIENT'::text
  from factact_private.portal_recipient_qualifications q
  where (q.tenant_id,q.identity_id)=(p_tenant,p_identity) and q.revoked_at is null
 ) scopes
 join factact.services s on (s.tenant_id,s.id)=(p_tenant,scopes.service_id)
 join factact.contract_profiles c on (c.tenant_id,c.service_id,c.id)=(p_tenant,scopes.service_id,scopes.contract_profile_id)
 order by s.name,c.effective_from,scopes.role;
 perform set_config('factact.tenant_id',coalesce(previous_tenant,''),true);
end $$;
revoke all on function factact_private.portal_admin_identity_impact(text,uuid,uuid) from public;
grant execute on function factact_private.portal_admin_identity_impact(text,uuid,uuid) to factact_runtime;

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
