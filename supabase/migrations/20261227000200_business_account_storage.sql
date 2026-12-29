begin;
-- Account identifiers describe verified business records, not login credentials.
create table factact.applications (
 id uuid primary key, tenant_id uuid not null references factact.tenants(id),
 name text not null check(length(btrim(name)) between 1 and 200 and name !~ '[[:cntrl:]]'),
 namespace_key text not null check(namespace_key=btrim(namespace_key)
  and length(namespace_key) between 1 and 200 and namespace_key !~ '[[:cntrl:]]'),
 created_at timestamptz not null, source_change_id uuid not null,
 unique(tenant_id,id), unique(tenant_id,namespace_key),
 foreign key(tenant_id,source_change_id) references factact.changes(tenant_id,id)
);
create table factact.business_accounts (
 id uuid primary key, tenant_id uuid not null references factact.tenants(id),
 application_id uuid not null,
 account_identifier text not null check(account_identifier=btrim(account_identifier)
  and length(account_identifier) between 1 and 320 and account_identifier !~ '[[:cntrl:]]'),
 created_at timestamptz not null, source_change_id uuid not null,
 unique(tenant_id,id), unique(tenant_id,application_id,account_identifier),
 foreign key(tenant_id,application_id) references factact.applications(tenant_id,id),
 foreign key(tenant_id,source_change_id) references factact.changes(tenant_id,id)
);
create table factact.business_account_assignments (
 id uuid primary key, tenant_id uuid not null references factact.tenants(id),
 account_id uuid not null, organization_id uuid, person_id uuid,
 status text not null check(status in ('ACTIVE','ENDED')),
 effective_from timestamptz not null, effective_to timestamptz,
 started_by_change_id uuid not null, ended_by_change_id uuid,
 verified_at timestamptz not null, created_at timestamptz not null,
 unique(tenant_id,id), check(num_nonnulls(organization_id,person_id)=1),
 check((status='ACTIVE' and effective_to is null and ended_by_change_id is null)
   or (status='ENDED' and effective_to is not null and effective_to>=effective_from and ended_by_change_id is not null)),
 foreign key(tenant_id,account_id) references factact.business_accounts(tenant_id,id),
 foreign key(tenant_id,organization_id) references factact.organizations(tenant_id,id),
 foreign key(tenant_id,person_id) references factact.people(tenant_id,id),
 foreign key(tenant_id,started_by_change_id) references factact.changes(tenant_id,id),
 foreign key(tenant_id,ended_by_change_id) references factact.changes(tenant_id,id)
);
create unique index business_account_active_organization on factact.business_account_assignments
 (tenant_id,account_id,organization_id) where status='ACTIVE' and organization_id is not null;
create unique index business_account_active_person on factact.business_account_assignments
 (tenant_id,account_id,person_id) where status='ACTIVE' and person_id is not null;
create table factact.business_account_change_requests (
 id uuid primary key, tenant_id uuid not null references factact.tenants(id),
 service_id uuid not null, contract_profile_id uuid not null, service_recipient_id uuid not null,
 binding_id uuid not null, actor_operator_id uuid not null,
 organization_id uuid, person_id uuid,
 owner_id uuid generated always as (coalesce(organization_id,person_id)) stored,
 owner_type text generated always as (case when organization_id is not null then 'ORGANIZATION' else 'PERSON' end) stored,
 operation text not null check(operation in ('ADD','REPLACE','RETIRE')),
 assignment_id uuid, previous_status text, previous_effective_from timestamptz, previous_account_id uuid,
 application_id uuid, application_name text, namespace_key text, account_identifier text,
 source_label text not null check(length(btrim(source_label)) between 1 and 200 and source_label !~ '[[:cntrl:]]'),
 reason text not null check(length(btrim(reason)) between 1 and 1000 and reason !~ '[[:cntrl:]]'),
 created_at timestamptz not null,
 unique(tenant_id,id), unique(tenant_id,id,owner_id,actor_operator_id,owner_type),
 check(num_nonnulls(organization_id,person_id)=1),
 check((operation='ADD' and num_nonnulls(assignment_id,previous_status,previous_effective_from,previous_account_id)=0)
   or (operation<>'ADD' and assignment_id is not null and previous_status is not null and previous_status='ACTIVE'
       and previous_effective_from is not null and previous_account_id is not null)),
 check((operation='RETIRE' and num_nonnulls(application_id,application_name,namespace_key,account_identifier)=0)
   or (operation<>'RETIRE' and account_identifier is not null
       and ((application_id is not null and application_name is null and namespace_key is null)
           or (application_id is null and application_name is not null and namespace_key is not null)))),
 check(application_name is null or (length(btrim(application_name)) between 1 and 200 and application_name !~ '[[:cntrl:]]')),
 check(namespace_key is null or (namespace_key=btrim(namespace_key)
   and length(namespace_key) between 1 and 200 and namespace_key !~ '[[:cntrl:]]')),
 check(account_identifier is null or (account_identifier=btrim(account_identifier)
   and length(account_identifier) between 1 and 320 and account_identifier !~ '[[:cntrl:]]')),
 foreign key(tenant_id,binding_id,service_id,contract_profile_id,service_recipient_id)
   references factact.contract_service_recipients(tenant_id,id,service_id,contract_profile_id,service_recipient_id),
 foreign key(tenant_id,actor_operator_id) references factact.operators(tenant_id,id),
 foreign key(tenant_id,organization_id) references factact.organizations(tenant_id,id),
 foreign key(tenant_id,person_id) references factact.people(tenant_id,id),
 foreign key(tenant_id,assignment_id) references factact.business_account_assignments(tenant_id,id),
 foreign key(tenant_id,application_id) references factact.applications(tenant_id,id),
 foreign key(tenant_id,previous_account_id) references factact.business_accounts(tenant_id,id)
);
create trigger business_account_source_immutable before update or delete on factact.business_account_change_requests
 for each row execute function factact_private.reject_contact_add_source_mutation();
