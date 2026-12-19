-- External customer identities. Google Identity, verified session and Grant ACLs remain separate.
begin;
create role factact_portal_executor nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
create role factact_portal_runtime login nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
do $$
begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_portal_executor to %I with admin true, set true, inherit false',current_user);
  execute format('grant factact_grant_executor to %I with admin true, set true, inherit false',current_user);
 else
  execute format('grant factact_portal_executor to %I with set true, inherit false',current_user);
  execute format('grant factact_grant_executor to %I with set true, inherit false',current_user);
 end if;
end $$;
grant usage on schema factact,factact_private to factact_portal_executor,factact_portal_runtime;
grant execute on function factact.current_tenant_id() to factact_portal_executor,factact_portal_runtime;
grant execute on function factact.lock_scoped_actor_authority(uuid,uuid) to factact_portal_executor,factact_portal_runtime;
grant execute on function factact.lock_service_request_context(uuid,uuid,uuid) to factact_portal_runtime,factact_portal_executor;

-- Read/write only the existing request domain through the same tenant isolation.
-- No broad Runtime membership, Google minter, Work, Registry, Grant or internal APIs.
grant select(id,name,status) on factact.tenants to factact_portal_runtime;
grant select(id,tenant_id,display_name,status,read_authority_mode,request_portal_only)
 on factact.operators to factact_portal_runtime;
grant select(id,tenant_id,status,name) on factact.services to factact_portal_runtime;
grant select(id,tenant_id,service_id,status,effective_from,effective_to)
 on factact.contract_profiles to factact_portal_runtime;
grant select(id,tenant_id,status) on factact.organizations to factact_portal_runtime;
grant select on factact.service_request_channels,factact.service_request_participants,
 factact.service_requests,factact.service_request_updates,factact.service_request_notifications,
 factact.request_push_subscriptions to factact_portal_runtime;
grant insert on factact.service_requests,factact.service_request_updates,
 factact.service_request_notifications,factact.request_push_subscriptions to factact_portal_runtime;
grant update(acknowledged_at) on factact.service_request_notifications to factact_portal_runtime;
grant update(revoked_at) on factact.request_push_subscriptions to factact_portal_runtime;
create policy portal_runtime_scope on factact.tenants to factact_portal_runtime
 using(id=factact.current_tenant_id()) with check(id=factact.current_tenant_id());
do $$
declare n text;
begin
 foreach n in array array['operators','services','contract_profiles','organizations','service_request_channels',
 'service_request_participants','service_requests','service_request_updates','service_request_notifications',
 'request_push_subscriptions'] loop
  execute format('create policy portal_runtime_scope on factact.%I to factact_portal_runtime using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id())',n);
 end loop;
end $$;

-- The external identity subject is independent of both the email and Operator.
create table factact_private.portal_identities(
 id uuid primary key, tenant_id uuid not null, operator_id uuid not null,
 email text not null check(email=lower(email) and length(email) between 3 and 254 and email !~ '@atlib[.]jp$'),
 status text not null check(status in('INVITED','ACTIVE','REVOKED')),
 invited_until timestamptz not null, created_at timestamptz not null default clock_timestamp(),
 activated_at timestamptz, revoked_at timestamptz,
 foreign key(tenant_id,operator_id) references factact.operators(tenant_id,id),
 check((status='REVOKED')=(revoked_at is not null)),
 check(status<>'ACTIVE' or activated_at is not null)
);
create unique index portal_live_email_unique on factact_private.portal_identities(email) where status<>'REVOKED';
create unique index portal_live_operator_unique on factact_private.portal_identities(tenant_id,operator_id) where status<>'REVOKED';
create table factact_private.portal_challenges(
 token_hash text primary key check(token_hash ~ '^[a-f0-9]{64}$'),
 identity_id uuid not null references factact_private.portal_identities(id),
 created_at timestamptz not null, expires_at timestamptz not null,
 failed_attempts integer not null default 0 check(failed_attempts between 0 and 5),
 send_count integer not null default 0 check(send_count between 0 and 3),
 last_sent_at timestamptz, otp_hmac text check(otp_hmac ~ '^[a-f0-9]{64}$'), consumed_at timestamptz
);
create index portal_challenge_identity_idx on factact_private.portal_challenges(identity_id,created_at);
create table factact_private.portal_devices(
 id uuid primary key, identity_id uuid not null references factact_private.portal_identities(id),
 remember_hash text not null unique check(remember_hash ~ '^[a-f0-9]{64}$'),
 session_hash text not null unique check(session_hash ~ '^[a-f0-9]{64}$'),
 csrf_token text not null, created_at timestamptz not null,
 absolute_until timestamptz not null, idle_until timestamptz not null, session_until timestamptz not null,
 revoked_at timestamptz,
 check(session_until<=idle_until and idle_until<=absolute_until)
);
create index portal_device_identity_idx on factact_private.portal_devices(identity_id);
create table factact_private.portal_rate_windows(
 key_hash text not null check(key_hash ~ '^[a-f0-9]{64}$'),
 bucket timestamptz not null, attempts integer not null check(attempts>0),
 primary key(key_hash,bucket)
);
alter table factact.request_push_subscriptions add column portal_device_id uuid
 references factact_private.portal_devices(id);
