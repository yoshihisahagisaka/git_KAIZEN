import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';

const uuid=z.uuid();
const manifestSchema=z.object({
 approvalId:z.string().trim().min(1).max(200),tenantId:uuid,approvedByOperatorId:uuid,
 organizations:z.array(z.object({id:uuid,name:z.string().min(1),kind:z.enum(['CUSTOMER_A','CUSTOMER_B','PARTNER'])}).strict()).length(3),
 people:z.array(z.object({id:uuid,organizationId:uuid,displayName:z.string().min(1)}).strict()).length(2),
 service:z.object({id:uuid,organizationId:uuid,name:z.string().min(1)}).strict(),
 contract:z.object({id:uuid,effectiveFrom:z.iso.datetime()}).strict(),
 recipients:z.array(z.object({id:uuid,organizationId:uuid}).strict()).length(2),
 receptionOperatorId:uuid,partnerOperatorId:uuid,
}).strict();
export type HostedSonixPrerequisiteManifest=z.infer<typeof manifestSchema>;
export type HostedSonixPrerequisiteResult='CREATED'|'EXISTS';
const policy='hosted_sonix_synthetic_prerequisites';
const tables=['tenants','operators','organizations','people','services','contract_profiles','service_recipients',
  'service_request_channels','service_request_participants','audit_events'] as const;

