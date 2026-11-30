-- Extend the canonical Knowledge Candidate, not an independent FAQ/ticket master.
begin;
alter table factact.support_work_records add constraint support_records_work_source_key unique(tenant_id,work_id,id);
alter table factact.knowledge_candidates
 alter column source_decision_id drop not null,alter column source_evidence_id drop not null,
 add column source_record_id uuid,
 add column source_beneficiary_id uuid,
 add constraint knowledge_candidate_work_fk foreign key(tenant_id,source_work_id) references factact.work(tenant_id,id),
 add constraint knowledge_candidate_response_fk foreign key(tenant_id,source_work_id,source_record_id) references factact.support_work_records(tenant_id,work_id,id),
 add constraint knowledge_candidate_beneficiary_fk foreign key(tenant_id,source_beneficiary_id) references factact.service_recipients(tenant_id,id),
 add constraint knowledge_candidate_source_shape check(
  (source_record_id is null and source_beneficiary_id is null and source_decision_id is not null and source_evidence_id is not null)
  or (source_record_id is not null and source_beneficiary_id is not null and source_decision_id is null and source_evidence_id is null and topic='GENERAL_SUPPORT'));
alter table factact.knowledge_candidates drop constraint knowledge_candidates_tenant_id_source_work_id_key;
create unique index knowledge_legacy_one_per_work on factact.knowledge_candidates(tenant_id,source_work_id) where source_record_id is null;
create index knowledge_response_source on factact.knowledge_candidates(tenant_id,source_work_id,source_record_id) where source_record_id is not null;
-- Explicit review event. A candidate is never overwritten or promoted by a Work status change.
create table factact.knowledge_candidate_reviews (
 id uuid primary key,tenant_id uuid not null,candidate_id uuid not null,
 reviewer_operator_id uuid not null,decision text not null check(decision in ('APPROVED','REJECTED','RETIRED')),
 reason text not null check(length(btrim(reason)) between 1 and 1000),reviewed_at timestamptz not null,
 unique(tenant_id,candidate_id,decision),
 foreign key(tenant_id,candidate_id) references factact.knowledge_candidates(tenant_id,id),
 foreign key(tenant_id,reviewer_operator_id) references factact.operators(tenant_id,id)
);
create unique index knowledge_one_initial_review on factact.knowledge_candidate_reviews(tenant_id,candidate_id) where decision in ('APPROVED','REJECTED');
alter table factact.knowledge_candidate_reviews enable row level security;
alter table factact.knowledge_candidate_reviews force row level security;
create policy tenant_isolation on factact.knowledge_candidate_reviews to factact_runtime
 using(tenant_id=factact.current_tenant_id()) with check(tenant_id=factact.current_tenant_id());
revoke all on factact.knowledge_candidate_reviews from public;
grant select,insert on factact.knowledge_candidate_reviews to factact_runtime;
commit;