grant select,insert,update,delete on factact_private.portal_challenges,factact_private.portal_rate_windows to factact_portal_executor;
grant select,insert,update on factact_private.portal_identities,factact_private.portal_devices to factact_portal_executor;
-- Needed for explicit admin invitation, identity revocation and proof-bound account reads.
grant select(id,name,status) on factact.tenants to factact_portal_executor;
grant select(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only),
 insert(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only),
 update(email,status) on factact.operators to factact_portal_executor;
grant select(tenant_id,operator_id) on factact.operator_roles to factact_portal_executor;
grant select(tenant_id,operator_id) on factact_private.operator_identities to factact_portal_executor;
grant insert(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json) on factact.audit_events to factact_portal_executor;
grant select(id,tenant_id,status,name) on factact.services,factact.organizations to factact_portal_executor;
grant select(id,tenant_id,service_id,status,effective_from,effective_to) on factact.contract_profiles to factact_portal_executor;
grant select on factact.service_request_channels,factact.service_request_participants to factact_portal_executor;
grant insert on factact.service_request_participants to factact_portal_executor;
do $$
declare n text;
begin
 foreach n in array array['services','organizations','contract_profiles','service_request_channels','service_request_participants'] loop
  execute format('create policy portal_executor_scope on factact.%I to factact_portal_executor using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id())',n);
 end loop;
end $$;
create policy portal_executor_active on factact.tenants for select to factact_portal_executor using(status='ACTIVE');
create policy portal_executor_operator on factact.operators to factact_portal_executor
 using(request_portal_only and read_authority_mode='SCOPED')
 with check(request_portal_only and read_authority_mode='SCOPED');
create policy portal_executor_roles on factact.operator_roles for select to factact_portal_executor using(true);
create policy portal_executor_audit on factact.audit_events for insert to factact_portal_executor
 with check(tenant_id=factact.current_tenant_id());
-- Reuse the canonical verified-Google Grant approver check. It can only be
-- invoked by the NOLOGIN portal executor, not the external Runtime itself.
set local role factact_grant_executor;
grant execute on function factact_private.require_scoped_grant_approver(text,uuid) to factact_portal_executor;
reset role;

create function factact_private.portal_identity_eligible(p_id uuid,p_pending boolean)
 returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select exists(select 1 from factact_private.portal_identities i
 join factact.operators o on (o.tenant_id,o.id)=(i.tenant_id,i.operator_id)
 join factact.tenants t on t.id=i.tenant_id
 where i.id=p_id and o.status='ACTIVE' and o.request_portal_only and o.read_authority_mode='SCOPED'
 and t.status='ACTIVE' and o.email=i.email
 and (i.status='ACTIVE' or (p_pending and i.status='INVITED' and i.invited_until>clock_timestamp()))
 and not exists(select 1 from factact.operator_roles r where (r.tenant_id,r.operator_id)=(i.tenant_id,i.operator_id))
 and not exists(select 1 from factact_private.operator_identities g where (g.tenant_id,g.operator_id)=(i.tenant_id,i.operator_id)))
$$;