do $$
declare table_name text;
begin
 foreach table_name in array array['applications','business_accounts','business_account_assignments','business_account_change_requests'] loop
  execute format('alter table factact.%I enable row level security',table_name);
  execute format('alter table factact.%I force row level security',table_name);
  execute format('revoke all on factact.%I from public,factact_runtime,factact_portal_runtime',table_name);
 end loop;
end $$;

-- Extend the existing Change sum type without redefining any legacy branch.
alter table factact.changes
 add column business_account_change_request_id uuid,
 add column business_account_owner_id uuid;
do $$
declare old_kind text; old_sources text;
begin
 select pg_get_expr(conbin,conrelid) into strict old_kind
 from pg_constraint where conrelid='factact.changes'::regclass and conname='changes_change_kind_check';
 select pg_get_expr(conbin,conrelid) into strict old_sources
 from pg_constraint where conrelid='factact.changes'::regclass and conname='changes_exactly_one_source_check';
 alter table factact.changes drop constraint changes_change_kind_check,drop constraint changes_exactly_one_source_check;
 execute format(
  'alter table factact.changes add constraint changes_change_kind_check check ((%s) or change_kind=%L)',
  old_kind,'BUSINESS_ACCOUNT_RELATION');
 execute format($check$
  alter table factact.changes add constraint changes_exactly_one_source_check check (
   (business_account_change_request_id is null and business_account_owner_id is null and (%s))
   or (business_account_change_request_id is not null and business_account_owner_id is not null
     and work_id is null and action_id is null and registry_edit_request_id is null
     and device_change_request_id is null and device_subject_id is null
     and initial_organization_import_request_id is null and import_organization_subject_id is null
     and contact_point_add_request_id is null and contact_point_owner_id is null
     and affiliated_person_add_request_id is null and new_person_subject_id is null
     and contact_point_lifecycle_request_id is null and contact_point_subject_id is null
     and proposed_by_operator_id is not null
     and change_kind='BUSINESS_ACCOUNT_RELATION' and change_type='KNOWLEDGE_STATE_CHANGE'
     and ((subject_type='PERSON' and subject_id is not null and subject_id=business_account_owner_id)
       or (subject_type='ORGANIZATION' and subject_id is null))))
 $check$,old_sources);
end $$;
alter table factact.changes
 add constraint business_account_source_fk foreign key
  (tenant_id,business_account_change_request_id,business_account_owner_id,proposed_by_operator_id,subject_type)
  references factact.business_account_change_requests(tenant_id,id,owner_id,actor_operator_id,owner_type),
 add constraint business_account_change_unique unique(tenant_id,business_account_change_request_id),
 add constraint business_account_two_actor_check check(business_account_change_request_id is null or
  ((verified_by_operator_id is null or verified_by_operator_id<>proposed_by_operator_id)
   and (committed_by_operator_id is null or committed_by_operator_id<>proposed_by_operator_id)
   and (status<>'COMMITTED' or (verified_by_operator_id is not null and committed_by_operator_id is not null))));
create policy business_account_runtime_select_deny on factact.changes as restrictive for select to factact_runtime
 using(business_account_change_request_id is null and business_account_owner_id is null);
create policy business_account_runtime_insert_deny on factact.changes as restrictive for insert to factact_runtime
 with check(business_account_change_request_id is null and business_account_owner_id is null);
create policy business_account_runtime_update_deny on factact.changes as restrictive for update to factact_runtime
 using(business_account_change_request_id is null and business_account_owner_id is null)
 with check(business_account_change_request_id is null and business_account_owner_id is null);

do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_setup_executor to %I with admin true, set true, inherit false',current_user);
  execute format('grant factact_contact_executor to %I with admin true, set true, inherit false',current_user);
 else
  execute format('grant factact_setup_executor to %I with set true, inherit false',current_user);
  execute format('grant factact_contact_executor to %I with set true, inherit false',current_user);
 end if;
end $$;
grant create on schema factact_private to factact_setup_executor;
set local role factact_setup_executor;
create function factact_private.contract_recipient_effective_binding(t uuid,s uuid,c uuid,r uuid)
returns uuid language sql security definer set search_path=pg_catalog as $$
 select b.id from factact.contract_service_recipients b
 where (b.tenant_id,b.service_id,b.contract_profile_id,b.service_recipient_id)=(t,s,c,r)
  and b.status='ACTIVE' and factact_private.contract_recipient_is_effective(t,s,c,r,b.id)