function sorted<T extends {id:string}>(rows:T[]){return [...rows].sort((a,b)=>a.id.localeCompare(b.id));}
function actorsValid(rows:Array<Record<string,unknown>>,m:HostedSonixPrerequisiteManifest){
 const reception=rows.find(x=>x.id===m.receptionOperatorId),partner=rows.find(x=>x.id===m.partnerOperatorId);
 return rows.length===2&&reception?.status==='ACTIVE'&&reception.read_authority_mode==='SCOPED'&&reception.request_portal_only===false&&
  partner?.status==='ACTIVE'&&partner.read_authority_mode==='SCOPED'&&partner.request_portal_only===true;
}
async function setPolicies(c:PoolClient,tenant:string,create:boolean){
 if(create){
  if((await c.query('select 1 from pg_policies where schemaname=\'factact\' and policyname=$1',[policy])).rowCount)
   throw new Error('SONIX prerequisite bootstrap policy already exists');
  await c.query("select set_config('factact.tenant_id',$1,true)",[tenant]);
  for(const table of tables){const column=table==='tenants'?'id':'tenant_id';await c.query(
   `create policy ${policy} on factact.${table} to factact_migrator using(${column}=factact.current_tenant_id()) with check(${column}=factact.current_tenant_id())`);}
 }else for(const table of tables)await c.query(`drop policy ${policy} on factact.${table}`);
}
async function state(c:PoolClient,m:HostedSonixPrerequisiteManifest){
 const tenant=await c.query('select status from factact.tenants where id=$1',[m.tenantId]);
 const approver=await c.query(`select o.status from factact.operators o
  join factact_private.operator_identities i on i.tenant_id=o.tenant_id and i.operator_id=o.id and i.status='ACTIVE'
  join factact_private.scoped_grant_approvers ga on ga.issuer=i.issuer and ga.subject=i.subject and ga.status='ACTIVE'
  where o.tenant_id=$1 and o.id=$2`,[m.tenantId,m.approvedByOperatorId]);
 const actors=await c.query('select id,status,read_authority_mode,request_portal_only from factact.operators where tenant_id=$1 and id=any($2::uuid[]) order by id',
  [m.tenantId,[m.receptionOperatorId,m.partnerOperatorId]]);
 const organizations=await c.query('select id,name,status from factact.organizations where tenant_id=$1 and id=any($2::uuid[]) order by id',
  [m.tenantId,m.organizations.map(x=>x.id)]);
 const people=await c.query('select id,organization_id,display_name,lifecycle_status from factact.people where tenant_id=$1 and id=any($2::uuid[]) order by id',
  [m.tenantId,m.people.map(x=>x.id)]);
 const service=await c.query('select id,organization_id,service_model_code,name,status from factact.services where tenant_id=$1 and id=$2',[m.tenantId,m.service.id]);
 const contract=await c.query('select id,service_id,version,effective_from,status,configuration_json from factact.contract_profiles where tenant_id=$1 and id=$2',[m.tenantId,m.contract.id]);
 const recipients=await c.query('select id,service_id,recipient_type,recipient_organization_id,status from factact.service_recipients where tenant_id=$1 and id=any($2::uuid[]) order by id',
  [m.tenantId,m.recipients.map(x=>x.id)]);
 const channel=await c.query('select service_id,contract_profile_id,provider_party_id,partner_party_id,enabled,teams_enabled from factact.service_request_channels where tenant_id=$1 and service_id=$2',[m.tenantId,m.service.id]);
 const participants=await c.query('select actor_operator_id,party_role,can_create,can_read,can_respond,enabled from factact.service_request_participants where tenant_id=$1 and service_id=$2 order by actor_operator_id',[m.tenantId,m.service.id]);
 const audit=await c.query(`select aggregate_id,actor_operator_id,metadata_json from factact.audit_events where tenant_id=$1
  and event_type='HOSTED_SONIX_SYNTHETIC_PREREQUISITES_BOOTSTRAPPED' and metadata_json->>'approvalId'=$2`,[m.tenantId,m.approvalId]);
 return {tenant,approver,actors,organizations,people,service,contract,recipients,channel,participants,audit};
}
function exact(s:Awaited<ReturnType<typeof state>>,m:HostedSonixPrerequisiteManifest){
 const config={support:{enabled:true,executeRoles:['OPERATOR']},syntheticAcceptance:'D4-B'};
 return s.tenant.rowCount===1&&s.tenant.rows[0].status==='ACTIVE'&&s.approver.rowCount===1&&s.approver.rows[0].status==='ACTIVE'&&
  actorsValid(s.actors.rows,m)&&
  JSON.stringify(s.organizations.rows)===JSON.stringify(sorted(m.organizations.map(x=>({id:x.id,name:x.name,status:'ACTIVE'}))))&&
  JSON.stringify(s.people.rows)===JSON.stringify(sorted(m.people.map(x=>({id:x.id,organization_id:x.organizationId,display_name:x.displayName,lifecycle_status:'ACTIVE'}))))&&
  s.service.rowCount===1&&Object.entries({id:m.service.id,organization_id:m.service.organizationId,service_model_code:'JOSYS_KAIZEN',name:m.service.name,status:'ACTIVE'}).every(([k,v])=>s.service.rows[0][k]===v)&&
  s.contract.rowCount===1&&s.contract.rows[0].id===m.contract.id&&s.contract.rows[0].service_id===m.service.id&&s.contract.rows[0].version===1&&s.contract.rows[0].status==='ACTIVE'&&
  new Date(s.contract.rows[0].effective_from).toISOString()===m.contract.effectiveFrom&&JSON.stringify(s.contract.rows[0].configuration_json)===JSON.stringify(config)&&
  JSON.stringify(s.recipients.rows)===JSON.stringify(sorted(m.recipients.map(x=>({id:x.id,service_id:m.service.id,recipient_type:'ORGANIZATION',recipient_organization_id:x.organizationId,status:'ACTIVE'}))))&&
  s.channel.rowCount===1&&s.channel.rows[0].service_id===m.service.id&&s.channel.rows[0].contract_profile_id===m.contract.id&&
  s.channel.rows[0].provider_party_id===m.organizations.find(x=>x.kind==='CUSTOMER_A')!.id&&s.channel.rows[0].partner_party_id===m.organizations.find(x=>x.kind==='PARTNER')!.id&&s.channel.rows[0].enabled===true&&s.channel.rows[0].teams_enabled===false&&
  s.participants.rowCount===2&&s.participants.rows.every(x=>x.can_create&&x.can_read&&x.can_respond&&x.enabled)&&
  s.audit.rowCount===1&&s.audit.rows[0].aggregate_id===m.service.id&&s.audit.rows[0].actor_operator_id===m.approvedByOperatorId&&s.audit.rows[0].metadata_json?.approvalId===m.approvalId;
}

