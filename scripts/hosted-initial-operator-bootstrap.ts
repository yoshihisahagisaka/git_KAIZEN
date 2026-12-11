import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { pathToFileURL } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { z } from 'zod';

const googleIssuer='https://accounts.google.com';
const roleSchema=z.enum(['ADMIN','OPERATOR','REVIEWER']);
const approvalSchema=z.object({
  approvalId:z.string().trim().min(1).max(200),
  tenantId:z.uuid(),
  tenantName:z.string().trim().min(1).max(500),
  operatorId:z.uuid(),
  operatorEmail:z.email(),
  operatorDisplayName:z.string().trim().min(1).max(500),
  roles:z.array(roleSchema).min(1),
  readAuthorityMode:z.literal('SCOPED'),
  issuer:z.literal(googleIssuer),
  subject:z.string().min(1).max(1000),
}).strict().superRefine((value,context)=>{
  if(new Set(value.roles).size!==value.roles.length)
    context.addIssue({code:'custom',path:['roles'],message:'Roles must be unique'});
});
const proofSchema=z.object({
  issuer:z.literal(googleIssuer),
  subject:z.string().min(1).max(1000),
  verifiedEmail:z.email(),
  verifiedAt:z.iso.datetime(),
}).strict();

export type HostedInitialOperatorApproval=z.infer<typeof approvalSchema>;
export type HostedIdentityProof=z.infer<typeof proofSchema>;
export type HostedInitialOperatorResult='CREATED'|'EXISTS';

const policyName='hosted_initial_operator_bootstrap';
const policyTables=['tenants','operators','operator_roles','audit_events'] as const;