$$;
revoke all on function factact_private.contract_recipient_effective_binding(uuid,uuid,uuid,uuid) from public;
grant execute on function factact_private.contract_recipient_effective_binding(uuid,uuid,uuid,uuid) to factact_contact_executor;
reset role;
revoke create on schema factact_private from factact_setup_executor;
grant create on schema factact,factact_private to factact_contact_executor;
grant select(recipient_id) on factact.service_recipients to factact_contact_executor;
grant select on factact.applications,factact.business_accounts,factact.business_account_assignments to factact_contact_executor;
create policy business_application_executor_read on factact.applications for select to factact_contact_executor
 using(tenant_id=factact.current_tenant_id());
create policy business_account_executor_read on factact.business_accounts for select to factact_contact_executor
 using(tenant_id=factact.current_tenant_id());
create policy business_assignment_executor_read on factact.business_account_assignments for select to factact_contact_executor
 using(tenant_id=factact.current_tenant_id());
set local role factact_contact_executor;

create function factact_private.business_account_scope(
 t uuid,a uuid,s uuid,c uuid,r uuid,k text,o uuid,ops text[]
) returns boolean language sql volatile set search_path=pg_catalog as $$
 select coalesce(t=factact.current_tenant_id()
  and exists(select 1 from factact.operators op
   where (op.tenant_id,op.id)=(t,a) and op.status='ACTIVE'
    and op.read_authority_mode='SCOPED' and not op.request_portal_only)
  and exists(select 1 from factact.service_recipients sr
   where (sr.tenant_id,sr.service_id,sr.id)=(t,s,r)
    and ((k='ORGANIZATION' and sr.recipient_type='ORGANIZATION' and sr.recipient_organization_id=o)
     or (k='PERSON' and exists(select 1 from factact.people p
      where (p.tenant_id,p.id)=(t,o) and p.lifecycle_status='ACTIVE'
       and ((sr.recipient_type='PERSON' and sr.recipient_id=p.id)
        or (sr.recipient_type='ORGANIZATION' and sr.recipient_organization_id=p.organization_id))))))
  and not exists(select 1 from factact_private.operator_policy_activation_events e
   where (e.tenant_id,e.service_id)=(t,s))
  and not exists(select 1 from unnest(ops) as requested(operation) where not exists(
   select 1 from factact.scoped_actor_grants g
   where (g.tenant_id,g.actor_operator_id,g.service_id,g.contract_profile_id)=(t,a,s,c)
    and g.object_kind='REGISTRY' and requested.operation=any(g.operations) and g.status='ACTIVE'
    and g.effective_from<=statement_timestamp()
    and (g.effective_until is null or g.effective_until>statement_timestamp())
    and (g.scope_kind='SERVICE' or (g.scope_kind='SERVICE_RECIPIENT' and g.service_recipient_id=r)))),false)
$$;
revoke all on function factact_private.business_account_scope(uuid,uuid,uuid,uuid,uuid,text,uuid,text[]) from public;

create function factact.business_account_list_session(
 p_session text,p_service uuid,p_contract uuid,p_recipient uuid,p_kind text,p_owner uuid,p_limit integer,p_cursor uuid
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid; a uuid; b uuid; result jsonb;
begin
 if p_service is null or p_contract is null or p_recipient is null or p_owner is null
  or p_kind is null or p_kind not in ('ORGANIZATION','PERSON')
  or p_limit is null or p_limit not between 1 and 50 then
  raise exception 'invalid account list input' using errcode='22023';
 end if;
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or not factact_private.business_account_scope(t,a,p_service,p_contract,p_recipient,p_kind,p_owner,array['READ'])
 then raise exception 'business account context unavailable' using errcode='42501'; end if;
 -- Binding lookup is delegated to the existing management executor using a narrowly scoped helper.
 select factact_private.contract_recipient_effective_binding(t,p_service,p_contract,p_recipient) into b;
 if b is null then raise exception 'business account context unavailable' using errcode='42501'; end if;
 with page as (
  select a.id,a.status,a.verified_at,a.effective_from,a.effective_to,sys.id application_id,
   sys.name,sys.namespace_key,acct.account_identifier
  from factact.business_account_assignments a
  join factact.business_accounts acct on (acct.tenant_id,acct.id)=(a.tenant_id,a.account_id)
  join factact.applications sys on (sys.tenant_id,sys.id)=(acct.tenant_id,acct.application_id)
  where a.tenant_id=t and ((p_kind='PERSON' and a.person_id=p_owner)
   or (p_kind='ORGANIZATION' and a.organization_id=p_owner))
   and (p_cursor is null or a.id>p_cursor)
  order by a.id limit p_limit+1
 ), items as (select * from page order by id limit p_limit)
 select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object(
   'assignmentId',id,'status',status,'verifiedAt',verified_at,'effectiveFrom',effective_from,'effectiveTo',effective_to,
   'applicationId',application_id,'applicationName',name,'namespaceKey',namespace_key,'accountIdentifier',account_identifier) order by id) from items),'[]'),
  'nextCursor',case when (select count(*) from page)>p_limit then (select id from items order by id desc limit 1) end)
 into result;
 return result;