-- No browser-supplied authority. Existing Google approver is the sole initial issuer.
-- A replace explicitly revokes the old subject/device set; never changes the identity key.
create function factact_private.portal_admin_invite(p_session text,p_tenant uuid,p_operator uuid,
 p_subject uuid,p_email text,p_name text,p_replace uuid,p_service uuid,p_contract uuid)
 returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare approver uuid; old factact_private.portal_identities%rowtype; op record;
begin
 approver:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 perform factact.lock_scoped_actor_authority(p_tenant,p_operator);
 if (p_service is null)<>(p_contract is null) then raise exception 'invalid context' using errcode='22023'; end if;
 if p_email<>lower(p_email) or length(p_email)>254 or p_email !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+$'
 or p_email ~ '@atlib[.]jp$' or length(btrim(p_name)) not between 1 and 500 then
  raise exception 'invalid portal invite' using errcode='22023';
 end if;
 select o.id,o.tenant_id,o.email,o.display_name,o.status,o.read_authority_mode,o.request_portal_only into op from factact.operators o where (o.tenant_id,o.id)=(p_tenant,p_operator) for update;
 if not found then
  if p_replace is not null or p_service is null then raise exception 'explicit new customer context required' using errcode='42501'; end if;
  insert into factact.operators(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only)
   values(p_operator,p_tenant,p_email,btrim(p_name),'ACTIVE','SCOPED',true);
 else
  if not op.request_portal_only or op.read_authority_mode<>'SCOPED'
    or exists(select 1 from factact.operator_roles r where (r.tenant_id,r.operator_id)=(p_tenant,p_operator))
    or exists(select 1 from factact_private.operator_identities g where (g.tenant_id,g.operator_id)=(p_tenant,p_operator)) then
    raise exception 'portal identity unavailable' using errcode='42501';
  end if;
  select * into old from factact_private.portal_identities i
    where (i.tenant_id,i.operator_id)=(p_tenant,p_operator) and i.status<>'REVOKED' for update;
  if found then
   if p_replace is distinct from old.id then raise exception 'explicit replace required' using errcode='42501'; end if;
   update factact_private.portal_identities set status='REVOKED',revoked_at=clock_timestamp() where id=old.id;
   update factact_private.portal_devices set revoked_at=clock_timestamp() where identity_id=old.id and revoked_at is null;
   update factact_private.portal_challenges set consumed_at=clock_timestamp(),otp_hmac=null where identity_id=old.id and consumed_at is null;
  elsif p_replace is not null and not exists(select 1 from factact_private.portal_identities i
   where i.id=p_replace and (i.tenant_id,i.operator_id)=(p_tenant,p_operator) and i.status='REVOKED') then
   raise exception 'portal identity unavailable' using errcode='42501';
  end if;
  update factact.operators set email=p_email,status='ACTIVE' where (tenant_id,id)=(p_tenant,p_operator);
 end if;
 if p_service is not null then
  perform factact.lock_service_request_context(p_tenant,p_service,p_contract);
  if not exists(select 1 from factact.service_request_channels ch
   join factact.services sv on (sv.tenant_id,sv.id)=(ch.tenant_id,ch.service_id)
   join factact.contract_profiles c on (c.tenant_id,c.id,c.service_id)=(ch.tenant_id,ch.contract_profile_id,ch.service_id)
   join factact.organizations a on (a.tenant_id,a.id)=(ch.tenant_id,ch.provider_party_id)
   join factact.organizations b on (b.tenant_id,b.id)=(ch.tenant_id,ch.partner_party_id)
   where (ch.tenant_id,ch.service_id,ch.contract_profile_id)=(p_tenant,p_service,p_contract) and ch.enabled
    and sv.status='ACTIVE' and c.status='ACTIVE' and c.effective_from<=clock_timestamp()
    and (c.effective_to is null or c.effective_to>clock_timestamp()) and a.status='ACTIVE' and b.status='ACTIVE') then
   raise exception 'customer context unavailable' using errcode='42501';
  end if;
  -- A reviewed, explicit selection creates only PARTNER participation.
  -- Never overwrite an existing binding or its individual permission flags.
  insert into factact.service_request_participants(tenant_id,service_id,contract_profile_id,actor_operator_id,party_role,can_create,can_read,can_respond,enabled)
   values(p_tenant,p_service,p_contract,p_operator,'PARTNER',true,true,true,true) on conflict do nothing;
  if not exists(select 1 from factact.service_request_participants x where
   (x.tenant_id,x.service_id,x.contract_profile_id,x.actor_operator_id)=(p_tenant,p_service,p_contract,p_operator)
   and x.party_role='PARTNER' and x.enabled and x.can_read) then raise exception 'partner binding unavailable' using errcode='42501'; end if;
 end if;
 insert into factact_private.portal_identities(id,tenant_id,operator_id,email,status,invited_until)
  values(p_subject,p_tenant,p_operator,p_email,'INVITED',clock_timestamp()+interval '24 hours');
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
  values(gen_random_uuid(),p_tenant,'OPERATOR',p_operator,'PORTAL_IDENTITY_INVITED',approver,
  jsonb_build_object('identityId',p_subject,'replacedIdentityId',p_replace,'serviceId',p_service,'contractProfileId',p_contract));
 return p_subject;
