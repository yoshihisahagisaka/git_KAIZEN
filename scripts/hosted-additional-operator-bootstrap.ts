import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';

const issuer='https://accounts.google.com';
const approvalSchema=z.object({
  approvalId:z.string().trim().min(1).max(200),tenantId:z.uuid(),
  operatorId:z.uuid(),operatorEmail:z.email(),operatorDisplayName:z.string().trim().min(1).max(500),
  requestPortalOnly:z.boolean(),readAuthorityMode:z.literal('SCOPED'),roles:z.tuple([]),
  issuer:z.literal(issuer),subject:z.string().min(1).max(1000),approvedByOperatorId:z.uuid(),
}).strict();
const proofSchema=z.object({issuer:z.literal(issuer),subject:z.string().min(1).max(1000),
  verifiedEmail:z.email(),verifiedAt:z.iso.datetime()}).strict();
export type HostedAdditionalOperatorApproval=z.infer<typeof approvalSchema>;
export type HostedAdditionalOperatorResult='CREATED'|'EXISTS';
const policy='hosted_additional_operator_bootstrap';
const tables=['tenants','operators','operator_roles','audit_events'] as const;

function validateProof(a:HostedAdditionalOperatorApproval,proofInput:unknown,now:number){
  const proof=proofSchema.parse(proofInput),age=now-Date.parse(proof.verifiedAt);
  if(age<0||age>10*60*1000)throw new Error('Fresh verified Google identity proof required');
  if(proof.issuer!==a.issuer||proof.subject!==a.subject)
    throw new Error('Verified Google identity does not match the approved issuer/subject');
  if(proof.verifiedEmail.toLowerCase()!==a.operatorEmail.toLowerCase())
    throw new Error('Verified Google email does not match the approved Operator email');
  return proof;
}

async function policies(client:PoolClient,tenant:string,create:boolean){
  if(create){
    const current=await client.query('select 1 from pg_policies where schemaname=\'factact\' and policyname=$1',[policy]);
    if(current.rowCount)throw new Error('Additional Operator bootstrap policy already exists');
    await client.query("select set_config('factact.tenant_id',$1,true)",[tenant]);
    for(const table of tables){const column=table==='tenants'?'id':'tenant_id';await client.query(
      `create policy ${policy} on factact.${table} to factact_migrator using(${column}=factact.current_tenant_id()) with check(${column}=factact.current_tenant_id())`);}
  }else for(const table of tables)await client.query(`drop policy ${policy} on factact.${table}`);
}

async function state(client:PoolClient,a:HostedAdditionalOperatorApproval){
  const tenant=await client.query('select status from factact.tenants where id=$1',[a.tenantId]);
  const approver=await client.query(`select o.id operator_id,o.tenant_id,o.status operator_status,
      i.issuer,i.subject,i.status identity_status,i.is_login_default,ga.status approver_status
    from factact.operators o
    join factact_private.operator_identities i on i.tenant_id=o.tenant_id and i.operator_id=o.id and i.status='ACTIVE'
    join factact_private.scoped_grant_approvers ga on ga.issuer=i.issuer and ga.subject=i.subject and ga.status='ACTIVE'
    where o.tenant_id=$1 and o.id=$2`,[a.tenantId,a.approvedByOperatorId]);
  const operator=await client.query(`select tenant_id,email,display_name,status,read_authority_mode,request_portal_only
    from factact.operators where id=$1`,[a.operatorId]);
  const roles=await client.query('select role from factact.operator_roles where tenant_id=$1 and operator_id=$2',[a.tenantId,a.operatorId]);
  const identity=await client.query(`select issuer,subject,tenant_id,operator_id,status,is_login_default
    from factact_private.operator_identities where (issuer=$1 and subject=$2) or (tenant_id=$3 and operator_id=$4)`,
    [a.issuer,a.subject,a.tenantId,a.operatorId]);
  const audit=await client.query(`select aggregate_id,actor_operator_id,metadata_json from factact.audit_events
    where tenant_id=$1 and event_type='HOSTED_ADDITIONAL_OPERATOR_BOOTSTRAPPED' and metadata_json->>'approvalId'=$2`,
    [a.tenantId,a.approvalId]);
  return {tenant,approver,operator,roles,identity,audit};
}
function approverValid(row:Record<string,unknown>|undefined,a:HostedAdditionalOperatorApproval){
  return row?.operator_id===a.approvedByOperatorId&&row.tenant_id===a.tenantId&&row.operator_status==='ACTIVE'&&
    row.identity_status==='ACTIVE'&&row.is_login_default===true&&row.approver_status==='ACTIVE';
}
function exact(s:Awaited<ReturnType<typeof state>>,a:HostedAdditionalOperatorApproval){
  const o=s.operator.rows[0],i=s.identity.rows[0],e=s.audit.rows[0],m=e?.metadata_json;
  const approver=s.approver.rows[0];
  return s.tenant.rowCount===1&&s.tenant.rows[0].status==='ACTIVE'&&s.approver.rowCount===1&&
    approverValid(approver,a)&&
    s.operator.rowCount===1&&o.tenant_id===a.tenantId&&o.email===a.operatorEmail&&o.display_name===a.operatorDisplayName&&
    o.status==='ACTIVE'&&o.read_authority_mode==='SCOPED'&&o.request_portal_only===a.requestPortalOnly&&
    s.roles.rowCount===0&&s.identity.rowCount===1&&i.issuer===a.issuer&&i.subject===a.subject&&
    i.tenant_id===a.tenantId&&i.operator_id===a.operatorId&&i.status==='ACTIVE'&&i.is_login_default===true&&
    s.audit.rowCount===1&&e.aggregate_id===a.operatorId&&e.actor_operator_id===a.approvedByOperatorId&&
    m?.approvalId===a.approvalId&&m?.source==='verified-google-oidc'&&m?.readAuthorityMode==='SCOPED'&&
    m?.requestPortalOnly===a.requestPortalOnly&&Array.isArray(m?.roles)&&m.roles.length===0;
}