end $$;
revoke all on function factact.business_account_list_session(text,uuid,uuid,uuid,text,uuid,integer,uuid) from public;
grant execute on function factact.business_account_list_session(text,uuid,uuid,uuid,text,uuid,integer,uuid) to factact_runtime;
reset role;
revoke create on schema factact,factact_private from factact_contact_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_setup_executor to %I with admin true, set false, inherit false',current_user);
  execute format('grant factact_contact_executor to %I with admin true, set false, inherit false',current_user);
 else
  execute format('revoke factact_setup_executor from %I granted by %I',current_user,current_user);
  execute format('revoke factact_contact_executor from %I granted by %I',current_user,current_user);
 end if;
end $$;

do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set true, inherit false',current_user);
 else
  execute format('grant factact_contact_executor to %I with set true, inherit false',current_user);
 end if;
end $$;
grant create on schema factact,factact_private to factact_contact_executor;
grant execute on function factact.lock_service_request_context(uuid,uuid,uuid) to factact_contact_executor;
grant select,insert on factact.business_account_change_requests to factact_contact_executor;
grant insert on factact.applications,factact.business_accounts,factact.business_account_assignments to factact_contact_executor;
grant update(status,effective_to,ended_by_change_id) on factact.business_account_assignments to factact_contact_executor;
create policy business_source_executor on factact.business_account_change_requests to factact_contact_executor
 using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id());
create policy business_application_executor_insert on factact.applications for insert to factact_contact_executor
 with check(tenant_id=factact.current_tenant_id());
create policy business_account_executor_insert on factact.business_accounts for insert to factact_contact_executor
 with check(tenant_id=factact.current_tenant_id());
create policy business_assignment_executor_insert on factact.business_account_assignments for insert to factact_contact_executor
 with check(tenant_id=factact.current_tenant_id());
create policy business_assignment_executor_end on factact.business_account_assignments for update to factact_contact_executor
 using(tenant_id=factact.current_tenant_id() and status='ACTIVE')
 with check(tenant_id=factact.current_tenant_id() and status='ENDED');
set local role factact_contact_executor;

create function factact_private.business_account_operations(op text)
returns text[] language sql immutable set search_path=pg_catalog as $$
 select case when op='ADD' then array['READ','CREATE'] else array['READ','UPDATE'] end
$$;
revoke all on function factact_private.business_account_operations(text) from public;

create function factact_private.business_account_lock_owner(t uuid,s uuid,c uuid,r uuid,k text,o uuid)
returns boolean language plpgsql set search_path=pg_catalog as $$
declare recipient record;
begin
 select sr.recipient_type,sr.recipient_organization_id,sr.recipient_id into recipient from factact.service_recipients sr
 where (sr.tenant_id,sr.service_id,sr.id)=(t,s,r) and sr.status='ACTIVE' for share;
 if not found then return false; end if;
 if recipient.recipient_type='ORGANIZATION' then
  return factact_private.contact_add_lock_context(t,s,c,r,recipient.recipient_organization_id,
   case when k='PERSON' then o end);
 end if;
 if k<>'PERSON' or recipient.recipient_id is distinct from o then return false; end if;
 perform 1 from factact.tenants ten join factact.services svc on svc.tenant_id=ten.id
 join factact.contract_profiles cp on cp.tenant_id=ten.id and cp.service_id=svc.id
 join factact.people p on p.tenant_id=ten.id
 where ten.id=t and ten.status='ACTIVE' and svc.id=s and svc.status='ACTIVE'
  and cp.id=c and cp.status='ACTIVE' and p.id=o and p.lifecycle_status='ACTIVE'
 for share of ten,svc,cp,p;
 return found;
end $$;
revoke all on function factact_private.business_account_lock_owner(uuid,uuid,uuid,uuid,text,uuid) from public;