export async function bootstrapHostedSonixPrerequisites(pool:Pool,input:unknown,options:{injectFailure?:boolean}={}):Promise<HostedSonixPrerequisiteResult>{
 const m=manifestSchema.parse(input),c=await pool.connect();
 try{
  await c.query('begin');if((await c.query<{current_user:string}>('select current_user')).rows[0]?.current_user!=='factact_migrator')throw new Error('SONIX prerequisite bootstrap requires the Migration Principal');
  await c.query("select pg_advisory_xact_lock(hashtextextended('factact:hosted-sonix-synthetic-prerequisites',0))");await setPolicies(c,m.tenantId,true);
  const current=await state(c,m);const any=current.organizations.rowCount||current.people.rowCount||current.service.rowCount||current.contract.rowCount||current.recipients.rowCount||current.channel.rowCount||current.participants.rowCount||current.audit.rowCount;
  if(any){if(!exact(current,m))throw new Error('Existing SONIX prerequisite data is partial or different');await setPolicies(c,m.tenantId,false);await c.query('commit');return 'EXISTS';}
  if(current.tenant.rowCount!==1||current.tenant.rows[0].status!=='ACTIVE'||current.approver.rowCount!==1||current.approver.rows[0].status!=='ACTIVE'||!actorsValid(current.actors.rows,m))throw new Error('Existing Tenant, approver and approved Synthetic Operators are required');
  for(const o of m.organizations)await c.query("insert into factact.organizations(id,tenant_id,name,status) values($1,$2,$3,'ACTIVE')",[o.id,m.tenantId,o.name]);
  for(const p of m.people)await c.query("insert into factact.people(id,tenant_id,organization_id,display_name,lifecycle_status) values($1,$2,$3,$4,'ACTIVE')",[p.id,m.tenantId,p.organizationId,p.displayName]);
  await c.query("insert into factact.services(id,tenant_id,organization_id,service_model_code,name,status) values($1,$2,$3,'JOSYS_KAIZEN',$4,'ACTIVE')",[m.service.id,m.tenantId,m.service.organizationId,m.service.name]);
  const config={support:{enabled:true,executeRoles:['OPERATOR']},syntheticAcceptance:'D4-B'};
  await c.query("insert into factact.contract_profiles(id,tenant_id,service_id,version,effective_from,status,configuration_json) values($1,$2,$3,1,$4,'ACTIVE',$5)",[m.contract.id,m.tenantId,m.service.id,m.contract.effectiveFrom,config]);
  for(const r of m.recipients)await c.query("insert into factact.service_recipients(id,tenant_id,service_id,recipient_type,recipient_organization_id,status) values($1,$2,$3,'ORGANIZATION',$4,'ACTIVE')",[r.id,m.tenantId,m.service.id,r.organizationId]);
  const provider=m.organizations.find(x=>x.kind==='CUSTOMER_A')!,partner=m.organizations.find(x=>x.kind==='PARTNER')!;
  await c.query('insert into factact.service_request_channels(tenant_id,service_id,contract_profile_id,provider_party_id,partner_party_id,enabled,teams_enabled) values($1,$2,$3,$4,$5,true,false)',[m.tenantId,m.service.id,m.contract.id,provider.id,partner.id]);
  await c.query("insert into factact.service_request_participants(tenant_id,service_id,contract_profile_id,actor_operator_id,party_role,can_create,can_read,can_respond,enabled) values($1,$2,$3,$4,'PROVIDER',true,true,true,true),($1,$2,$3,$5,'PARTNER',true,true,true,true)",[m.tenantId,m.service.id,m.contract.id,m.receptionOperatorId,m.partnerOperatorId]);
  await c.query(`insert into factact.audit_events(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
    values($1,$2,'SERVICE',$3,'HOSTED_SONIX_SYNTHETIC_PREREQUISITES_BOOTSTRAPPED',$4,$5::jsonb)`,[randomUUID(),m.tenantId,m.service.id,m.approvedByOperatorId,JSON.stringify({approvalId:m.approvalId,synthetic:true,organizationIds:m.organizations.map(x=>x.id),recipientIds:m.recipients.map(x=>x.id)})]);
  if(options.injectFailure)await c.query('select 1/0');await setPolicies(c,m.tenantId,false);await c.query('commit');return 'CREATED';
 }catch(error){await c.query('rollback');throw error;}finally{c.release();}
}