end $$;

create function factact_private.portal_admin_revoke(p_session text,p_tenant uuid,p_subject uuid)
 returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare approver uuid; target factact_private.portal_identities%rowtype;
begin
 approver:=factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 select * into target from factact_private.portal_identities i where i.id=p_subject and i.tenant_id=p_tenant;
 if not found then return false; end if;
 perform factact.lock_scoped_actor_authority(p_tenant,target.operator_id);
 select * into target from factact_private.portal_identities i where i.id=p_subject and i.tenant_id=p_tenant for update;
 if not found or target.status='REVOKED' then return false; end if;
 update factact_private.portal_identities set status='REVOKED',revoked_at=clock_timestamp() where id=target.id;
 update factact_private.portal_devices set revoked_at=clock_timestamp() where identity_id=target.id and revoked_at is null;
 update factact_private.portal_challenges set consumed_at=clock_timestamp(),otp_hmac=null where identity_id=target.id and consumed_at is null;
 update factact.operators o set status='INACTIVE' where (o.tenant_id,o.id)=(p_tenant,target.operator_id)
 and o.request_portal_only and o.read_authority_mode='SCOPED'
 and not exists(select 1 from factact.operator_roles r where (r.tenant_id,r.operator_id)=(o.tenant_id,o.id))
 and not exists(select 1 from factact_private.operator_identities g where (g.tenant_id,g.operator_id)=(o.tenant_id,o.id));
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),p_tenant,'OPERATOR',target.operator_id,'PORTAL_IDENTITY_REVOKED',approver,jsonb_build_object('identityId',target.id));
 return true;
end $$;
create function factact_private.portal_admin_list(p_session text,p_tenant uuid)
 returns table(identity_id uuid,operator_id uuid,email text,status text,invited_until timestamptz)
 language plpgsql security definer set search_path=pg_catalog as $$
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 return query select i.id,i.operator_id,i.email,i.status,i.invited_until from factact_private.portal_identities i
 where i.tenant_id=p_tenant order by i.created_at desc,i.id limit 200;
end $$;

create function factact_private.portal_admin_contexts(p_session text,p_tenant uuid)
 returns table(service_id uuid,contract_profile_id uuid,service_name text,partner_name text)
 language plpgsql security definer set search_path=pg_catalog as $$
begin
 perform factact_private.require_scoped_grant_approver(p_session,p_tenant);
 perform set_config('factact.tenant_id',p_tenant::text,true);
 return query select ch.service_id,ch.contract_profile_id,sv.name,b.name
 from factact.service_request_channels ch
 join factact.services sv on (sv.tenant_id,sv.id)=(ch.tenant_id,ch.service_id)
 join factact.contract_profiles c on (c.tenant_id,c.id,c.service_id)=(ch.tenant_id,ch.contract_profile_id,ch.service_id)
 join factact.organizations a on (a.tenant_id,a.id)=(ch.tenant_id,ch.provider_party_id)
 join factact.organizations b on (b.tenant_id,b.id)=(ch.tenant_id,ch.partner_party_id)
 where ch.tenant_id=p_tenant and ch.enabled and sv.status='ACTIVE' and c.status='ACTIVE'
 and c.effective_from<=clock_timestamp() and (c.effective_to is null or c.effective_to>clock_timestamp())
 and a.status='ACTIVE' and b.status='ACTIVE' order by sv.name,b.name,ch.service_id,ch.contract_profile_id;