create function factact.business_account_propose_session(
 p_session text,p_request uuid,p_service uuid,p_contract uuid,p_recipient uuid,p_payload jsonb
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare
 t uuid; a uuid; b uuid; k text; o uuid; op text; app_id uuid; app_name text; ns text;
 ident text; old_id uuid; source text; why text; change_id uuid; at_time timestamptz;
 prior factact.business_account_change_requests%rowtype;
 old factact.business_account_assignments%rowtype; ref jsonb;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then
  raise exception 'business account context unavailable' using errcode='42501'; end if;
 if p_request is null or p_service is null or p_contract is null or p_recipient is null
  or jsonb_typeof(p_payload) is distinct from 'object'
  or (p_payload - array['owner','operation','applicationRef','accountIdentifier','assignmentId','sourceLabel','reason'])<>'{}'::jsonb
  or jsonb_typeof(p_payload->'owner') is distinct from 'object'
  or ((p_payload->'owner')-array['kind','id'])<>'{}'::jsonb
  or jsonb_typeof(p_payload->'owner'->'kind') is distinct from 'string'
  or jsonb_typeof(p_payload->'owner'->'id') is distinct from 'string'
  or jsonb_typeof(p_payload->'operation') is distinct from 'string'
  or jsonb_typeof(p_payload->'sourceLabel') is distinct from 'string'
  or jsonb_typeof(p_payload->'reason') is distinct from 'string' then
  raise exception 'invalid account source' using errcode='22023'; end if;
 k:=p_payload->'owner'->>'kind';o:=(p_payload->'owner'->>'id')::uuid;
 op:=p_payload->>'operation';source:=p_payload->>'sourceLabel';why:=p_payload->>'reason';
 if k not in ('ORGANIZATION','PERSON') or op not in ('ADD','REPLACE','RETIRE')
  or length(btrim(source)) not between 1 and 200 or length(btrim(why)) not between 1 and 1000
  or source ~ '[[:cntrl:]]' or why ~ '[[:cntrl:]]'
  or (op='ADD' and p_payload?'assignmentId')
  or (op<>'ADD' and jsonb_typeof(p_payload->'assignmentId') is distinct from 'string')
  or (op='RETIRE' and p_payload ?| array['applicationRef','accountIdentifier']) then
  raise exception 'invalid account source' using errcode='22023'; end if;
 if op<>'ADD' then old_id:=(p_payload->>'assignmentId')::uuid; end if;
 if op<>'RETIRE' then
  ref:=p_payload->'applicationRef';ident:=p_payload->>'accountIdentifier';
  if jsonb_typeof(ref) is distinct from 'object' or (ref-array['applicationId','name','namespaceKey'])<>'{}'::jsonb
   or jsonb_typeof(p_payload->'accountIdentifier') is distinct from 'string'
   or length(btrim(ident)) not between 1 and 320 or ident ~ '[[:cntrl:]]' then
   raise exception 'invalid account identifier' using errcode='22023'; end if;
  ident:=btrim(ident);
  if ref?'applicationId' then
   if (ref ?| array['name','namespaceKey']) or jsonb_typeof(ref->'applicationId') is distinct from 'string' then
    raise exception 'invalid application reference' using errcode='22023'; end if;
   app_id:=(ref->>'applicationId')::uuid;
  else
   app_name:=ref->>'name';ns:=ref->>'namespaceKey';
   if jsonb_typeof(ref->'name') is distinct from 'string' or jsonb_typeof(ref->'namespaceKey') is distinct from 'string'
    or length(btrim(app_name)) not between 1 and 200 or length(btrim(ns)) not between 1 and 200
    or app_name ~ '[[:cntrl:]]' or ns ~ '[[:cntrl:]]' then
    raise exception 'invalid application namespace' using errcode='22023'; end if;
   app_name:=btrim(app_name);ns:=btrim(ns);
  end if;
 end if;
 perform factact.lock_scoped_actor_authority(t,a);
 perform factact.lock_service_request_context(t,p_service,p_contract);
 perform pg_advisory_xact_lock(hashtextextended('factact:operator-policy:'||t::text||':'||p_service::text,0));
 perform pg_advisory_xact_lock(hashtextextended('factact:business-account-request:'||t::text||':'||p_request::text,0));
 if not factact_private.business_account_lock_owner(t,p_service,p_contract,p_recipient,k,o) then
  raise exception 'business account context unavailable' using errcode='42501'; end if;
 b:=factact_private.contract_recipient_effective_binding(t,p_service,p_contract,p_recipient);
 if b is null or not factact_private.business_account_scope(t,a,p_service,p_contract,p_recipient,k,o,factact_private.business_account_operations(op)) then
  raise exception 'business account context unavailable' using errcode='42501'; end if;
 select * into prior from factact.business_account_change_requests where tenant_id=t and id=p_request;
 if found then
  if (prior.actor_operator_id,prior.service_id,prior.contract_profile_id,prior.service_recipient_id,prior.binding_id,
    prior.owner_type,prior.owner_id,prior.operation,prior.assignment_id,prior.application_id,prior.application_name,
    prior.namespace_key,prior.account_identifier,prior.source_label,prior.reason)
   is distinct from (a,p_service,p_contract,p_recipient,b,k,o,op,old_id,app_id,app_name,ns,ident,btrim(source),btrim(why)) then
   raise exception 'account retry conflict' using errcode='23505'; end if;
  select id into strict change_id from factact.changes where tenant_id=t and business_account_change_request_id=p_request;
  return change_id;
 end if;
 if old_id is not null then
  select * into old from factact.business_account_assignments v
   where v.tenant_id=t and v.id=old_id and v.status='ACTIVE'
    and ((k='PERSON' and v.person_id=o) or (k='ORGANIZATION' and v.organization_id=o)) for share;
  if not found then raise exception 'business account context unavailable' using errcode='42501'; end if;
 end if;
 if app_id is not null and not exists(
  select 1 from factact.business_accounts ba join factact.business_account_assignments v
   on (v.tenant_id,v.account_id)=(ba.tenant_id,ba.id)
  where ba.tenant_id=t and ba.application_id=app_id
   and ((k='PERSON' and v.person_id=o) or (k='ORGANIZATION' and v.organization_id=o))
 ) then raise exception 'business account context unavailable' using errcode='42501'; end if;
 at_time:=clock_timestamp();change_id:=gen_random_uuid();
 insert into factact.business_account_change_requests(id,tenant_id,service_id,contract_profile_id,service_recipient_id,binding_id,
  actor_operator_id,organization_id,person_id,operation,assignment_id,previous_status,previous_effective_from,previous_account_id,
  application_id,application_name,namespace_key,account_identifier,source_label,reason,created_at)
 values(p_request,t,p_service,p_contract,p_recipient,b,a,case when k='ORGANIZATION' then o end,
  case when k='PERSON' then o end,op,old_id,old.status,old.effective_from,old.account_id,
  app_id,app_name,ns,ident,btrim(source),btrim(why),at_time);
 insert into factact.changes(id,tenant_id,change_type,change_kind,status,subject_type,subject_id,proposed_effect_json,
  created_at,proposed_by_operator_id,business_account_change_request_id,business_account_owner_id)
 values(change_id,t,'KNOWLEDGE_STATE_CHANGE','BUSINESS_ACCOUNT_RELATION','PROPOSED',k,case when k='PERSON' then o end,
  jsonb_build_object('requestId',p_request,'operation',op),at_time,a,p_request,o);
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'BUSINESS_ACCOUNT_CHANGE',change_id,'BUSINESS_ACCOUNT_PROPOSED',a,
  jsonb_build_object('requestId',p_request,'operation',op,'status','PROPOSED'));
 return change_id;
