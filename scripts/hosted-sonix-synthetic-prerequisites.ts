import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {newContract,oldContract,r5Approval,sonixSyntheticContract} from './d4b3r5-contract-config.js';
import {PgJoinRepository} from '../apps/web/src/server/persistence/join-repository.js';

export const r5PhaseBApproval='PO-D4B3-R5-PHASE-B-20261219';
const r5Service='d4b00000-0000-4000-8000-000000000301';
const r5Reception='d4b00000-0000-4000-8000-000000000401';
const r5Partner='d4b00000-0000-4000-8000-000000000403';
const r5LegacyConfig={support:{enabled:true,executeRoles:['OPERATOR']},syntheticAcceptance:'D4-B'};

const uuid=z.uuid();
const manifestSchema=z.object({
  phaseAApprovalId:z.string().trim().min(1).max(200),phaseBApprovalId:z.string().trim().min(1).max(200),
  tenantId:uuid,approvedByOperatorId:uuid,receptionOperatorId:uuid,partnerOperatorId:uuid,
  organizations:z.array(z.object({id:uuid,name:z.string().min(1),kind:z.enum(['CUSTOMER_A','CUSTOMER_B','PARTNER','PROVIDER'])}).strict()).length(4),
  people:z.array(z.object({id:uuid,organizationId:uuid,displayName:z.string().min(1)}).strict()).length(2),
  service:z.object({id:uuid,organizationId:uuid,name:z.string().min(1)}).strict(),
  contract:z.object({id:uuid,effectiveFrom:z.iso.datetime()}).strict(),
  recipients:z.array(z.object({id:uuid,organizationId:uuid}).strict()).length(2),
}).strict().superRefine((m,context)=>{
  const byKind=(kind:'CUSTOMER_A'|'CUSTOMER_B'|'PARTNER'|'PROVIDER')=>m.organizations.filter(x=>x.kind===kind);
  for(const kind of ['CUSTOMER_A','CUSTOMER_B','PARTNER','PROVIDER'] as const)
    if(byKind(kind).length!==1)context.addIssue({code:'custom',path:['organizations'],message:`Exactly one ${kind} is required`});
  if(new Set(m.organizations.map(x=>x.id)).size!==4||new Set(m.people.map(x=>x.id)).size!==2||
    new Set(m.recipients.map(x=>x.id)).size!==2)
    context.addIssue({code:'custom',path:[],message:'Synthetic manifest IDs must be unique within each object kind'});
  const orgIds=new Set(m.organizations.map(x=>x.id));
  if(!orgIds.has(m.service.organizationId)||m.people.some(x=>!orgIds.has(x.organizationId))||m.recipients.some(x=>!orgIds.has(x.organizationId)))
    context.addIssue({code:'custom',path:[],message:'Synthetic manifest relations must reference fixed Organizations'});
  if(m.service.organizationId!==byKind('PARTNER')[0]?.id)
    context.addIssue({code:'custom',path:['service','organizationId'],message:'Partner must be the Service contract Organization'});
  const recipientOrganizationIds=new Set([byKind('CUSTOMER_A')[0]?.id,byKind('CUSTOMER_B')[0]?.id]);
  if(new Set(m.people.map(x=>x.organizationId)).size!==2||new Set(m.recipients.map(x=>x.organizationId)).size!==2||
    m.people.some(x=>!recipientOrganizationIds.has(x.organizationId))||
    m.recipients.some(x=>!recipientOrganizationIds.has(x.organizationId)))
    context.addIssue({code:'custom',path:[],message:'Callers and Recipients must map exactly to Customer A and B'});
  const all=[...m.organizations.map(x=>x.id),...m.people.map(x=>x.id),m.service.id,m.contract.id,...m.recipients.map(x=>x.id),
    m.receptionOperatorId,m.partnerOperatorId,m.approvedByOperatorId];
  if(new Set(all).size!==all.length)context.addIssue({code:'custom',path:[],message:'Synthetic manifest IDs must not overlap'});
});
export type HostedSonixPrerequisiteManifest=z.infer<typeof manifestSchema>;
export type HostedSonixPrerequisiteResult='CREATED'|'EXISTS';
type Phase='A'|'B';
const policies={A:'hosted_sonix_prerequisites_phase_a',B:'hosted_sonix_prerequisites_phase_b'} as const;
const tables={
  A:['tenants','operators','organizations','people','services','contract_profiles','service_recipients','audit_events'],
  B:['tenants','operators','organizations','people','services','contract_profiles','service_recipients','service_request_channels','service_request_participants','audit_events'],
} as const;

