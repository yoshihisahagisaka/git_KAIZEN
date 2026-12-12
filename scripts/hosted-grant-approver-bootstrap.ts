// One-shot Hosted registration of the already-approved single Grant approver.
// This is separate from Operator bootstrap and never issues a Scoped Grant.
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {Pool} from 'pg';
import {z} from 'zod';

const issuer='https://accounts.google.com';
const approvedEmail='yoshihisa.hagisaka@atlib.jp';
const approvalSchema=z.object({
  approvalId:z.string().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/u),
  tenantId:z.uuid(),operatorId:z.uuid(),issuer:z.literal(issuer),
  subject:z.string().min(1).max(1000),approvedEmail:z.literal(approvedEmail),
}).strict();
const proofSchema=z.object({
  issuer:z.literal(issuer),subject:z.string().min(1).max(1000),
  verifiedEmail:z.literal(approvedEmail),verifiedAt:z.iso.datetime(),
}).strict();
export type HostedGrantApproverApproval=z.infer<typeof approvalSchema>;

export function validateHostedGrantApproverInputs(approvalInput:unknown,proofInput:unknown,now=Date.now()){
  const approval=approvalSchema.parse(approvalInput),proof=proofSchema.parse(proofInput);
  const age=now-Date.parse(proof.verifiedAt);
  if(age<0||age>10*60*1000)throw Error('Fresh verified Google Grant approver proof required');
  if(proof.issuer!==approval.issuer||proof.subject!==approval.subject)
    throw Error('Verified Google identity does not match approved Grant approver');
  return {approval,proof};
}

const policies=[
  ['tenants','id'],['operators','tenant_id'],['audit_events','tenant_id'],
] as const;
const policyName='hosted_grant_approver_bootstrap';

export async function provisionHostedGrantApprover(pool:Pool,approvalInput:unknown,proofInput:unknown,
  options:{now?:number;injectFailure?:boolean}={}):Promise<'CREATED'|'EXISTS'>{
  const {approval}=validateHostedGrantApproverInputs(approvalInput,proofInput,options.now);
  const client=await pool.connect();
  try{
    await client.query('begin');
    await client.query("select pg_advisory_xact_lock(hashtextextended('factact:hosted-grant-approver-bootstrap',0))");
    await client.query(`select set_config('factact.tenant_id',$1,true)`,[approval.tenantId]);
    for(const [table,column] of policies)await client.query(`create policy ${policyName}
      on factact.${table} to factact_migrator using(${column}=factact.current_tenant_id())
      with check(${column}=factact.current_tenant_id())`);

    const binding=await client.query(`select 1 from factact_private.operator_identities m
      join factact.operators o on o.tenant_id=m.tenant_id and o.id=m.operator_id and o.status='ACTIVE'
      join factact.tenants t on t.id=m.tenant_id and t.status='ACTIVE'
      where m.issuer=$1 and m.subject=$2 and m.tenant_id=$3 and m.operator_id=$4
        and m.status='ACTIVE' and m.is_login_default for share of m,o,t`,
      [approval.issuer,approval.subject,approval.tenantId,approval.operatorId]);
    if(binding.rowCount!==1)throw Error('Approved identity must be the existing ACTIVE login-default Operator binding');

    const existing=await client.query<{issuer:string;subject:string;status:string}>(
      `select issuer,subject,status from factact_private.scoped_grant_approvers for update`);
    const audit=await client.query(`select 1 from factact.audit_events where tenant_id=$1
      and aggregate_type='OPERATOR' and aggregate_id=$2
      and event_type='SCOPED_GRANT_APPROVER_BOOTSTRAPPED'
      and metadata_json->>'approvalId'=$3`,[approval.tenantId,approval.operatorId,approval.approvalId]);
    if(existing.rowCount){
      if(existing.rowCount!==1||existing.rows[0]?.issuer!==approval.issuer||
        existing.rows[0]?.subject!==approval.subject||existing.rows[0]?.status!=='ACTIVE'||audit.rowCount!==1)
        throw Error('Existing Hosted Grant approver requires explicit administrative review');
      for(const [table] of [...policies].reverse())
        await client.query(`drop policy ${policyName} on factact.${table}`);
      await client.query('commit');return 'EXISTS';
    }
    if(audit.rowCount)throw Error('Partial Hosted Grant approver state requires explicit administrative review');
    await client.query(`insert into factact_private.scoped_grant_approvers
      (issuer,subject,approved_email) values($1,$2,$3)`,
      [approval.issuer,approval.subject,approval.approvedEmail]);
    await client.query(`insert into factact.audit_events
      (id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
      values($1,$2,'OPERATOR',$3,'SCOPED_GRANT_APPROVER_BOOTSTRAPPED',$3,$4::jsonb)`,
      [randomUUID(),approval.tenantId,approval.operatorId,
       JSON.stringify({approvalId:approval.approvalId,source:'verified-hosted-google-oidc'})]);
    if(options.injectFailure)await client.query('select 1/0');
    for(const [table] of [...policies].reverse())
      await client.query(`drop policy ${policyName} on factact.${table}`);
    await client.query('commit');return 'CREATED';
  }catch(error){await client.query('rollback');throw error;}
  finally{client.release();}
}

async function main(){
  if(process.env.HOSTED_GRANT_APPROVER_BOOTSTRAP_APPROVED!=='true')
    throw Error('Explicit Hosted Grant approver bootstrap approval required');
  const databaseUrl=process.env.MIGRATION_DATABASE_URL,password=process.env.MIGRATION_DATABASE_PASSWORD;
  const approvalFile=process.env.HOSTED_GRANT_APPROVER_APPROVAL_FILE;
  const proofFile=process.env.HOSTED_GRANT_APPROVER_PROOF_FILE;
  if(!databaseUrl||!password||!approvalFile||!proofFile)throw Error('Hosted Grant approver bootstrap inputs required');
  const url=new URL(databaseUrl);
  if(url.protocol!=='postgresql:'||decodeURIComponent(url.username)!=='factact_migrator'||
    decodeURIComponent(url.pathname.slice(1))!=='factact_staging'||url.password)
    throw Error('Hosted Grant approver target mismatch');
  const pool=new Pool({host:url.hostname,port:Number(url.port),user:decodeURIComponent(url.username),
    database:'factact_staging',password,ssl:false,max:1,application_name:'factact_hosted_grant_approver_bootstrap'});
  try{
    const result=await provisionHostedGrantApprover(pool,
      JSON.parse(await readFile(approvalFile,'utf8')),JSON.parse(await readFile(proofFile,'utf8')));
    console.log(`Hosted single Grant approver bootstrap: ${result}; no identity or credential logged.`);
  }finally{await pool.end();}
}

if(import.meta.url===new URL(`file:///${process.argv[1]?.replace(/\\/gu,'/')}`).href)
  main().catch(()=>{console.error('Hosted Grant approver bootstrap denied.');process.exitCode=1;});