end $$;
revoke all on function factact.business_account_propose_session(text,uuid,uuid,uuid,uuid,jsonb) from public;
grant execute on function factact.business_account_propose_session(text,uuid,uuid,uuid,uuid,jsonb) to factact_runtime;

create function factact.business_account_confirm_session(p_session text,p_change uuid,p_summary text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid; a uuid; lock_actor uuid; src factact.business_account_change_requests%rowtype;
 old factact.business_account_assignments%rowtype; cstate text; reviewer uuid; summary text;
 app_id uuid; acct_id uuid; at_time timestamptz; reg_ops text[];
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then
  raise exception 'business account context unavailable' using errcode='42501'; end if;
 if p_change is null or coalesce(length(btrim(p_summary)),0) not between 1 and 1000
  or p_summary ~ '[[:cntrl:]]' then raise exception 'invalid account confirmation' using errcode='22023'; end if;
 select req.* into src from factact.business_account_change_requests req
 join factact.changes ch on (ch.tenant_id,ch.business_account_change_request_id)=(req.tenant_id,req.id)
 where req.tenant_id=t and ch.id=p_change;
 if not found or a=src.actor_operator_id then
  raise exception 'business account context unavailable' using errcode='42501'; end if;
 for lock_actor in select x from unnest(array[a,src.actor_operator_id]) x order by x loop
  perform factact.lock_scoped_actor_authority(t,lock_actor);
 end loop;
 perform factact.lock_service_request_context(t,src.service_id,src.contract_profile_id);
 perform pg_advisory_xact_lock(hashtextextended('factact:operator-policy:'||t::text||':'||src.service_id::text,0));
 reg_ops:=factact_private.business_account_operations(src.operation);
 if not factact_private.business_account_lock_owner(t,src.service_id,src.contract_profile_id,src.service_recipient_id,src.owner_type,src.owner_id)
  or factact_private.contract_recipient_effective_binding(t,src.service_id,src.contract_profile_id,src.service_recipient_id) is distinct from src.binding_id
  or not factact_private.business_account_scope(t,a,src.service_id,src.contract_profile_id,src.service_recipient_id,src.owner_type,src.owner_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.business_account_scope(t,src.actor_operator_id,src.service_id,src.contract_profile_id,src.service_recipient_id,src.owner_type,src.owner_id,reg_ops) then
  raise exception 'business account context unavailable' using errcode='42501'; end if;
 select status,committed_by_operator_id,verification_summary into cstate,reviewer,summary
 from factact.changes where tenant_id=t and id=p_change for update;
 if cstate='COMMITTED' and reviewer=a then
  if summary=btrim(p_summary) then return p_change; end if;
  raise exception 'account retry conflict' using errcode='23505';
 end if;
 if cstate is distinct from 'PROPOSED' then raise exception 'business account context unavailable' using errcode='42501'; end if;
 if src.assignment_id is not null then
  select * into old from factact.business_account_assignments x where (x.tenant_id,x.id)=(t,src.assignment_id) for update;
  if not found or (old.status,old.effective_from,old.account_id,old.person_id,old.organization_id) is distinct from
   (src.previous_status,src.previous_effective_from,src.previous_account_id,src.person_id,src.organization_id) then
   raise exception 'account assignment changed' using errcode='40001'; end if;
 end if;
 at_time:=clock_timestamp();
 update factact.changes set status='VERIFIED',verification_summary=btrim(p_summary),
  verified_by_operator_id=a,verified_at=at_time where tenant_id=t and id=p_change;
 if src.operation<>'RETIRE' then
  if src.application_id is null then
   app_id:=gen_random_uuid();
   insert into factact.applications(id,tenant_id,name,namespace_key,created_at,source_change_id)
   values(app_id,t,src.application_name,src.namespace_key,at_time,p_change)
   on conflict do nothing;
   if not found then raise exception 'application namespace conflict' using errcode='23505'; end if;
  else
   app_id:=src.application_id;
   if not exists(select 1 from factact.business_accounts ba join factact.business_account_assignments v
    on (v.tenant_id,v.account_id)=(ba.tenant_id,ba.id)
    where ba.tenant_id=t and ba.application_id=app_id
     and v.person_id is not distinct from src.person_id and v.organization_id is not distinct from src.organization_id)
   then raise exception 'business account context unavailable' using errcode='42501'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('factact:business-account:'||t::text||':'||app_id::text||':'||src.account_identifier,0));
  select id into acct_id from factact.business_accounts
   where tenant_id=t and application_id=app_id and account_identifier=src.account_identifier;
  if not found then
   acct_id:=gen_random_uuid();
   insert into factact.business_accounts(id,tenant_id,application_id,account_identifier,created_at,source_change_id)
   values(acct_id,t,app_id,src.account_identifier,at_time,p_change);
  end if;
  if acct_id=old.account_id then raise exception 'replacement must change identifier' using errcode='23505'; end if;
 end if;
 if src.assignment_id is not null then
  update factact.business_account_assignments set status='ENDED',effective_to=at_time,ended_by_change_id=p_change
  where tenant_id=t and id=src.assignment_id;
  if not found then raise exception 'account assignment changed' using errcode='40001'; end if;
 end if;
 if src.operation<>'RETIRE' then
  insert into factact.business_account_assignments(id,tenant_id,account_id,organization_id,person_id,status,effective_from,
   started_by_change_id,verified_at,created_at)
  values(gen_random_uuid(),t,acct_id,src.organization_id,src.person_id,'ACTIVE',at_time,p_change,at_time,at_time);
 end if;
 if factact_private.contract_recipient_effective_binding(t,src.service_id,src.contract_profile_id,src.service_recipient_id) is distinct from src.binding_id
  or not factact_private.business_account_scope(t,a,src.service_id,src.contract_profile_id,src.service_recipient_id,src.owner_type,src.owner_id,array['READ','REVIEW','APPROVE'])
  or not factact_private.business_account_scope(t,src.actor_operator_id,src.service_id,src.contract_profile_id,src.service_recipient_id,src.owner_type,src.owner_id,reg_ops)
  or not exists(select 1 from factact_private.read_session(p_session) ss where (ss.tenant_id,ss.operator_id)=(t,a)) then
  raise exception 'business account context unavailable' using errcode='42501'; end if;
 update factact.changes set status='COMMITTED',committed_by_operator_id=a,committed_at=clock_timestamp()
 where tenant_id=t and id=p_change;
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),t,'BUSINESS_ACCOUNT_CHANGE',p_change,'BUSINESS_ACCOUNT_CONFIRMED',a,
  jsonb_build_object('requestId',src.id,'operation',src.operation,'status','COMMITTED'));
 return p_change;
