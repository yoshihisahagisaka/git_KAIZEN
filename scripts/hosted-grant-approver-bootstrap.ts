// One-shot Hosted registration of the already-approved single Grant approver.
// This is separate from Operator bootstrap and never issues a Scoped Grant.
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {connect} from 'node:net';
import {pathToFileURL} from 'node:url';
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
const bundleSchema=z.object({
  databasePassword:z.string().min(1),approvalId:z.string().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/u),
  tenantName:z.literal('atLIB'),proof:proofSchema,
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

async function waitForHostedProxy(port:number,proxy:ReturnType<typeof spawn>){
  let proxyError:Error|undefined;
  const onError=(error:Error)=>{proxyError=error;};
  proxy.once('error',onError);
  try{
    for(let attempt=0;attempt<60;attempt++){
      if(proxyError)throw Error('Hosted Grant approver Cloud SQL Proxy failed to start');
      if(proxy.exitCode!==null)throw Error('Hosted Grant approver Cloud SQL Proxy exited');
      if(await new Promise<boolean>(resolve=>{
        const socket=connect({host:'127.0.0.1',port},()=>{socket.destroy();resolve(true);});
        socket.once('error',()=>resolve(false));
      }))return;
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    throw Error('Hosted Grant approver Cloud SQL Proxy unavailable');
  }finally{proxy.removeListener('error',onError);}
}

export async function verifyHostedGrantApproverTarget(pool:Pool,env:NodeJS.ProcessEnv){
  const expected={project:'pj-factact',projectNumber:'778611433109',
    instance:'factact-staging-pg17',connection:'pj-factact:asia-northeast1:factact-staging-pg17',
    database:'factact_staging'};
  if(env.HOSTED_GCP_PROJECT_ID!==expected.project||env.HOSTED_GCP_PROJECT_NUMBER!==expected.projectNumber||
    env.HOSTED_CLOUD_SQL_INSTANCE!==expected.instance||
    env.HOSTED_INSTANCE_CONNECTION_NAME!==expected.connection||
    env.HOSTED_DATABASE_NAME!==expected.database)
    throw Error('Hosted Grant approver target approval record mismatch');
  const contract=await pool.query(`select current_database() database,current_user principal,
      current_setting('server_version_num')::integer server_version_num,
      (select count(*)::integer from supabase_migrations.schema_migrations) migrations,
      (select max(version::text) from supabase_migrations.schema_migrations) latest_migration,
      (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='factact' and c.relkind='r' and c.relrowsecurity and c.relforcerowsecurity) force_rls,
      (select rolsuper from pg_roles where rolname=current_user) rolsuper,
      (select rolcreaterole from pg_roles where rolname=current_user) rolcreaterole,
      (select rolbypassrls from pg_roles where rolname=current_user) rolbypassrls`);
  const row=contract.rows[0];
  if(row?.database!==expected.database||row?.principal!=='factact_migrator'||
    row?.server_version_num<170000||row?.server_version_num>=180000||row?.migrations!==75||
    row?.latest_migration!=='20261212000100'||
    row?.force_rls!==57||row?.rolsuper!==false||row?.rolcreaterole!==true||row?.rolbypassrls!==false)
    throw Error('Hosted Grant approver database contract mismatch');
}

async function resolveHostedApproval(pool:Pool,bundle:z.infer<typeof bundleSchema>){
  const identity=await pool.query<{tenant_id:string;operator_id:string}>(`select tenant_id,operator_id
    from factact_private.operator_identities where issuer=$1 and subject=$2
      and status='ACTIVE' and is_login_default order by tenant_id,operator_id`,
    [bundle.proof.issuer,bundle.proof.subject]);
  if(identity.rowCount!==1)throw Error('Verified Google identity must have one ACTIVE login-default binding');
  return approvalSchema.parse({approvalId:bundle.approvalId,tenantId:identity.rows[0]?.tenant_id,
    operatorId:identity.rows[0]?.operator_id,issuer:bundle.proof.issuer,subject:bundle.proof.subject,
    approvedEmail:bundle.proof.verifiedEmail});
}

export async function provisionHostedGrantApprover(pool:Pool,approvalInput:unknown,proofInput:unknown,
  options:{now?:number;injectFailure?:boolean}={}):Promise<'CREATED'|'EXISTS'>{
  const approval=approvalSchema.parse(approvalInput);
  proofSchema.parse(proofInput);
  const client=await pool.connect();
  try{
    await client.query('begin');
    await client.query("select pg_advisory_xact_lock(hashtextextended('factact:hosted-grant-approver-bootstrap',0))");
    validateHostedGrantApproverInputs(approvalInput,proofInput,options.now??Date.now());
    const principal=await client.query<{current_user:string}>('select current_user');
    if(principal.rows[0]?.current_user!=='factact_migrator')
      throw Error('Hosted Grant approver registration requires the dedicated Migration Principal');
    await client.query(`select set_config('factact.tenant_id',$1,true)`,[approval.tenantId]);
    const residual=await client.query(`select count(*)::integer count from pg_policies
      where schemaname='factact' and policyname=$1`,[policyName]);
    if(residual.rows[0]?.count!==0)
      throw Error('Hosted Grant approver bootstrap policy already exists; administrative review required');
    for(const [table,column] of policies)await client.query(`create policy ${policyName}
      on factact.${table} to factact_migrator using(${column}=factact.current_tenant_id())
      with check(${column}=factact.current_tenant_id())`);

    const binding=await client.query(`select 1 from factact_private.operator_identities m
      join factact.operators o on o.tenant_id=m.tenant_id and o.id=m.operator_id and o.status='ACTIVE'
      join factact.tenants t on t.id=m.tenant_id and t.status='ACTIVE'
      where m.issuer=$1 and m.subject=$2 and m.tenant_id=$3 and m.operator_id=$4
        and m.status='ACTIVE' and m.is_login_default and lower(o.email)=lower($5) and t.name=$6
      for share of m,o,t`,
      [approval.issuer,approval.subject,approval.tenantId,approval.operatorId,
       approval.approvedEmail,'atLIB']);
    if(binding.rowCount!==1)throw Error('Approved identity must be the existing ACTIVE login-default Operator binding');

    const existing=await client.query<{issuer:string;subject:string;status:string}>(
      `select issuer,subject,status from factact_private.scoped_grant_approvers for update`);
    const audit=await client.query(`select actor_operator_id,metadata_json from factact.audit_events where tenant_id=$1
      and aggregate_type='OPERATOR' and aggregate_id=$2
      and event_type='SCOPED_GRANT_APPROVER_BOOTSTRAPPED'
      and metadata_json->>'approvalId'=$3`,[approval.tenantId,approval.operatorId,approval.approvalId]);
    if(existing.rowCount){
      const metadata=audit.rows[0]?.metadata_json;
      if(existing.rowCount!==1||existing.rows[0]?.issuer!==approval.issuer||
        existing.rows[0]?.subject!==approval.subject||existing.rows[0]?.status!=='ACTIVE'||audit.rowCount!==1||
        audit.rows[0]?.actor_operator_id!==approval.operatorId||metadata?.approvalId!==approval.approvalId||
        metadata?.source!=='verified-hosted-google-oidc')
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
  const databaseUrl=process.env.MIGRATION_DATABASE_URL;
  const approvalFile=process.env.HOSTED_GRANT_APPROVER_APPROVAL_FILE;
  const proofFile=process.env.HOSTED_GRANT_APPROVER_PROOF_FILE;
  const bundleFile=process.env.HOSTED_GRANT_APPROVER_BUNDLE_FILE;
  if(!databaseUrl||(!bundleFile&&(!process.env.MIGRATION_DATABASE_PASSWORD||!approvalFile||!proofFile)))
    throw Error('Hosted Grant approver bootstrap inputs required');
  if(bundleFile&&(process.env.MIGRATION_DATABASE_PASSWORD||approvalFile||proofFile))
    throw Error('Hosted Grant approver bootstrap input modes cannot be combined');
  const bundle=bundleFile?bundleSchema.parse(JSON.parse(await readFile(bundleFile,'utf8'))):undefined;
  const password=bundle?.databasePassword??process.env.MIGRATION_DATABASE_PASSWORD;
  if(!password)throw Error('Hosted Grant approver database credential missing');
  const url=new URL(databaseUrl);
  if(url.protocol!=='postgresql:'||decodeURIComponent(url.username)!=='factact_migrator'||
    decodeURIComponent(url.pathname.slice(1))!=='factact_staging'||url.password||url.search||url.hash)
    throw Error('Hosted Grant approver target mismatch');
  const instanceConnectionName=process.env.HOSTED_INSTANCE_CONNECTION_NAME;
  if(!instanceConnectionName)throw Error('Hosted Cloud SQL instance connection name is missing');
  const proxy=spawn('/cloud-sql-proxy',['--address','127.0.0.1','--port',url.port,
    '--private-ip',instanceConnectionName],{stdio:['ignore','inherit','inherit']});
  const pool=new Pool({host:url.hostname,port:Number(url.port),user:decodeURIComponent(url.username),
    database:'factact_staging',password,ssl:false,max:1,application_name:'factact_hosted_grant_approver_bootstrap'});
  try{
    await waitForHostedProxy(Number(url.port),proxy);
    await verifyHostedGrantApproverTarget(pool,process.env);
    const approval=bundle?await resolveHostedApproval(pool,bundle):JSON.parse(await readFile(approvalFile!,'utf8'));
    const proof=bundle?.proof??JSON.parse(await readFile(proofFile!,'utf8'));
    const result=await provisionHostedGrantApprover(pool,approval,proof);
    console.log(`Hosted single Grant approver bootstrap: ${result}; no identity or credential logged.`);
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
  main().catch(()=>{console.error('Hosted Grant approver bootstrap denied.');process.exitCode=1;});
