/** D4-B3-R5: one synthetic contract version correction only. Not a migration. */
import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {r5Approval,oldContract,newContract,sonixSyntheticContract} from './d4b3r5-contract-config.js';
import {PgJoinRepository} from '../apps/web/src/server/persistence/join-repository.js';

const id=(suffix:string)=>`d4b00000-0000-4000-8000-00000000${suffix}`;
const service=id('0301'), reception=id('0401');
const oldConfig={support:{enabled:true,executeRoles:['OPERATOR']},syntheticAcceptance:'D4-B'};
const policy='hosted_d4b3r5_contract_correction';
const tables=['tenants','operators','operator_roles','organizations','people','services','contract_profiles','service_recipients','scoped_actor_grants','support_events','join_events','work','service_request_channels','service_request_participants','audit_events'] as const;
const oldIssues=['0711','0712','0713'].map(id),oldRevokes=['0721','0722','0723'].map(id);
const newIds=['0811','0812','0813','0821','0822','0823','0801','0802'].map(id);
const expectedRequests=[...oldIssues,...oldRevokes].sort();
const auditType='HOSTED_D4B3_SYNTHETIC_CONTRACT_CORRECTED';
function check(ok:unknown,code:string):asserts ok {if(!ok)throw Error(`STOP: ${code}`);}
const canonical=(v:unknown):string=>Array.isArray(v)?`[${v.map(canonical).join(',')}]`:v!==null&&typeof v==='object'?`{${Object.entries(v as Record<string,unknown>).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>`${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`:JSON.stringify(v);
const eq=(a:unknown,b:unknown)=>canonical(a)===canonical(b);
async function policies(c:PoolClient,tenant:string,create:boolean){
 if(create){
  check((await c.query("select 1 from pg_policies where schemaname='factact' and policyname=$1",[policy])).rowCount===0,'RESIDUAL_POLICY');
  await c.query("select set_config('factact.tenant_id',$1,true)",[tenant]);
  for(const t of tables){const col=t==='tenants'?'id':'tenant_id';const write=t==='contract_profiles'||t==='audit_events';await c.query(`create policy ${policy} on factact.${t} ${write?'':'for select'} to factact_migrator using(${col}=factact.current_tenant_id())${write?` with check(${col}=factact.current_tenant_id())`:''}`);}
 }else for(const t of [...tables].reverse())await c.query(`drop policy ${policy} on factact.${t}`);
}
async function verifyBaseline(c:PoolClient){
 // Use existing, durable approval receipts, not a fresh export of Owner IDs.
 // This only resolves the already registered target; it does not grant approval.
 const receipts=(await c.query(`select request_id,tenant_id,grant_id,operation,approved_by_operator_id,approved_by_issuer,approved_by_subject,payload
  from factact_private.scoped_grant_management_requests where request_id=any($1::uuid[]) order by request_id`,[expectedRequests])).rows;
 check(receipts.length===6&&eq(receipts.map(x=>x.request_id),expectedRequests),'OLD_RECEIPTS_NOT_EXACT');
 const first=receipts[0]!,tenant=first.tenant_id as string,owner=first.approved_by_operator_id as string;
 check(receipts.every(x=>x.tenant_id===tenant&&x.approved_by_operator_id===owner&&x.approved_by_issuer===first.approved_by_issuer&&x.approved_by_subject===first.approved_by_subject),'OLD_RECEIPT_APPROVER_MISMATCH');
 for(let i=0;i<3;i++){
  const issue=receipts.find(x=>x.request_id===oldIssues[i]),revoke=receipts.find(x=>x.request_id===oldRevokes[i]);
  const scopes=['SERVICE','SERVICE_RECIPIENT','SERVICE_RECIPIENT'],objects=['SUPPORT','REGISTRY','REGISTRY'],recipients=[null,id('0311'),id('0312')],ops=[['CREATE','UPDATE'],['READ'],['READ']];
  check(issue?.operation==='ISSUE'&&issue.grant_id===oldIssues[i]&&issue.payload?.actor===reception&&issue.payload?.service===service&&issue.payload?.contract===oldContract&&issue.payload?.scope===scopes[i]&&issue.payload?.object===objects[i]&&issue.payload?.recipient===recipients[i]&&issue.payload?.work===null&&eq(issue.payload?.operations,ops[i])&&revoke?.operation==='REVOKE'&&revoke.grant_id===oldIssues[i]&&revoke.payload?.grantId===oldIssues[i],'OLD_RECEIPT_SCOPE_MISMATCH');
 }
 check((await c.query('select 1 from factact_private.scoped_grant_management_requests where grant_id=any($1::uuid[])',[oldIssues])).rowCount===6,'OLD_GRANT_RECEIPT_COUNT');
 await policies(c,tenant,true);
 const binding=await c.query(`select 1 from factact.tenants t join factact.operators o on o.tenant_id=t.id
  join factact_private.operator_identities i on i.tenant_id=t.id and i.operator_id=o.id
  join factact_private.scoped_grant_approvers a on a.issuer=i.issuer and a.subject=i.subject
  where t.id=$1 and t.name='atLIB' and t.status='ACTIVE' and o.id=$2 and o.status='ACTIVE'
  and o.read_authority_mode='SCOPED' and not o.request_portal_only and i.status='ACTIVE' and i.is_login_default
  and i.issuer=$3 and i.subject=$4 and a.status='ACTIVE' and a.approved_email='yoshihisa.hagisaka@atlib.jp'`,[tenant,owner,first.approved_by_issuer,first.approved_by_subject]);
 check(binding.rowCount===1,'OWNER_BINDING_MISMATCH');
 const actor=await c.query(`select 1 from factact.operators o join factact_private.operator_identities i on i.tenant_id=o.tenant_id and i.operator_id=o.id
  where o.tenant_id=$1 and o.id=$2 and o.email='test@atlib.jp' and o.status='ACTIVE' and o.read_authority_mode='SCOPED' and not o.request_portal_only
  and i.status='ACTIVE' and i.is_login_default and i.issuer='https://accounts.google.com'
  and not exists(select 1 from factact.operator_roles r where r.tenant_id=o.tenant_id and r.operator_id=o.id)`,[tenant,reception]);
 check(actor.rowCount===1,'RECEPTION_BINDING_MISMATCH');
 const s=await c.query(`select 1 from factact.services where tenant_id=$1 and id=$2 and organization_id=$3 and status='ACTIVE' and service_model_code='JOSYS_KAIZEN'`,[tenant,service,id('0103')]);
 check(s.rowCount===1,'SERVICE_MISMATCH');
 const orgs=await c.query(`select id from factact.organizations where tenant_id=$1 and id=any($2::uuid[]) and status='ACTIVE' order by id`,[tenant,['0101','0102','0103','0104'].map(id)]);
 check(eq(orgs.rows.map(x=>x.id),['0101','0102','0103','0104'].map(id)),'ORGANIZATIONS_MISMATCH');
 const people=await c.query(`select id,organization_id from factact.people where tenant_id=$1 and id=any($2::uuid[]) and lifecycle_status='ACTIVE' order by id`,[tenant,['0201','0202'].map(id)]);
 check(eq(people.rows,[{id:id('0201'),organization_id:id('0101')},{id:id('0202'),organization_id:id('0102')}]),'CALLERS_MISMATCH');
 const recipients=await c.query(`select id,recipient_organization_id,recipient_type,status from factact.service_recipients where tenant_id=$1 and service_id=$2 order by id`,[tenant,service]);
 check(eq(recipients.rows,[{id:id('0311'),recipient_organization_id:id('0101'),recipient_type:'ORGANIZATION',status:'ACTIVE'},{id:id('0312'),recipient_organization_id:id('0102'),recipient_type:'ORGANIZATION',status:'ACTIVE'}]),'RECIPIENTS_MISMATCH');
 const phase=await c.query(`select metadata_json from factact.audit_events where tenant_id=$1 and aggregate_type='SERVICE' and aggregate_id=$2 and actor_operator_id=$3 and event_type='HOSTED_SONIX_PREREQUISITES_PHASE_A_BOOTSTRAPPED'`,[tenant,service,owner]);
 const m=phase.rows[0]?.metadata_json;
 check(phase.rowCount===1&&m?.synthetic===true&&m.phase==='A'&&m.receptionOperatorId===reception&&m.serviceId===service&&m.contractId===oldContract&&eq([...m.organizationIds].sort(),['0101','0102','0103','0104'].map(id))&&eq([...m.personIds].sort(),['0201','0202'].map(id))&&eq([...m.recipientIds].sort(),['0311','0312'].map(id)),'PHASE_A_AUDIT_MISMATCH');
 const g=await c.query(`select id,status,actor_operator_id,contract_profile_id,issued_by_operator_id,revoked_by_operator_id from factact.scoped_actor_grants where tenant_id=$1 and service_id=$2 order by id`,[tenant,service]);
 check(g.rowCount===3&&g.rows.every((x,i)=>x.id===oldIssues[i]&&x.status==='REVOKED'&&x.actor_operator_id===reception&&x.contract_profile_id===oldContract&&x.issued_by_operator_id===owner&&x.revoked_by_operator_id===owner),'OLD_GRANTS_NOT_REVOKED');
 const audit=await c.query(`select aggregate_id,event_type,actor_operator_id from factact.audit_events where tenant_id=$1 and aggregate_type='SCOPED_ACTOR_GRANT' and aggregate_id=any($2::uuid[]) order by aggregate_id,event_type`,[tenant,oldIssues]);
 const kinds=['SCOPED_GRANT_ISSUED','SCOPED_GRANT_REVOKED','SCOPED_GRANT_MANAGEMENT_ISSUE_APPROVED','SCOPED_GRANT_MANAGEMENT_REVOKE_APPROVED'].sort();
 check(eq(audit.rows,oldIssues.flatMap(x=>kinds.map(event_type=>({aggregate_id:x,event_type,actor_operator_id:owner})))),'OLD_GRANT_AUDIT_MISMATCH');
 for(const t of ['support_events','join_events','work','service_request_channels','service_request_participants'] as const){check((await c.query(`select 1 from factact.${t} where tenant_id=$1 and service_id=$2 limit 1`,[tenant,service])).rowCount===0,'EXISTING_BUSINESS_RECORDS');}
 check((await c.query(`select 1 from factact_private.scoped_grant_management_requests where request_id=any($1::uuid[]) or grant_id=any($1::uuid[])`,[newIds])).rowCount===0,'NEW_REQUEST_ID_COLLISION');
 return {tenant,owner};
}
export async function correctD4B3Contract(pool:Pool,mode:'preflight'|'apply'|'readback',options:{injectFailure?:boolean}={}):Promise<'READY_V1'|'CREATED_V2'|'READBACK_V2'> {
 check(mode==='preflight'||mode==='apply'||mode==='readback','INVALID_MODE');
 const c=await pool.connect();let discard=false;
 try{
  await c.query('begin');
  check((await c.query('select current_user')).rows[0]?.current_user==='factact_migrator','WRONG_PRINCIPAL');
  await c.query("set local lock_timeout='5s'");await c.query("set local statement_timeout='30s'");
  await c.query("select pg_advisory_xact_lock(hashtextextended('factact:hosted-sonix-synthetic-prerequisites',0))");
  const {tenant,owner}=await verifyBaseline(c);
  const contracts=(await c.query(`select id,version,status,effective_from,effective_to,configuration_json from factact.contract_profiles where tenant_id=$1 and service_id=$2 order by version ${mode==='apply'?'for update':''}`,[tenant,service])).rows;
  const v1=contracts[0];check(v1?.id===oldContract&&v1.version===1&&eq(v1.configuration_json,oldConfig),'OLD_CONTRACT_MISMATCH');
  const audit=await c.query(`select actor_operator_id,metadata_json from factact.audit_events where tenant_id=$1 and aggregate_type='SERVICE' and aggregate_id=$2 and event_type=$3`,[tenant,service,auditType]);
  const config=sonixSyntheticContract();
  if(mode==='apply'||mode==='preflight'){
   check(contracts.length===1&&v1.status==='ACTIVE'&&v1.effective_to===null&&audit.rowCount===0,'NOT_EXACT_R4_BASELINE');
   if(mode==='preflight'){await c.query('rollback');return 'READY_V1';}
   // Use database transaction time, not an invented historic contract date.
   const cut=(await c.query('select transaction_timestamp() as at')).rows[0]?.at as Date;
   check(cut instanceof Date&&cut.getTime()>new Date(v1.effective_from).getTime(),'INVALID_CUTOVER');
   const closed=await c.query(`update factact.contract_profiles set status='INACTIVE',effective_to=$4 where tenant_id=$1 and service_id=$2 and id=$3 and version=1 and status='ACTIVE' and effective_to is null`,[tenant,service,oldContract,cut]);check(closed.rowCount===1,'OLD_CONTRACT_CLOSE_FAILED');
   const inserted=await c.query(`insert into factact.contract_profiles(id,tenant_id,service_id,version,effective_from,status,configuration_json) values($1,$2,$3,2,$4,'ACTIVE',$5)`,[newContract,tenant,service,cut,config]);check(inserted.rowCount===1,'NEW_CONTRACT_INSERT_FAILED');
   const parsed=await new PgJoinRepository(c,tenant).effectiveContracts(service,cut.toISOString());check(parsed.length===1&&parsed[0]?.id===newContract&&parsed[0].version===2&&eq(parsed[0].configurationJson,config),'CANONICAL_VALIDATOR_FAILED');
   await c.query(`insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json) values($1,$2,'SERVICE',$3,$4,$5,$6::jsonb)`,[randomUUID(),tenant,service,auditType,owner,JSON.stringify({approvalId:r5Approval,synthetic:true,oldContractId:oldContract,newContractId:newContract,oldConfiguration:oldConfig,newConfiguration:config,cutover:cut.toISOString(),reason:'Correct malformed synthetic configuration; preserve version and revoked Grant history'})]);
   if(options.injectFailure)await c.query('select 1/0');
   await policies(c,tenant,false);await c.query('commit');return 'CREATED_V2';
  }
  const v2=contracts[1];check(contracts.length===2&&v1.status==='INACTIVE'&&v1.effective_to!==null&&v2?.id===newContract&&v2.version===2&&v2.status==='ACTIVE'&&v2.effective_to===null&&eq(v2.configuration_json,config)&&new Date(v1.effective_to).getTime()===new Date(v2.effective_from).getTime(),'VERSION2_READBACK_MISMATCH');
  const a=audit.rows[0];check(audit.rowCount===1&&a.actor_operator_id===owner&&a.metadata_json?.approvalId===r5Approval&&a.metadata_json?.synthetic===true&&a.metadata_json?.oldContractId===oldContract&&a.metadata_json?.newContractId===newContract&&eq(a.metadata_json?.oldConfiguration,oldConfig)&&eq(a.metadata_json?.newConfiguration,config)&&a.metadata_json?.cutover===new Date(v2.effective_from).toISOString(),'CORRECTION_AUDIT_MISMATCH');
  const at=(await c.query('select transaction_timestamp() as at')).rows[0]?.at as Date;
  const parsed=await new PgJoinRepository(c,tenant).effectiveContracts(service,at.toISOString());check(parsed.length===1&&parsed[0]?.id===newContract&&eq(parsed[0].configurationJson,config),'CANONICAL_READBACK_FAILED');
  // Temporary RLS policies are transactional DDL, not persisted. No business DML on readback.
  await c.query('rollback');return 'READBACK_V2';
 }catch(e){try{await c.query('rollback');}catch{discard=true;}throw e;}finally{c.release(discard);}
}