end $$;
revoke all on function factact.business_account_confirm_session(text,uuid,text) from public;
grant execute on function factact.business_account_confirm_session(text,uuid,text) to factact_runtime;

create function factact.business_account_queue_session(
 p_session text,p_service uuid,p_contract uuid,p_recipient uuid,p_kind text,p_owner uuid,
 p_mode text,p_limit integer,p_cursor uuid
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid; a uuid; b uuid; result jsonb; ops text[];
begin
 if p_service is null or p_contract is null or p_recipient is null or p_owner is null
  or p_kind is null or p_kind not in ('ORGANIZATION','PERSON') or p_mode is null or p_mode not in ('OWN','REVIEW')
  or p_limit is null or p_limit not between 1 and 50 then
  raise exception 'invalid account queue input' using errcode='22023'; end if;
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 ops:=case when p_mode='REVIEW' then array['READ','REVIEW','APPROVE'] else array['READ'] end;
 if not found or not factact_private.business_account_scope(t,a,p_service,p_contract,p_recipient,p_kind,p_owner,ops)
 then raise exception 'business account context unavailable' using errcode='42501'; end if;
 b:=factact_private.contract_recipient_effective_binding(t,p_service,p_contract,p_recipient);
 if b is null then raise exception 'business account context unavailable' using errcode='42501'; end if;
 with page as (
  select ch.id,ch.status,src.operation,src.source_label,src.reason,src.account_identifier,src.created_at,
   coalesce(src.application_name,app.name) application_name
  from factact.business_account_change_requests src
  join factact.changes ch on (ch.tenant_id,ch.business_account_change_request_id)=(src.tenant_id,src.id)
  left join factact.applications app on (app.tenant_id,app.id)=(src.tenant_id,src.application_id)
  where (src.tenant_id,src.service_id,src.contract_profile_id,src.service_recipient_id,src.binding_id,
   src.owner_type,src.owner_id)=(t,p_service,p_contract,p_recipient,b,p_kind,p_owner)
   and (p_cursor is null or ch.id>p_cursor)
   and ((p_mode='OWN' and src.actor_operator_id=a)
    or (p_mode='REVIEW' and src.actor_operator_id<>a and ch.status='PROPOSED'))
  order by ch.id limit p_limit+1
 ), items as (select * from page order by id limit p_limit)
 select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object(
   'changeId',id,'status',status,'operation',operation,'sourceLabel',source_label,'reason',reason,
   'applicationName',application_name,'accountIdentifier',account_identifier,'createdAt',created_at) order by id) from items),'[]'),
  'nextCursor',case when (select count(*) from page)>p_limit then (select id from items order by id desc limit 1) end)
 into result;
 return result;
end $$;
revoke all on function factact.business_account_queue_session(text,uuid,uuid,uuid,text,uuid,text,integer,uuid) from public;
grant execute on function factact.business_account_queue_session(text,uuid,uuid,uuid,text,uuid,text,integer,uuid) to factact_runtime;
reset role;
revoke create on schema factact,factact_private from factact_contact_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set false, inherit false',current_user);
 else
  execute format('revoke factact_contact_executor from %I granted by %I',current_user,current_user);
 end if;
