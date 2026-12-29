/** Independent synthetic-only evidence. No business DML. Transaction-local
 * SELECT policies are rolled back. Never use this for arbitrary services. */
import type {Pool,PoolClient} from 'pg';
import {buildD4B3GrantPlan,d4b3Ids} from './d4b3-grant-plan.js';
import {buildD4B3R5GrantPlan,buildD4B3R5IsolationResumePlan,r5RequestIds,r02RequestIds,sealR02Handoff,validateR02PublicKey} from './d4b3r5-grant-plan.js';
import {oldContract,newContract,sonixSyntheticContract,r5Approval} from './d4b3r5-contract-config.js';
import type {GrantIssueInput} from '../apps/web/src/server/persistence/scoped-grant-manager.js';
import {PgJoinRepository} from '../apps/web/src/server/persistence/join-repository.js';

export const r5BrowserApproval='PO-D4B3-R5-BROWSER-READBACK-20261216';
export type R5BrowserGate='work'|'prep-revoked'|'final'|'resume-prepare'|'resume-final';
const id=(n:string)=>`d4b00000-0000-4000-8000-00000000${n}`;
const {service,reception}=d4b3Ids;
const policy='hosted_d4b3r5_browser_readback';
const tables=['operators','operator_roles','people','contract_profiles','scoped_actor_grants','support_events','work','service_recipients','support_event_beneficiary_decisions','support_work_records','join_events','service_request_channels','service_request_participants','audit_events'] as const;
const oldIds=['0711','0712','0713'].map(id);
const oldRequests=[...oldIds,...['0721','0722','0723'].map(id)];
const newRequests=['0811','0812','0813','0821','0822','0823','0801','0802'].map(id);
const auditTypes=['SCOPED_GRANT_ISSUED','SCOPED_GRANT_MANAGEMENT_ISSUE_APPROVED','SCOPED_GRANT_REVOKED','SCOPED_GRANT_MANAGEMENT_REVOKE_APPROVED'] as const;
function check(v:unknown,code:string):asserts v {if(!v)throw Error('STOP: '+code);}
const canon=(v:unknown):string=>Array.isArray(v)?`[${v.map(canon).join(',')}]`:v!==null&&typeof v==='object'? `{${Object.entries(v as Record<string,unknown>).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>JSON.stringify(k)+':'+canon(x)).join(',')}}`:JSON.stringify(v);
const eq=(a:unknown,b:unknown)=>canon(a)===canon(b);
const iso=(x:unknown)=>{check(typeof x==='string'||x instanceof Date,'INVALID_TIMESTAMP');const d=new Date(x);check(Number.isFinite(d.getTime()),'INVALID_TIMESTAMP');return d.toISOString();};
async function noPolicy(c:PoolClient){
 check((await c.query("select 1 from pg_policies where schemaname='factact' and policyname in ($1,'hosted_d4b3r5_contract_correction')",[policy])).rowCount===0,'RESIDUAL_POLICY');
}
const scopeRecipient=(g:GrantIssueInput)=>'serviceRecipientId' in g.scope?g.scope.serviceRecipientId:null;

/** Aggregate labels only, except resume-prepare's RSA-OAEP encrypted handoff.
 * No plaintext IDs, receipt bodies, credentials or subjects are logged. */