end $$;

-- Global and address-key limits are persisted, apply also to unknown addresses.
-- No plaintext request keys. The authenticated ingress rate limit is a separate release gate.
create function factact_private.portal_begin(p_email text,p_rate_hash text,p_hash text)
 returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare n integer; subject uuid; at_time timestamptz:=clock_timestamp();
begin
 if p_rate_hash !~ '^[a-f0-9]{64}$' or p_hash !~ '^[a-f0-9]{64}$' then return false; end if;
 perform pg_advisory_xact_lock(hashtextextended('factact:portal:begin',0));
 delete from factact_private.portal_rate_windows where bucket<at_time-interval '1 hour';
 delete from factact_private.portal_challenges where expires_at<at_time-interval '24 hours';
 insert into factact_private.portal_rate_windows(key_hash,bucket,attempts)
 values(repeat('0',64),date_trunc('minute',at_time),1)
 on conflict(key_hash,bucket) do update set attempts=least(factact_private.portal_rate_windows.attempts+1,61)
 returning attempts into n;
 if n>60 then return false; end if;
 insert into factact_private.portal_rate_windows(key_hash,bucket,attempts)
 values(p_rate_hash,date_bin(interval '10 minutes',at_time,timestamptz '2000-01-01 00:00:00+00'),1)
 on conflict(key_hash,bucket) do update set attempts=least(factact_private.portal_rate_windows.attempts+1,4)
 returning attempts into n;
 if n>3 then return false; end if;
 select i.id into subject from factact_private.portal_identities i where i.email=p_email and i.status<>'REVOKED' for update;
 if not found or not factact_private.portal_identity_eligible(subject,true) then return false; end if;
 if exists(select 1 from factact_private.portal_challenges q where q.identity_id=subject and q.last_sent_at>at_time-interval '60 seconds')
 or (select coalesce(sum(q.send_count),0) from factact_private.portal_challenges q where q.identity_id=subject and q.created_at>at_time-interval '10 minutes')>=3
 or (select coalesce(sum(q.failed_attempts),0) from factact_private.portal_challenges q where q.identity_id=subject and q.created_at>at_time-interval '10 minutes')>=5 then return false; end if;
 -- In-flight old SMTP confirmation cannot activate a superseded challenge.
 update factact_private.portal_challenges set consumed_at=at_time,otp_hmac=null
 where identity_id=subject and consumed_at is null;
 insert into factact_private.portal_challenges(token_hash,identity_id,created_at,expires_at)
 values(p_hash,subject,at_time,at_time+interval '10 minutes');
 return true;
end $$;

create function factact_private.portal_reserve(p_hash text)
 returns table(subject uuid,delivery_address text,send_count integer)
 language plpgsql security definer set search_path=pg_catalog as $$
declare target uuid; c factact_private.portal_challenges%rowtype; at_time timestamptz:=clock_timestamp();
begin
 select i.id into target from factact_private.portal_challenges q join factact_private.portal_identities i on i.id=q.identity_id
 where q.token_hash=p_hash for update of i;
 if not found or not factact_private.portal_identity_eligible(target,true) then return; end if;
 select * into c from factact_private.portal_challenges q where q.token_hash=p_hash for update;
 if c.consumed_at is not null or c.expires_at<=at_time or c.failed_attempts>=5 or c.send_count>=3
 or exists(select 1 from factact_private.portal_challenges q where q.identity_id=target and q.last_sent_at>at_time-interval '60 seconds')
 or (select coalesce(sum(q.send_count),0) from factact_private.portal_challenges q where q.identity_id=target and q.created_at>at_time-interval '10 minutes')>=3
 or (select coalesce(sum(q.failed_attempts),0) from factact_private.portal_challenges q where q.identity_id=target and q.created_at>at_time-interval '10 minutes')>=5 then return; end if;
 update factact_private.portal_challenges q set otp_hmac=null,send_count=q.send_count+1,last_sent_at=at_time where q.token_hash=p_hash;
 return query select i.id,i.email,c.send_count+1 from factact_private.portal_identities i where i.id=target;
end $$;

create function factact_private.portal_confirm(p_subject uuid,p_hash text,p_hmac text,p_count integer)
 returns boolean language plpgsql security definer set search_path=pg_catalog as $$