end $$;

do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set true, inherit false',current_user);
 else
  execute format('grant factact_contact_executor to %I with set true, inherit false',current_user);
 end if;
end $$;
grant create on schema factact to factact_contact_executor;
set local role factact_contact_executor;
create function factact.business_account_directory_session(
 p_session text,p_query text,p_limit integer,p_cursor uuid
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid; a uuid; result jsonb;
begin
 if p_query is null or length(p_query)>100 or p_query ~ '[[:cntrl:]]'
  or p_limit is null or p_limit not between 1 and 20 then
  raise exception 'invalid account directory input' using errcode='22023'; end if;
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or t is distinct from factact.current_tenant_id() then
  raise exception 'business account context unavailable' using errcode='42501'; end if;
 with scopes as materialized (
  select r.id recipient_id,r.service_id,c.id contract_id,r.recipient_type owner_type,
   coalesce(r.recipient_organization_id,r.recipient_id) owner_id,
   coalesce(org.name,person.display_name) owner_name,s.name service_name
  from factact.service_recipients r
  join factact.services s on (s.tenant_id,s.id)=(r.tenant_id,r.service_id)
  join factact.contract_profiles c on (c.tenant_id,c.service_id)=(r.tenant_id,r.service_id)
  left join factact.organizations org on (org.tenant_id,org.id)=(r.tenant_id,r.recipient_organization_id)
  left join factact.people person on (person.tenant_id,person.id)=(r.tenant_id,r.recipient_id)
  where r.tenant_id=t and (p_cursor is null or r.id>p_cursor)
   and (p_query='' or strpos(lower(coalesce(org.name,person.display_name)),lower(p_query))>0
    or strpos(lower(s.name),lower(p_query))>0)
   and factact_private.contract_recipient_effective_binding(t,r.service_id,c.id,r.id) is not null
   and factact_private.business_account_scope(t,a,r.service_id,c.id,r.id,r.recipient_type,
    coalesce(r.recipient_organization_id,r.recipient_id),array['READ'])
  order by r.id limit p_limit+1
 ), page as (select * from scopes order by recipient_id limit p_limit)
 select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object(
  'serviceId',service_id,'contractProfileId',contract_id,'serviceRecipientId',recipient_id,
  'serviceName',service_name,'ownerName',owner_name,'owner',jsonb_build_object('kind',owner_type,'id',owner_id),
  'canAdd',factact_private.business_account_scope(t,a,service_id,contract_id,recipient_id,owner_type,owner_id,array['READ','CREATE']),
  'canUpdate',factact_private.business_account_scope(t,a,service_id,contract_id,recipient_id,owner_type,owner_id,array['READ','UPDATE']),
  'canReview',factact_private.business_account_scope(t,a,service_id,contract_id,recipient_id,owner_type,owner_id,array['READ','REVIEW','APPROVE'])
 ) order by recipient_id) from page),'[]'),
 'nextCursor',case when (select count(*) from scopes)>p_limit then (select recipient_id from page order by recipient_id desc limit 1) end)
 into result;
 return result;
end $$;
revoke all on function factact.business_account_directory_session(text,text,integer,uuid) from public;
grant execute on function factact.business_account_directory_session(text,text,integer,uuid) to factact_runtime;
create function factact.business_account_affiliated_people_session(
 p_session text,p_service uuid,p_contract uuid,p_recipient uuid,p_organization uuid,p_after uuid,p_limit integer
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare t uuid; a uuid; result jsonb;
begin
 select ss.tenant_id,ss.operator_id into t,a from factact_private.read_session(p_session) ss;
 if not found or p_limit is null or p_limit not between 1 and 50 then
  raise exception 'business account context unavailable' using errcode='42501';
 end if;
 if factact_private.contract_recipient_effective_binding(t,p_service,p_contract,p_recipient) is null
  or not factact_private.business_account_scope(t,a,p_service,p_contract,p_recipient,'ORGANIZATION',p_organization,array['READ']) then
  raise exception 'business account context unavailable' using errcode='42501';
 end if;
 with candidates as (
  select p.id,p.display_name from factact.people p
  where (p.tenant_id,p.organization_id)=(t,p_organization) and p.lifecycle_status='ACTIVE'
   and (p_after is null or p_after<p.id)
  order by p.id limit p_limit+1
 ), page as (select * from candidates order by id limit p_limit)
 select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',display_name) order by id) from page),'[]'::jsonb),
  'nextCursor',case when (select count(*) from candidates)>p_limit then (select id from page order by id desc limit 1) end)
 into result;
 return result;
end $$;
revoke all on function factact.business_account_affiliated_people_session(text,uuid,uuid,uuid,uuid,uuid,integer) from public;
grant execute on function factact.business_account_affiliated_people_session(text,uuid,uuid,uuid,uuid,uuid,integer) to factact_runtime;

reset role;
revoke create on schema factact from factact_contact_executor;
do $$ begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_contact_executor to %I with admin true, set false, inherit false',current_user);
 else
  execute format('revoke factact_contact_executor from %I granted by %I',current_user,current_user);
 end if;
end $$;
commit;