export async function readD4B3R5BrowserGate(pool:Pool,gate:R5BrowserGate,from:string,until:string,publicKeyB64?:string){
 check(['work','prep-revoked','final','resume-prepare','resume-final'].includes(gate),'INVALID_READBACK_GATE');
 const resume=gate==='resume-prepare'||gate==='resume-final';
 const r02=resume?buildD4B3R5IsolationResumePlan(from,until):undefined;
 const fixedR5=resume?undefined:buildD4B3R5GrantPlan(from,until);
 if(gate==='resume-prepare'){check(publicKeyB64,'R02_PUBLIC_KEY_REQUIRED');validateR02PublicKey(publicKeyB64);}
 else check(publicKeyB64===undefined,'UNEXPECTED_PUBLIC_KEY');
 const historicalIds=Object.values(r5RequestIds).map(v=>v.issue);
 const c=await pool.connect();let discard=false;
 try{
  await c.query('begin isolation level repeatable read');
  check((await c.query('select current_user')).rows[0]?.current_user==='factact_migrator','WRONG_PRINCIPAL');
  await c.query("set local lock_timeout='5s'");await c.query("set local statement_timeout='30s'");
  await c.query("select pg_advisory_xact_lock(hashtextextended('factact:hosted-sonix-synthetic-prerequisites',0))");
  await noPolicy(c);
  // Existing six durable R4 approval receipts resolve tenant and owner internally.
  const receipts=(await c.query(`select request_id,tenant_id,grant_id,operation,approved_by_operator_id,approved_by_issuer,approved_by_subject,payload
    from factact_private.scoped_grant_management_requests where request_id=any($1::uuid[]) or grant_id=any($2::uuid[])`,
    [[...oldRequests,...newRequests,...(resume?[r02RequestIds.issue,r02RequestIds.revoke]:[])],[...oldIds,...historicalIds,...(resume?[r02RequestIds.issue]:[])]])).rows;
  const anchor=receipts.find(x=>x.request_id===oldIds[0]);
  check(anchor&&anchor.operation==='ISSUE'&&anchor.grant_id===oldIds[0],'R4_ANCHOR_MISSING');
  const tenant=anchor.tenant_id,owner=anchor.approved_by_operator_id;
  check(receipts.every(x=>x.tenant_id===tenant&&x.approved_by_operator_id===owner&&x.approved_by_issuer===anchor.approved_by_issuer&&x.approved_by_subject===anchor.approved_by_subject),'APPROVAL_BINDING_MISMATCH');
  await c.query("select set_config('factact.tenant_id',$1,true)",[tenant]);
  for(const t of tables)await c.query(`create policy ${policy} on factact.${t} for select to factact_migrator using(tenant_id=factact.current_tenant_id())`);
  const ownerBinding=await c.query(`select 1 from factact.operators o join factact_private.operator_identities i on i.tenant_id=o.tenant_id and i.operator_id=o.id
    join factact_private.scoped_grant_approvers a on a.issuer=i.issuer and a.subject=i.subject
    where o.tenant_id=$1 and o.id=$2 and o.status='ACTIVE' and o.read_authority_mode='SCOPED' and not o.request_portal_only
    and i.status='ACTIVE' and i.is_login_default and i.issuer=$3 and i.subject=$4 and a.status='ACTIVE' and a.approved_email='yoshihisa.hagisaka@atlib.jp'`,
    [tenant,owner,anchor.approved_by_issuer,anchor.approved_by_subject]);
  check(ownerBinding.rowCount===1,'OWNER_BINDING_MISMATCH');
  const actor=await c.query(`select 1 from factact.operators o join factact_private.operator_identities i on i.tenant_id=o.tenant_id and i.operator_id=o.id
    where o.tenant_id=$1 and o.id=$2 and o.email='test@atlib.jp' and o.status='ACTIVE' and o.read_authority_mode='SCOPED' and not o.request_portal_only
    and i.status='ACTIVE' and i.is_login_default and i.issuer='https://accounts.google.com'
    and not exists(select 1 from factact.operator_roles r where r.tenant_id=o.tenant_id and r.operator_id=o.id)`,[tenant,reception]);
  check(actor.rowCount===1,'RECEPTION_BINDING_MISMATCH');
  const profiles=(await c.query(`select id,version,status,effective_from,effective_to,configuration_json from factact.contract_profiles where tenant_id=$1 and service_id=$2 order by version`,[tenant,service])).rows;
  const v1=profiles[0],v2=profiles[1];
  const legacy={support:{enabled:true,executeRoles:['OPERATOR']},syntheticAcceptance:'D4-B'};
  check(profiles.length===2&&v1?.id===oldContract&&v1.version===1&&v1.status==='INACTIVE'&&eq(v1.configuration_json,legacy)&&v2?.id===newContract&&v2.version===2&&v2.status==='ACTIVE'&&v2.effective_to===null&&eq(v2.configuration_json,sonixSyntheticContract())&&iso(v1.effective_to)===iso(v2.effective_from),'CONTRACT_HISTORY_MISMATCH');
  const now=iso((await c.query('select transaction_timestamp() as at')).rows[0]?.at);
  if(gate==='resume-prepare')check(Date.parse(from)<=Date.parse(now)&&Date.parse(now)<Date.parse(until),'R02_WINDOW_NOT_ACTIVE');
  const parsed=await new PgJoinRepository(c,tenant).effectiveContracts(service,now);
  check(parsed.length===1&&parsed[0]?.id===newContract&&eq(parsed[0].configurationJson,sonixSyntheticContract()),'CANONICAL_CONTRACT_MISMATCH');
  const correction=(await c.query(`select actor_operator_id,metadata_json from factact.audit_events where tenant_id=$1 and aggregate_type='SERVICE' and aggregate_id=$2 and event_type='HOSTED_D4B3_SYNTHETIC_CONTRACT_CORRECTED'`,[tenant,service])).rows;
  const a=correction[0];
  check(correction.length===1&&a?.actor_operator_id===owner&&a.metadata_json?.approvalId===r5Approval&&a.metadata_json?.oldContractId===oldContract&&a.metadata_json?.newContractId===newContract&&eq(a.metadata_json?.oldConfiguration,legacy)&&eq(a.metadata_json?.newConfiguration,sonixSyntheticContract())&&a.metadata_json?.cutover===iso(v2.effective_from),'CORRECTION_AUDIT_MISMATCH');
  const grants=(await c.query(`select id,actor_operator_id,contract_profile_id,scope_kind,service_recipient_id,work_id,object_kind,operations,status,effective_from,effective_until,issued_by_operator_id,revoked_by_operator_id,revoked_at,revocation_reason
    from factact.scoped_actor_grants where tenant_id=$1 and service_id=$2`,[tenant,service])).rows;
  const oldFirst=grants.find(g=>g.id===oldIds[0]);check(oldFirst,'R4_GRANT_MISSING');
  const old=buildD4B3GrantPlan(iso(oldFirst.effective_from),iso(oldFirst.effective_until));
  // R5 historical window is authoritative in its fixed existing rows, not a new approval window.
  const historical=grants.find(g=>g.id===r5RequestIds.T01.issue);
  if(resume)check(historical,'R5_HISTORICAL_WINDOW_MISSING');
  const next=resume?buildD4B3R5GrantPlan(iso(historical.effective_from),iso(historical.effective_until)):fixedR5!;
  const expected=[
    ...old.preparation.map((g,i)=>({g,r:old.revocations.preparation[i]!,revoked:true})),
    ...next.preparation.map((g,i)=>({g,r:next.revocations.preparation[i]!,revoked:gate!=='work'})),
    ...(gate==='final'||resume?[{g:next.isolation,r:next.revocations.isolation,revoked:true}]:[]),
    ...(gate==='resume-final'&&r02?[{g:r02.isolation,r:r02.revocations.isolation,revoked:true}]:[])
  ];
  check(grants.length===expected.length,'GRANT_COUNT_MISMATCH');
  const expectedReceiptIds:string[]=[];let expectedAuditCount=0;
  for(const {g,r,revoked} of expected){
    const x=grants.find(y=>y.id===g.requestId),issue=receipts.find(y=>y.request_id===g.requestId);
    const p=issue?.payload;
    check(x&&x.actor_operator_id===reception&&x.contract_profile_id===g.contractProfileId&&x.scope_kind===g.scope.kind&&x.service_recipient_id===scopeRecipient(g)&&x.work_id===null&&x.object_kind===g.objectKind&&eq(x.operations,g.operations)&&iso(x.effective_from)===iso(g.effectiveFrom)&&iso(x.effective_until)===iso(g.effectiveUntil)&&x.issued_by_operator_id===owner&&x.status===(revoked?'REVOKED':'ACTIVE'),'GRANT_SCOPE_OR_STATE_MISMATCH');
    if(!revoked)check(Date.parse(now)>=Date.parse(g.effectiveFrom)&&Date.parse(now)<Date.parse(g.effectiveUntil!),'TEMPORARY_GRANT_EXPIRED');
    check(issue?.grant_id===g.requestId&&issue.operation==='ISSUE'&&p?.actor===reception&&p.service===service&&p.contract===g.contractProfileId&&p.scope===g.scope.kind&&p.recipient===scopeRecipient(g)&&p.work===null&&p.object===g.objectKind&&eq(p.operations,g.operations)&&iso(p.from)===iso(g.effectiveFrom)&&iso(p.until)===iso(g.effectiveUntil)&&p.reason===g.reason,'ISSUE_RECEIPT_MISMATCH');
    expectedReceiptIds.push(g.requestId);
    if(revoked){
      const rev=receipts.find(y=>y.request_id===r.payload.requestId);
      check(x.revoked_by_operator_id===owner&&x.revoked_at!==null&&x.revocation_reason===r.payload.reason&&rev?.grant_id===g.requestId&&rev.operation==='REVOKE'&&eq(rev.payload,{grantId:g.requestId,reason:r.payload.reason}),'REVOKE_RECEIPT_MISMATCH');
      expectedReceiptIds.push(r.payload.requestId);
    }
    const audit=(await c.query(`select event_type,actor_operator_id from factact.audit_events where tenant_id=$1 and aggregate_type='SCOPED_ACTOR_GRANT' and aggregate_id=$2 order by event_type`,[tenant,g.requestId])).rows;
    const types=(revoked?[...auditTypes]:auditTypes.slice(0,2)).sort();
    check(eq(audit,types.map(event_type=>({event_type,actor_operator_id:owner}))),'GRANT_AUDIT_MISMATCH');
    expectedAuditCount+=types.length;
  }
  check(eq(receipts.map(x=>x.request_id).sort(),expectedReceiptIds.sort()),'RECEIPT_COUNT_OR_ID_MISMATCH');
  check(expectedAuditCount===(gate==='work'?18:gate==='prep-revoked'?24:gate==='resume-final'?32:28),'AUDIT_COUNT_MISMATCH');
  const callers=(await c.query(`select id,organization_id from factact.people where tenant_id=$1 and id=any($2::uuid[]) and lifecycle_status='ACTIVE' order by id`,[tenant,[id('0201'),id('0202')]])).rows;
  check(eq(callers,[{id:id('0201'),organization_id:id('0101')},{id:id('0202'),organization_id:id('0102')}]),'CALLER_ORGANIZATION_MISMATCH');
  const orgRecipients=(await c.query(`select id,recipient_organization_id from factact.service_recipients where tenant_id=$1 and service_id=$2 and recipient_type='ORGANIZATION' and status='ACTIVE' order by id`,[tenant,service])).rows;
  check(eq(orgRecipients,[{id:id('0311'),recipient_organization_id:id('0101')},{id:id('0312'),recipient_organization_id:id('0102')}]),'ORGANIZATION_RECIPIENT_MISMATCH');
  check((await c.query(`select 1 from factact.work where tenant_id=$1 and id=$2`,[tenant,id('0899')])).rowCount===0,'MISSING_WORK_PROBE_COLLISION');
  const events=(await c.query(`select e.id,e.request_id,e.contract_profile_id,e.created_by_operator_id,e.caller_input_snapshot,r.recipient_type,r.recipient_id
    from factact.support_events e join factact.service_recipients r on r.tenant_id=e.tenant_id and r.id=e.service_recipient_id and r.service_id=e.service_id
    where e.tenant_id=$1 and e.service_id=$2 order by e.request_id`,[tenant,service])).rows;
  const works=(await c.query(`select id,support_event_id,contract_profile_id,work_type,lane from factact.work where tenant_id=$1 and service_id=$2`,[tenant,service])).rows;
  const decisions=(await c.query(`select support_event_id,request_id,revision,kind,service_recipient_id,recorded_by_operator_id from factact.support_event_beneficiary_decisions where tenant_id=$1 and service_id=$2 order by request_id`,[tenant,service])).rows;
  check(events.length===2&&works.length===2&&decisions.length===2,'WORK_OR_BENEFICIARY_COUNT_MISMATCH');
  const matchedWorks:string[]=[];
  for(const [i,req,person,rec,confirmation] of [[0,'0841','0201','0311','0842'],[1,'0843','0202','0312','0844']] as const){
    const e=events[i],d=decisions[i];const w=works.filter(x=>x.support_event_id===e?.id);
    check(e?.request_id===id(req)&&e.contract_profile_id===newContract&&e.created_by_operator_id===reception&&eq(e.caller_input_snapshot,{kind:'EXISTING',personId:id(person)})&&e.recipient_type==='PERSON'&&e.recipient_id===id(person),'CALLER_EVENT_MISMATCH');
    check(w.length===1&&w[0]?.id!==id('0899')&&w[0]?.contract_profile_id===newContract&&w[0]?.work_type==='INCIDENT'&&w[0]?.lane==='SUPPORT','WORK_LINK_MISMATCH');
    check(d?.support_event_id===e.id&&d.request_id===id(confirmation)&&d.revision===1&&d.kind==='CONFIRMED'&&d.service_recipient_id===id(rec)&&d.recorded_by_operator_id===reception,'BENEFICIARY_MISMATCH');
    matchedWorks.push(w[0]!.id);
  }
  check((await c.query(`select 1 from factact.support_work_records where tenant_id=$1 and (work_id=any($2::uuid[]) or request_id=$3) limit 1`,[tenant,works.map(w=>w.id),id('0845')])).rowCount===0,'UNEXPECTED_WORK_RECORD');
  for(const t of ['join_events','service_request_channels','service_request_participants'] as const)check((await c.query(`select 1 from factact.${t} where tenant_id=$1 and service_id=$2 limit 1`,[tenant,service])).rowCount===0,'UNEXPECTED_JOIN_OR_PHASE_B');
  await c.query('rollback');await noPolicy(c);
  if(gate==='resume-prepare'){
   check(matchedWorks.length===2&&publicKeyB64,'R02_HANDOFF_MISSING');
   const encrypted=sealR02Handoff({tenantId:tenant,ownerId:owner,workA:matchedWorks[0]!,workB:matchedWorks[1]!,from,until},publicKeyB64);
   return 'BROWSER_ISOLATION_RESUME_READY SEALED='+encrypted;
  }
  if(gate==='resume-final')return 'BROWSER_ISOLATION_RESUME_FINAL_PASS';
  return gate==='work'?'BROWSER_WORK_READY':gate==='prep-revoked'?'BROWSER_PREP_REVOKED':'BROWSER_FINAL_PASS';
 }catch(e){try{await c.query('rollback');}catch{discard=true;}throw e;}finally{c.release(discard);}
}