export async function bootstrapHostedAdditionalOperator(pool:Pool,approvalInput:unknown,proofInput:unknown,
  options:{now?:number;nowAfterLock?:number;injectFailure?:boolean}={}):Promise<HostedAdditionalOperatorResult>{
  const a=approvalSchema.parse(approvalInput);
  validateProof(a,proofInput,options.now??Date.now());
  const client=await pool.connect();
  try{
    await client.query('begin');
    if((await client.query<{current_user:string}>('select current_user')).rows[0]?.current_user!=='factact_migrator')
      throw new Error('Additional Operator bootstrap requires the Migration Principal');
    await client.query("select pg_advisory_xact_lock(hashtextextended('factact:hosted-additional-operator-bootstrap',0))");
    validateProof(a,proofInput,options.nowAfterLock??Date.now());
    await policies(client,a.tenantId,true);
    const current=await state(client,a);
    if(current.operator.rowCount||current.roles.rowCount||current.identity.rowCount||current.audit.rowCount){
      if(!exact(current,a))throw new Error('Existing additional Operator registration is partial or different');
      await policies(client,a.tenantId,false);await client.query('commit');return 'EXISTS';
    }
    if(current.tenant.rowCount!==1||current.tenant.rows[0].status!=='ACTIVE'||current.approver.rowCount!==1||
      !approverValid(current.approver.rows[0],a))
      throw new Error('Existing ACTIVE Tenant and registered Product Owner approver are required');
    await client.query(`insert into factact.operators
      (id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only)
      values($1,$2,$3,$4,'ACTIVE','SCOPED',$5)`,[a.operatorId,a.tenantId,a.operatorEmail,a.operatorDisplayName,a.requestPortalOnly]);
    await client.query(`insert into factact_private.operator_identities
      (issuer,subject,tenant_id,operator_id,status,is_login_default) values($1,$2,$3,$4,'ACTIVE',true)`,
      [a.issuer,a.subject,a.tenantId,a.operatorId]);
    await client.query(`insert into factact.audit_events
      (id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
      values($1,$2,'OPERATOR',$3,'HOSTED_ADDITIONAL_OPERATOR_BOOTSTRAPPED',$4,$5::jsonb)`,
      [randomUUID(),a.tenantId,a.operatorId,a.approvedByOperatorId,JSON.stringify({approvalId:a.approvalId,
        source:'verified-google-oidc',readAuthorityMode:'SCOPED',requestPortalOnly:a.requestPortalOnly,roles:[]})]);
    if(options.injectFailure)await client.query('select 1/0');
    await policies(client,a.tenantId,false);await client.query('commit');return 'CREATED';
  }catch(error){await client.query('rollback');throw error;}finally{client.release();}
}
