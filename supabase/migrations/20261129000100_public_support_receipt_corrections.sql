-- Append-only correction of a receipt's destination. The original receipt and
-- association are retained. Revision 0 is the original association.
create table factact.public_support_receipt_corrections (
 tenant_id uuid not null,
 receipt_id uuid not null,
 revision integer not null check(revision>0),
 source_event_id uuid not null,
 target_event_id uuid not null,
 command_id uuid not null,
 actor_operator_id uuid not null,
 reason text not null check(length(btrim(reason)) between 1 and 1000),
 recorded_at timestamptz not null,
 primary key(tenant_id,receipt_id,revision),
 unique(tenant_id,command_id),
 foreign key(tenant_id,receipt_id) references factact.public_support_receipt_links(tenant_id,receipt_id),
 foreign key(tenant_id,source_event_id) references factact.support_events(tenant_id,id),
 foreign key(tenant_id,target_event_id) references factact.support_events(tenant_id,id),
 foreign key(tenant_id,actor_operator_id) references factact.operators(tenant_id,id),
 check(source_event_id<>target_event_id)
);
alter table factact.public_support_receipt_corrections enable row level security;
alter table factact.public_support_receipt_corrections force row level security;
create policy tenant_isolation on factact.public_support_receipt_corrections to factact_runtime
 using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id());
grant select,insert on factact.public_support_receipt_corrections to factact_runtime;