function sorted<T extends {id:string}>(rows:T[]){return [...rows].sort((a,b)=>a.id.localeCompare(b.id));}
function canonical(value:unknown):string{
  if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;
  if(value!==null&&typeof value==='object')return `{${Object.entries(value as Record<string,unknown>).sort(([a],[b])=>a.localeCompare(b))
    .map(([key,item])=>`${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  return JSON.stringify(value);
}
function fixedOrganizations(m:HostedSonixPrerequisiteManifest){
  return {provider:m.organizations.find(x=>x.kind==='PROVIDER')!,customerB:m.organizations.find(x=>x.kind==='CUSTOMER_B')!,
    partner:m.organizations.find(x=>x.kind==='PARTNER')!};
}
function auditMetadata(m:HostedSonixPrerequisiteManifest,phase:Phase,contractId=m.contract.id){
  return phase==='A'?{approvalId:m.phaseAApprovalId,phase:'A',synthetic:true,receptionOperatorId:m.receptionOperatorId,
    organizationIds:m.organizations.map(x=>x.id),personIds:m.people.map(x=>x.id),serviceId:m.service.id,contractId:m.contract.id,
    recipientIds:m.recipients.map(x=>x.id)}:
   {approvalId:m.phaseBApprovalId,phase:'B',synthetic:true,serviceId:m.service.id,contractId,
    providerOrganizationId:fixedOrganizations(m).provider.id,partnerOrganizationId:fixedOrganizations(m).partner.id,
    participants:[{actorOperatorId:m.receptionOperatorId,partyRole:'PROVIDER',canCreate:true,canRead:true,canRespond:true},
      {actorOperatorId:m.partnerOperatorId,partyRole:'PARTNER',canCreate:true,canRead:true,canRespond:true}]};
}
async function setPolicies(c:PoolClient,tenant:string,phase:Phase,create:boolean){
  const name=policies[phase];
  if(create){
    if((await c.query("select 1 from pg_policies where schemaname='factact' and policyname=$1",[name])).rowCount)
      throw new Error(`SONIX prerequisite Phase ${phase} policy already exists`);
    await c.query("select set_config('factact.tenant_id',$1,true)",[tenant]);
    for(const table of tables[phase]){const column=table==='tenants'?'id':'tenant_id';await c.query(
      `create policy ${name} on factact.${table} to factact_migrator using(${column}=factact.current_tenant_id()) with check(${column}=factact.current_tenant_id())`);}
  }else for(const table of tables[phase])await c.query(`drop policy ${name} on factact.${table}`);
}
async function commonState(c:PoolClient,m:HostedSonixPrerequisiteManifest){
  const tenant=await c.query('select status from factact.tenants where id=$1',[m.tenantId]);
  const approver=await c.query(`select o.id operator_id,o.tenant_id,o.status operator_status,i.issuer,i.subject,
      i.status identity_status,i.is_login_default,ga.status approver_status
    from factact.operators o join factact_private.operator_identities i
      on i.tenant_id=o.tenant_id and i.operator_id=o.id and i.status='ACTIVE'
    join factact_private.scoped_grant_approvers ga on ga.issuer=i.issuer and ga.subject=i.subject and ga.status='ACTIVE'
    where o.tenant_id=$1 and o.id=$2`,[m.tenantId,m.approvedByOperatorId]);
  return {tenant,approver};
}
function commonValid(s:Awaited<ReturnType<typeof commonState>>,m:HostedSonixPrerequisiteManifest){
  const a=s.approver.rows[0];
  return s.tenant.rowCount===1&&s.tenant.rows[0].status==='ACTIVE'&&s.approver.rowCount===1&&
    a.operator_id===m.approvedByOperatorId&&a.tenant_id===m.tenantId&&a.operator_status==='ACTIVE'&&
    a.identity_status==='ACTIVE'&&a.is_login_default===true&&a.approver_status==='ACTIVE';
}
async function phaseAState(c:PoolClient,m:HostedSonixPrerequisiteManifest){
  const common=await commonState(c,m);
  const reception=await c.query('select id,status,read_authority_mode,request_portal_only from factact.operators where tenant_id=$1 and id=$2',[m.tenantId,m.receptionOperatorId]);
  const organizations=await c.query('select id,name,status from factact.organizations where tenant_id=$1 and id=any($2::uuid[]) order by id',[m.tenantId,m.organizations.map(x=>x.id)]);
  const people=await c.query('select id,organization_id,display_name,lifecycle_status from factact.people where tenant_id=$1 and id=any($2::uuid[]) order by id',[m.tenantId,m.people.map(x=>x.id)]);
  const service=await c.query('select id,organization_id,service_model_code,name,status from factact.services where tenant_id=$1 and id=$2',[m.tenantId,m.service.id]);
  const contract=await c.query('select id,service_id,version,effective_from,effective_to,status,configuration_json from factact.contract_profiles where tenant_id=$1 and id=$2',[m.tenantId,m.contract.id]);
  const recipients=await c.query('select id,service_id,recipient_type,recipient_organization_id,status from factact.service_recipients where tenant_id=$1 and id=any($2::uuid[]) order by id',[m.tenantId,m.recipients.map(x=>x.id)]);
  const audit=await c.query(`select aggregate_id,actor_operator_id,metadata_json from factact.audit_events where tenant_id=$1
    and event_type='HOSTED_SONIX_PREREQUISITES_PHASE_A_BOOTSTRAPPED' and metadata_json->>'approvalId'=$2`,[m.tenantId,m.phaseAApprovalId]);
  return {...common,reception,organizations,people,service,contract,recipients,audit};
}
function receptionValid(row:Record<string,unknown>|undefined,m:HostedSonixPrerequisiteManifest){
  return row?.id===m.receptionOperatorId&&row.status==='ACTIVE'&&row.read_authority_mode==='SCOPED'&&row.request_portal_only===false;
}
function phaseACommonExact(s:Awaited<ReturnType<typeof phaseAState>>,m:HostedSonixPrerequisiteManifest){
  const e=s.audit.rows[0];
  return commonValid(s,m)&&s.reception.rowCount===1&&receptionValid(s.reception.rows[0],m)&&
    JSON.stringify(s.organizations.rows)===JSON.stringify(sorted(m.organizations.map(x=>({id:x.id,name:x.name,status:'ACTIVE'}))))&&
    JSON.stringify(s.people.rows)===JSON.stringify(sorted(m.people.map(x=>({id:x.id,organization_id:x.organizationId,display_name:x.displayName,lifecycle_status:'ACTIVE'}))))&&
    s.service.rowCount===1&&Object.entries({id:m.service.id,organization_id:m.service.organizationId,service_model_code:'JOSYS_KAIZEN',name:m.service.name,status:'ACTIVE'}).every(([k,v])=>s.service.rows[0][k]===v)&&
    JSON.stringify(s.recipients.rows)===JSON.stringify(sorted(m.recipients.map(x=>({id:x.id,service_id:m.service.id,recipient_type:'ORGANIZATION',recipient_organization_id:x.organizationId,status:'ACTIVE'}))))&&
    s.audit.rowCount===1&&e.aggregate_id===m.service.id&&e.actor_operator_id===m.approvedByOperatorId&&canonical(e.metadata_json)===canonical(auditMetadata(m,'A'));
}
function phaseAExact(s:Awaited<ReturnType<typeof phaseAState>>,m:HostedSonixPrerequisiteManifest){
  const v=s.contract.rows[0];
  return phaseACommonExact(s,m)&&s.contract.rowCount===1&&v.id===m.contract.id&&v.service_id===m.service.id&&
    v.version===1&&v.status==='ACTIVE'&&v.effective_to===null&&new Date(v.effective_from).toISOString()===m.contract.effectiveFrom&&
    canonical(v.configuration_json)===canonical(sonixSyntheticContract());
}

function requireR5PhaseBManifest(m:HostedSonixPrerequisiteManifest){
  const fixed=(suffix:string)=>`d4b00000-0000-4000-8000-00000000${suffix}`;
  if(m.phaseBApprovalId!==r5PhaseBApproval||m.service.id!==r5Service||m.contract.id!==oldContract||
     m.receptionOperatorId!==r5Reception||m.partnerOperatorId!==r5Partner||
     m.service.organizationId!==fixed('0103')||
     ![['CUSTOMER_A','0101'],['CUSTOMER_B','0102'],['PARTNER','0103'],['PROVIDER','0104']].every(([kind,suffix])=>
       m.organizations.some(o=>o.kind===kind&&o.id===fixed(suffix!)))||
     ![['0201','0101'],['0202','0102']].every(([person,org])=>
       m.people.some(p=>p.id===fixed(person!)&&p.organizationId===fixed(org!)))||
     ![['0311','0101'],['0312','0102']].every(([recipient,org])=>
       m.recipients.some(r=>r.id===fixed(recipient!)&&r.organizationId===fixed(org!))))
    throw new Error('R5 Phase B fixed manifest mismatch');
}

// Verify immutable Phase A + exact R5 correction. The original manifest retains v1;
// only the channel and participant references use the independently verified v2.
async function recoveredPhaseAExact(c:PoolClient,s:Awaited<ReturnType<typeof phaseAState>>,m:HostedSonixPrerequisiteManifest){
  if(!phaseACommonExact(s,m))return false;
  const originalAudit=await c.query(`select 1 from factact.audit_events where tenant_id=$1 and aggregate_type='SERVICE'
    and aggregate_id=$2 and event_type='HOSTED_SONIX_PREREQUISITES_PHASE_A_BOOTSTRAPPED'`,[m.tenantId,m.service.id]);
  if(originalAudit.rowCount!==1)return false;
  const profiles=(await c.query(`select id,service_id,version,status,effective_from,effective_to,configuration_json
    from factact.contract_profiles where tenant_id=$1 and service_id=$2 order by version`,[m.tenantId,m.service.id])).rows;
  const v1=profiles[0],v2=profiles[1],config=sonixSyntheticContract();
  if(profiles.length!==2||v1?.id!==oldContract||v1.version!==1||v1.status!=='INACTIVE'||
    new Date(v1.effective_from).toISOString()!==m.contract.effectiveFrom||v1.effective_to===null||
    canonical(v1.configuration_json)!==canonical(r5LegacyConfig)||
    v2?.id!==newContract||v2.version!==2||v2.status!=='ACTIVE'||v2.effective_to!==null||
    canonical(v2.configuration_json)!==canonical(config)||
    new Date(v1.effective_to).getTime()!==new Date(v2.effective_from).getTime())return false;
  const cutover=new Date(v2.effective_from).toISOString();
  if(Date.parse(cutover)<=Date.parse(m.contract.effectiveFrom))return false;
  const audit=(await c.query(`select actor_operator_id,metadata_json from factact.audit_events
    where tenant_id=$1 and aggregate_type='SERVICE' and aggregate_id=$2
      and event_type='HOSTED_D4B3_SYNTHETIC_CONTRACT_CORRECTED'`,[m.tenantId,m.service.id])).rows;
  if(audit.length!==1||audit[0].actor_operator_id!==m.approvedByOperatorId||
     canonical(audit[0].metadata_json)!==canonical({approvalId:r5Approval,synthetic:true,oldContractId:oldContract,
       newContractId:newContract,oldConfiguration:r5LegacyConfig,newConfiguration:config,cutover,
       reason:'Correct malformed synthetic configuration; preserve version and revoked Grant history'}))return false;
  const at=(await c.query('select transaction_timestamp() as at')).rows[0].at as Date;
  const active=await new PgJoinRepository(c,m.tenantId).effectiveContracts(m.service.id,at.toISOString());
  return active.length===1&&active[0]?.id===newContract&&active[0].version===2&&canonical(active[0].configurationJson)===canonical(config);
}

async function phaseBState(c:PoolClient,m:HostedSonixPrerequisiteManifest,recoveredV2:boolean){
  const phaseA=await phaseAState(c,m);
  const phaseAValid=recoveredV2?await recoveredPhaseAExact(c,phaseA,m):phaseAExact(phaseA,m);
  const actors=await c.query('select id,status,read_authority_mode,request_portal_only from factact.operators where tenant_id=$1 and id=any($2::uuid[]) order by id',[m.tenantId,[m.receptionOperatorId,m.partnerOperatorId]]);
  const channel=await c.query('select service_id,contract_profile_id,provider_party_id,partner_party_id,enabled,teams_enabled from factact.service_request_channels where tenant_id=$1 and service_id=$2',[m.tenantId,m.service.id]);
  const participants=await c.query('select actor_operator_id,contract_profile_id,party_role,can_create,can_read,can_respond,enabled from factact.service_request_participants where tenant_id=$1 and service_id=$2 order by actor_operator_id',[m.tenantId,m.service.id]);
  const audit=recoveredV2?await c.query(`select aggregate_id,actor_operator_id,metadata_json from factact.audit_events where tenant_id=$1
    and aggregate_type='SERVICE' and aggregate_id=$2 and event_type='HOSTED_SONIX_PREREQUISITES_PHASE_B_BOOTSTRAPPED'`,[m.tenantId,m.service.id]):
    await c.query(`select aggregate_id,actor_operator_id,metadata_json from factact.audit_events where tenant_id=$1
    and event_type='HOSTED_SONIX_PREREQUISITES_PHASE_B_BOOTSTRAPPED' and metadata_json->>'approvalId'=$2`,[m.tenantId,m.phaseBApprovalId]);
  return {phaseAValid,actors,channel,participants,audit};
}
function actorsValid(rows:Array<Record<string,unknown>>,m:HostedSonixPrerequisiteManifest){
  const reception=rows.find(x=>x.id===m.receptionOperatorId),partner=rows.find(x=>x.id===m.partnerOperatorId);
  return rows.length===2&&receptionValid(reception,m)&&partner?.status==='ACTIVE'&&partner.read_authority_mode==='SCOPED'&&partner.request_portal_only===true;
}
function phaseBPrerequisites(s:Awaited<ReturnType<typeof phaseBState>>,m:HostedSonixPrerequisiteManifest){
  return s.phaseAValid&&actorsValid(s.actors.rows,m);
}
function phaseBExact(s:Awaited<ReturnType<typeof phaseBState>>,m:HostedSonixPrerequisiteManifest,contractId:string){
  const orgs=fixedOrganizations(m),e=s.audit.rows[0];
  const expectedParticipants=[{actor_operator_id:m.receptionOperatorId,contract_profile_id:contractId,party_role:'PROVIDER',can_create:true,can_read:true,can_respond:true,enabled:true},
    {actor_operator_id:m.partnerOperatorId,contract_profile_id:contractId,party_role:'PARTNER',can_create:true,can_read:true,can_respond:true,enabled:true}].sort((a,b)=>a.actor_operator_id.localeCompare(b.actor_operator_id));
  return phaseBPrerequisites(s,m)&&s.channel.rowCount===1&&s.channel.rows[0].service_id===m.service.id&&
    s.channel.rows[0].contract_profile_id===contractId&&s.channel.rows[0].provider_party_id===orgs.provider.id&&
    s.channel.rows[0].partner_party_id===orgs.partner.id&&s.channel.rows[0].enabled===true&&s.channel.rows[0].teams_enabled===false&&
    JSON.stringify(s.participants.rows)===JSON.stringify(expectedParticipants)&&s.audit.rowCount===1&&
    e.aggregate_id===m.service.id&&e.actor_operator_id===m.approvedByOperatorId&&canonical(e.metadata_json)===canonical(auditMetadata(m,'B',contractId));
}

async function executePhase(pool:Pool,input:unknown,phase:Phase,options:{injectFailure?:boolean;recoveredV2?:boolean;readback?:boolean}={}):Promise<HostedSonixPrerequisiteResult>{
  const m=manifestSchema.parse(input);
  if(options.recoveredV2){if(phase!=='B')throw new Error('R5 recovery is Phase B only');requireR5PhaseBManifest(m);}
  if(options.readback&&!options.recoveredV2)throw new Error('R5 Phase B readback requires recovered mode');
  const contractId=options.recoveredV2?newContract:m.contract.id,c=await pool.connect();
  try{
    await c.query('begin');
    if((await c.query<{current_user:string}>('select current_user')).rows[0]?.current_user!=='factact_migrator')
      throw new Error('SONIX prerequisite bootstrap requires the Migration Principal');
    await c.query("select pg_advisory_xact_lock(hashtextextended('factact:hosted-sonix-synthetic-prerequisites',0))");
    await setPolicies(c,m.tenantId,phase,true);
    if(phase==='A'){
      const current=await phaseAState(c,m),any=current.organizations.rowCount||current.people.rowCount||current.service.rowCount||current.contract.rowCount||current.recipients.rowCount||current.audit.rowCount;
      if(any){if(!phaseAExact(current,m))throw new Error('Existing SONIX prerequisite Phase A data is partial or different');await setPolicies(c,m.tenantId,phase,false);await c.query('commit');return 'EXISTS';}
      if(!commonValid(current,m)||current.reception.rowCount!==1||!receptionValid(current.reception.rows[0],m))
        throw new Error('Existing Tenant, approver and Reception Operator are required');
      for(const o of m.organizations)await c.query("insert into factact.organizations(id,tenant_id,name,status) values($1,$2,$3,'ACTIVE')",[o.id,m.tenantId,o.name]);
      for(const p of m.people)await c.query("insert into factact.people(id,tenant_id,organization_id,display_name,lifecycle_status) values($1,$2,$3,$4,'ACTIVE')",[p.id,m.tenantId,p.organizationId,p.displayName]);
      await c.query("insert into factact.services(id,tenant_id,organization_id,service_model_code,name,status) values($1,$2,$3,'JOSYS_KAIZEN',$4,'ACTIVE')",[m.service.id,m.tenantId,m.service.organizationId,m.service.name]);
      const config=sonixSyntheticContract();
      await c.query("insert into factact.contract_profiles(id,tenant_id,service_id,version,effective_from,status,configuration_json) values($1,$2,$3,1,$4,'ACTIVE',$5)",[m.contract.id,m.tenantId,m.service.id,m.contract.effectiveFrom,config]);
      for(const r of m.recipients)await c.query("insert into factact.service_recipients(id,tenant_id,service_id,recipient_type,recipient_organization_id,status) values($1,$2,$3,'ORGANIZATION',$4,'ACTIVE')",[r.id,m.tenantId,m.service.id,r.organizationId]);
      await c.query(`insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
        values($1,$2,'SERVICE',$3,'HOSTED_SONIX_PREREQUISITES_PHASE_A_BOOTSTRAPPED',$4,$5::jsonb)`,[randomUUID(),m.tenantId,m.service.id,m.approvedByOperatorId,JSON.stringify(auditMetadata(m,'A'))]);
    }else{
      const current=await phaseBState(c,m,options.recoveredV2===true),any=current.channel.rowCount||current.participants.rowCount||current.audit.rowCount;
      if(options.readback){if(!phaseBExact(current,m,contractId))throw new Error('R5 Phase B independent readback mismatch');await c.query('rollback');return 'EXISTS';}
      if(any){if(!phaseBExact(current,m,contractId))throw new Error('Existing SONIX prerequisite Phase B data is partial or different');await setPolicies(c,m.tenantId,phase,false);await c.query('commit');return 'EXISTS';}
      if(!phaseBPrerequisites(current,m))throw new Error('Phase A, Reception and Partner Operators are required before Phase B');
      const orgs=fixedOrganizations(m);
      await c.query('insert into factact.service_request_channels(tenant_id,service_id,contract_profile_id,provider_party_id,partner_party_id,enabled,teams_enabled) values($1,$2,$3,$4,$5,true,false)',[m.tenantId,m.service.id,contractId,orgs.provider.id,orgs.partner.id]);
      await c.query("insert into factact.service_request_participants(tenant_id,service_id,contract_profile_id,actor_operator_id,party_role,can_create,can_read,can_respond,enabled) values($1,$2,$3,$4,'PROVIDER',true,true,true,true),($1,$2,$3,$5,'PARTNER',true,true,true,true)",[m.tenantId,m.service.id,contractId,m.receptionOperatorId,m.partnerOperatorId]);
      await c.query(`insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
        values($1,$2,'SERVICE',$3,'HOSTED_SONIX_PREREQUISITES_PHASE_B_BOOTSTRAPPED',$4,$5::jsonb)`,[randomUUID(),m.tenantId,m.service.id,m.approvedByOperatorId,JSON.stringify(auditMetadata(m,'B',contractId))]);
    }
    if(options.injectFailure)await c.query('select 1/0');
    await setPolicies(c,m.tenantId,phase,false);await c.query('commit');return 'CREATED';
  }catch(error){await c.query('rollback');throw error;}finally{c.release();}
}

export const bootstrapHostedSonixPrerequisitesPhaseA=(pool:Pool,input:unknown,options:{injectFailure?:boolean}={})=>executePhase(pool,input,'A',options);
export const bootstrapHostedSonixPrerequisitesPhaseB=(pool:Pool,input:unknown,options:{injectFailure?:boolean}={})=>executePhase(pool,input,'B',options);
export const bootstrapHostedSonixPrerequisitesPhaseBR5=(pool:Pool,input:unknown,options:{injectFailure?:boolean}={})=>
  executePhase(pool,input,'B',{...options,recoveredV2:true});
export async function readbackHostedSonixPrerequisitesPhaseBR5(pool:Pool,input:unknown):Promise<'PHASE_B_R5_READBACK_PASS'>{
  await executePhase(pool,input,'B',{recoveredV2:true,readback:true});
  return 'PHASE_B_R5_READBACK_PASS';
}