begin
 perform 1 from factact_private.portal_identities i where i.id=p_subject for update;
 if not found or not factact_private.portal_identity_eligible(p_subject,true) or p_hmac !~ '^[a-f0-9]{64}$' then return false; end if;
 update factact_private.portal_challenges q set otp_hmac=p_hmac
 where q.token_hash=p_hash and q.identity_id=p_subject and q.consumed_at is null
 and q.expires_at>clock_timestamp() and q.failed_attempts<5 and q.send_count=p_count and q.otp_hmac is null;
 return found;
end $$;
-- HMAC subject is disclosed only to the dedicated server role, not the browser.
-- Consuming the challenge rechecks its subject, current send number and HMAC.
create function factact_private.portal_challenge_subject(p_hash text)
 returns uuid language sql stable security definer set search_path=pg_catalog as $$
 select q.identity_id from factact_private.portal_challenges q where q.token_hash=p_hash
 and q.consumed_at is null and q.expires_at>clock_timestamp()
$$;
create function factact_private.portal_consume(p_hash text,p_hmac text,p_device uuid,p_remember text,p_session text,p_csrf text)
 returns timestamptz language plpgsql security definer set search_path=pg_catalog as $$
declare target factact_private.portal_identities%rowtype; c factact_private.portal_challenges%rowtype;
 at_time timestamptz:=clock_timestamp(); until_time timestamptz; delta integer:=0; idx integer;