async function waitForHostedProxy(port:number,proxy:ReturnType<typeof spawn>){
  let proxyError:Error|undefined;
  const onError=(error:Error)=>{proxyError=error;};
  proxy.once('error',onError);
  try{
    for(let attempt=0;attempt<60;attempt++){
      if(proxyError)throw new Error('Hosted bootstrap Cloud SQL Proxy failed to start');
      if(proxy.exitCode!==null)throw new Error('Hosted bootstrap Cloud SQL Proxy exited');
      if(await new Promise<boolean>(resolve=>{
        const socket=connect({host:'127.0.0.1',port},()=>{socket.destroy();resolve(true);});
        socket.once('error',()=>resolve(false));
      }))return;
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    throw new Error('Hosted bootstrap Cloud SQL Proxy unavailable');
  }finally{
    proxy.removeListener('error',onError);
  }
}

export function validateHostedInitialOperatorInputs(
  approvalInput:unknown,proofInput:unknown,now=Date.now(),
):{approval:HostedInitialOperatorApproval;proof:HostedIdentityProof}{
  const approval=approvalSchema.parse(approvalInput),proof=proofSchema.parse(proofInput);
  const age=now-Date.parse(proof.verifiedAt);
  if(age<0||age>10*60*1000)throw new Error('Fresh verified Google identity proof required');
  if(proof.issuer!==approval.issuer||proof.subject!==approval.subject)
    throw new Error('Verified Google identity does not match the approved issuer/subject');
  if(proof.verifiedEmail.toLowerCase()!==approval.operatorEmail.toLowerCase())
    throw new Error('Verified Google email does not match the approved Operator email');
  return {approval:{...approval,roles:[...approval.roles].sort() as HostedInitialOperatorApproval['roles']},proof};
}

async function createPolicies(client:PoolClient,tenantId:string){
  const existing=await client.query<{tablename:string}>(`select tablename from pg_policies
    where schemaname='factact' and policyname=$1`,[policyName]);
  if(existing.rowCount)throw new Error('Hosted bootstrap policy already exists; administrative review required');
  await client.query(`select set_config('factact.tenant_id',$1,true)`,[tenantId]);
  for(const table of policyTables){
    const column=table==='tenants'?'id':'tenant_id';
    await client.query(`create policy ${policyName} on factact.${table} to factact_migrator
      using (${column}=factact.current_tenant_id())
      with check (${column}=factact.current_tenant_id())`);
  }
}
async function dropPolicies(client:PoolClient){
  for(const table of policyTables)
    await client.query(`drop policy ${policyName} on factact.${table}`);
}

async function registrationState(client:PoolClient,approval:HostedInitialOperatorApproval){
  const tenant=await client.query(`select name,status from factact.tenants where id=$1`,[approval.tenantId]);
  const operator=await client.query(`select tenant_id,email,display_name,status,read_authority_mode,request_portal_only
    from factact.operators where id=$1`,[approval.operatorId]);
  const roles=await client.query<{role:string}>(`select role from factact.operator_roles
    where tenant_id=$1 and operator_id=$2 order by role`,[approval.tenantId,approval.operatorId]);
  const identity=await client.query(`select issuer,subject,tenant_id,operator_id,status,is_login_default
    from factact_private.operator_identities
    where (issuer=$1 and subject=$2) or (tenant_id=$3 and operator_id=$4)`,
    [approval.issuer,approval.subject,approval.tenantId,approval.operatorId]);
  const audit=await client.query(`select id,tenant_id,aggregate_type,aggregate_id,event_type,
      actor_operator_id,metadata_json
    from factact.audit_events where tenant_id=$1 and
      (event_type='HOSTED_INITIAL_OPERATOR_BOOTSTRAPPED' or metadata_json->>'approvalId'=$2)`,
    [approval.tenantId,approval.approvalId]);
  return {tenant,operator,roles,identity,audit};
}

function exactExisting(state:Awaited<ReturnType<typeof registrationState>>,a:HostedInitialOperatorApproval){
  const t=state.tenant.rows[0],o=state.operator.rows[0],i=state.identity.rows[0],audit=state.audit.rows[0];
  const metadata=audit?.metadata_json;
  return state.tenant.rowCount===1&&t.name===a.tenantName&&t.status==='ACTIVE'&&
    state.operator.rowCount===1&&o.tenant_id===a.tenantId&&o.email===a.operatorEmail&&
    o.display_name===a.operatorDisplayName&&o.status==='ACTIVE'&&o.read_authority_mode==='SCOPED'&&
    o.request_portal_only===false&&
    JSON.stringify(state.roles.rows.map(row=>row.role))===JSON.stringify(a.roles)&&
    state.identity.rowCount===1&&i.issuer===a.issuer&&i.subject===a.subject&&
    i.tenant_id===a.tenantId&&i.operator_id===a.operatorId&&i.status==='ACTIVE'&&
    i.is_login_default===true&&state.audit.rowCount===1&&audit.tenant_id===a.tenantId&&
    audit.aggregate_type==='OPERATOR'&&audit.aggregate_id===a.operatorId&&
    audit.event_type==='HOSTED_INITIAL_OPERATOR_BOOTSTRAPPED'&&audit.actor_operator_id===a.operatorId&&
    metadata?.approvalId===a.approvalId&&metadata?.source==='verified-google-oidc'&&
    metadata?.readAuthorityMode==='SCOPED'&&
    JSON.stringify(metadata?.roles)===JSON.stringify(a.roles);
}

export async function verifyHostedBootstrapTarget(pool:Pool,env:NodeJS.ProcessEnv){
  const expected={project:'pj-factact',projectNumber:'778611433109',
    instance:'factact-staging-pg17',connection:'pj-factact:asia-northeast1:factact-staging-pg17',
    database:'factact_staging'};
  if(env.HOSTED_GCP_PROJECT_ID!==expected.project||env.HOSTED_GCP_PROJECT_NUMBER!==expected.projectNumber||
    env.HOSTED_CLOUD_SQL_INSTANCE!==expected.instance||
    env.HOSTED_INSTANCE_CONNECTION_NAME!==expected.connection||
    env.HOSTED_DATABASE_NAME!==expected.database)
    throw new Error('Hosted target approval record does not match the fixed GCP target');
  const contract=await pool.query(`select current_database() database,current_user principal,
      current_setting('server_version_num')::integer server_version_num,
      (select count(*)::integer from supabase_migrations.schema_migrations) migrations,
      (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='factact' and c.relkind='r' and c.relrowsecurity and c.relforcerowsecurity) force_rls,
      (select rolsuper from pg_roles where rolname=current_user) rolsuper,
      (select rolcreaterole from pg_roles where rolname=current_user) rolcreaterole,
      (select rolbypassrls from pg_roles where rolname=current_user) rolbypassrls`);
  const row=contract.rows[0];
  if(row?.database!==expected.database||row?.principal!=='factact_migrator'||
    row?.server_version_num<170000||row?.server_version_num>=180000||row?.migrations!==73||
    row?.force_rls!==57||row?.rolsuper!==false||row?.rolcreaterole!==true||row?.rolbypassrls!==false)
    throw new Error('Hosted database contract mismatch');
}

export async function bootstrapHostedInitialOperator(
  pool:Pool,approvalInput:unknown,proofInput:unknown,
  options:{now?:number;injectFailure?:boolean}={},
):Promise<HostedInitialOperatorResult>{
  const {approval}=validateHostedInitialOperatorInputs(approvalInput,proofInput,options.now);
  const client=await pool.connect();
  try{
    await client.query('begin');
    const principal=await client.query<{current_user:string}>('select current_user');
    if(principal.rows[0]?.current_user!=='factact_migrator')
      throw new Error('Hosted initial registration requires the dedicated Migration Principal');
    await client.query(`select pg_advisory_xact_lock(hashtextextended('factact:hosted-initial-operator-bootstrap',0))`);
    await createPolicies(client,approval.tenantId);
    const current=await registrationState(client,approval);
    const any=current.tenant.rowCount||current.operator.rowCount||current.roles.rowCount||
      current.identity.rowCount||current.audit.rowCount;
    if(any){
      if(!exactExisting(current,approval))
        throw new Error('Existing Hosted registration is partial or different; no automatic overwrite');
      await dropPolicies(client);
      await client.query('commit');
      return 'EXISTS';
    }
    const identityConflict=await client.query(`select 1 from factact_private.operator_identities
      where (issuer=$1 and subject=$2) or (issuer=$1 and tenant_id=$3 and operator_id=$4) limit 1`,
      [approval.issuer,approval.subject,approval.tenantId,approval.operatorId]);
    if(identityConflict.rowCount)throw new Error('Google identity or Operator already has a different binding');
    await client.query(`insert into factact.tenants(id,name,status) values($1,$2,'ACTIVE')`,
      [approval.tenantId,approval.tenantName]);
    await client.query(`insert into factact.operators
      (id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only)
      values($1,$2,$3,$4,'ACTIVE','SCOPED',false)`,
      [approval.operatorId,approval.tenantId,approval.operatorEmail,approval.operatorDisplayName]);
    for(const role of approval.roles)await client.query(`insert into factact.operator_roles
      (tenant_id,operator_id,role) values($1,$2,$3)`,[approval.tenantId,approval.operatorId,role]);
    await client.query(`insert into factact_private.operator_identities
      (issuer,subject,tenant_id,operator_id,status,is_login_default)
      values($1,$2,$3,$4,'ACTIVE',true)`,
      [approval.issuer,approval.subject,approval.tenantId,approval.operatorId]);
    await client.query(`insert into factact.audit_events
      (id,tenant_id,aggregate_type,aggregate_id,event_type,actor_operator_id,metadata_json)
      values($1,$2,'OPERATOR',$3,'HOSTED_INITIAL_OPERATOR_BOOTSTRAPPED',$3,$4::jsonb)`,
      [randomUUID(),approval.tenantId,approval.operatorId,JSON.stringify({
        approvalId:approval.approvalId,source:'verified-google-oidc',roles:approval.roles,
        readAuthorityMode:'SCOPED',
      })]);
    if(options.injectFailure)await client.query('select 1/0');
    await dropPolicies(client);
    await client.query('commit');
    return 'CREATED';
  }catch(error){await client.query('rollback');throw error;}
  finally{client.release();}
}

async function main(){
  if(process.env.HOSTED_INITIAL_OPERATOR_BOOTSTRAP_APPROVED!=='true')
    throw new Error('Explicit Hosted initial Operator bootstrap approval is required');
  const databaseUrl=process.env.MIGRATION_DATABASE_URL;
  const databasePassword=process.env.MIGRATION_DATABASE_PASSWORD;
  const approvalFile=process.env.HOSTED_INITIAL_OPERATOR_APPROVAL_FILE;
  const proofFile=process.env.HOSTED_IDENTITY_PROOF_FILE;
  if(!databaseUrl||!databasePassword||!approvalFile||!proofFile)
    throw new Error('Required bootstrap inputs are missing');
  const parsedDatabaseUrl=new URL(databaseUrl);
  if(parsedDatabaseUrl.protocol!=='postgresql:'||parsedDatabaseUrl.password||
    parsedDatabaseUrl.search||parsedDatabaseUrl.hash)
    throw new Error('Hosted bootstrap database URL must not contain credentials or options');
  const instanceConnectionName=process.env.HOSTED_INSTANCE_CONNECTION_NAME;
  if(!instanceConnectionName)throw new Error('Hosted Cloud SQL instance connection name is missing');
  const proxy=spawn('/cloud-sql-proxy',['--address','127.0.0.1','--port',parsedDatabaseUrl.port,
    '--private-ip',instanceConnectionName],{stdio:['ignore','inherit','inherit']});
  const pool=new Pool({host:parsedDatabaseUrl.hostname,port:Number(parsedDatabaseUrl.port),
    user:decodeURIComponent(parsedDatabaseUrl.username),
    database:decodeURIComponent(parsedDatabaseUrl.pathname.slice(1)),password:databasePassword,
    ssl:false,max:1,application_name:'factact_hosted_initial_operator_bootstrap'});
  try{
    await waitForHostedProxy(Number(parsedDatabaseUrl.port),proxy);
    await verifyHostedBootstrapTarget(pool,process.env);
    const result=await bootstrapHostedInitialOperator(pool,
      JSON.parse(await readFile(approvalFile,'utf8')),JSON.parse(await readFile(proofFile,'utf8')));
    console.log(`Hosted initial Operator bootstrap: ${result}`);
  }finally{
    await pool.end();
    if(proxy.exitCode===null){
      proxy.kill('SIGTERM');
      await Promise.race([new Promise(resolve=>proxy.once('exit',resolve)),
        new Promise(resolve=>setTimeout(resolve,5000))]);
      if(proxy.exitCode===null)proxy.kill('SIGKILL');
    }
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(()=>{console.error('Hosted initial Operator bootstrap failed closed.');process.exitCode=1;});