begin
 select i.* into target from factact_private.portal_challenges q join factact_private.portal_identities i on i.id=q.identity_id
 where q.token_hash=p_hash for update of i;
 if not found or not factact_private.portal_identity_eligible(target.id,true) then return null; end if;
 select * into c from factact_private.portal_challenges q where q.token_hash=p_hash for update;
 if c.consumed_at is not null or c.expires_at<=at_time or c.failed_attempts>=5
 or (select coalesce(sum(q.failed_attempts),0) from factact_private.portal_challenges q where q.identity_id=target.id and q.created_at>at_time-interval '10 minutes')>=5 then return null; end if;
 if c.otp_hmac is null or p_hmac is null or p_hmac !~ '^[a-f0-9]{64}$' then delta:=1;
 else
  for idx in 0..31 loop
   delta:=delta | (get_byte(decode(c.otp_hmac,'hex'),idx) # get_byte(decode(p_hmac,'hex'),idx));
  end loop;
 end if;
 if delta<>0 then
  update factact_private.portal_challenges set failed_attempts=least(failed_attempts+1,5) where token_hash=p_hash;
  return null;
 end if;
 update factact_private.portal_challenges set consumed_at=at_time,otp_hmac=null where token_hash=p_hash;
 update factact_private.portal_identities set status='ACTIVE',activated_at=coalesce(activated_at,at_time) where id=target.id;
 perform set_config('factact.tenant_id',target.tenant_id::text,true);
 insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
 values(gen_random_uuid(),target.tenant_id,'OPERATOR',target.operator_id,'PORTAL_EMAIL_VERIFIED',target.operator_id,jsonb_build_object('identityId',target.id));
 until_time:=at_time+interval '90 days';
 insert into factact_private.portal_devices(id,identity_id,remember_hash,session_hash,csrf_token,created_at,absolute_until,idle_until,session_until)
 values(p_device,target.id,p_remember,p_session,p_csrf,at_time,until_time,at_time+interval '30 days',at_time+interval '8 hours');
 return until_time;
end $$;

create function factact_private.read_portal_session(p_hash text)
 returns table(tenant_id uuid,operator_id uuid,csrf_token text,device_id uuid)
 language sql stable security definer set search_path=pg_catalog as $$
 select i.tenant_id,i.operator_id,d.csrf_token,d.id from factact_private.portal_devices d
 join factact_private.portal_identities i on i.id=d.identity_id
 where d.session_hash=p_hash and d.revoked_at is null and d.session_until>clock_timestamp()
 and d.idle_until>clock_timestamp() and d.absolute_until>clock_timestamp()
 and factact_private.portal_identity_eligible(i.id,false)
$$;
create function factact_private.portal_resume(p_old text,p_new text,p_session text,p_csrf text)
 returns timestamptz language plpgsql security definer set search_path=pg_catalog as $$
declare target uuid; at_time timestamptz:=clock_timestamp(); until_time timestamptz;
begin
 select i.id into target from factact_private.portal_devices d join factact_private.portal_identities i on i.id=d.identity_id
 where d.remember_hash=p_old for update of i;
 if not found or not factact_private.portal_identity_eligible(target,false) then return null; end if;
 update factact_private.portal_devices d set remember_hash=p_new,session_hash=p_session,csrf_token=p_csrf,
 idle_until=least(d.absolute_until,at_time+interval '30 days'),session_until=least(d.absolute_until,at_time+interval '8 hours')
 where d.remember_hash=p_old and d.identity_id=target and d.revoked_at is null and d.absolute_until>at_time and d.idle_until>at_time
 returning d.absolute_until into until_time;
 return until_time;
end $$;
create function factact_private.portal_logout(p_session text,p_remember text)
 returns boolean language plpgsql security definer set search_path=pg_catalog as $$
begin
 update factact_private.portal_devices d set revoked_at=clock_timestamp()
 where d.revoked_at is null and (d.session_hash=p_session or d.remember_hash=p_remember);
 return found;
end $$;
-- Existing internal subscriptions continue checking the same canonical session.
-- External subscription identity persists across short-session rotation.
create function factact_private.read_portal_push_device(p_device uuid)
 returns table(tenant_id uuid,operator_id uuid) language sql stable security definer set search_path=pg_catalog as $$
 select i.tenant_id,i.operator_id from factact_private.portal_devices d join factact_private.portal_identities i on i.id=d.identity_id
 where d.id=p_device and d.revoked_at is null and d.absolute_until>clock_timestamp() and d.idle_until>clock_timestamp()
 and factact_private.portal_identity_eligible(i.id,false)
$$;

-- Explicitly remove default EXECUTE, transfer ownership and allow only the named caller.
do $$
declare f text;
begin
 grant create on schema factact_private to factact_portal_executor;
 foreach f in array array[
 'portal_identity_eligible(uuid,boolean)','portal_admin_invite(text,uuid,uuid,uuid,text,text,uuid,uuid,uuid)',
 'portal_admin_revoke(text,uuid,uuid)','portal_admin_list(text,uuid)','portal_admin_contexts(text,uuid)','portal_begin(text,text,text)',
 'portal_reserve(text)','portal_confirm(uuid,text,text,integer)','portal_challenge_subject(text)',
 'portal_consume(text,text,uuid,text,text,text)','read_portal_session(text)','portal_resume(text,text,text,text)',
 'portal_logout(text,text)','read_portal_push_device(uuid)'] loop
  execute 'revoke all on function factact_private.'||f||' from public';
  execute 'alter function factact_private.'||f||' owner to factact_portal_executor';
 end loop;
 revoke create on schema factact_private from factact_portal_executor;
end $$;
set local role factact_portal_executor;
grant execute on function factact_private.portal_admin_invite(text,uuid,uuid,uuid,text,text,uuid,uuid,uuid),
 factact_private.portal_admin_revoke(text,uuid,uuid),factact_private.portal_admin_list(text,uuid),factact_private.portal_admin_contexts(text,uuid),
 factact_private.read_portal_push_device(uuid) to factact_runtime;
grant execute on function factact_private.portal_begin(text,text,text),factact_private.portal_reserve(text),
 factact_private.portal_confirm(uuid,text,text,integer),factact_private.portal_challenge_subject(text),
 factact_private.portal_consume(text,text,uuid,text,text,text),factact_private.read_portal_session(text),
 factact_private.portal_resume(text,text,text,text),factact_private.portal_logout(text,text) to factact_portal_runtime;
reset role;
do $$
begin
 if (select rolsuper from pg_roles where rolname=current_user) then
  execute format('grant factact_portal_executor to %I with admin true, set false, inherit false',current_user);
  execute format('grant factact_grant_executor to %I with admin true, set false, inherit false',current_user);
 else
  execute format('revoke factact_portal_executor from %I granted by %I',current_user,current_user);
  execute format('revoke factact_grant_executor from %I granted by %I',current_user,current_user);
 end if;
end $$;
commit;
