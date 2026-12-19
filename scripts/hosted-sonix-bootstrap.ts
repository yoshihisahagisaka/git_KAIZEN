import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {connect} from 'node:net';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import migrationManifest from './cloud-sql-migration-manifest.json';
import {bootstrapHostedAdditionalOperator} from './hosted-additional-operator-bootstrap.js';
import {correctD4B3Contract} from './d4b3r5-contract-correction.js';
import {r5Approval} from './d4b3r5-contract-config.js';
import {readD4B3R5BrowserGate,r5BrowserApproval} from './d4b3r5-browser-readback.js';
import {r5IsolationResumeApproval,validateR02Window,validateR02PublicKey} from './d4b3r5-grant-plan.js';
import {bootstrapHostedSonixPrerequisitesPhaseA,bootstrapHostedSonixPrerequisitesPhaseB,bootstrapHostedSonixPrerequisitesPhaseBR5,readbackHostedSonixPrerequisitesPhaseBR5,r5PhaseBApproval} from './hosted-sonix-synthetic-prerequisites.js';

const fixedTarget={project:'pj-factact',projectNumber:'778611433109',instance:'factact-staging-pg17',
  connection:'pj-factact:asia-northeast1:factact-staging-pg17',database:'factact_staging'} as const;
const migrationVersions=migrationManifest.migrations.map(({file})=>file.split('_',1)[0]!);

export function validateHostedSonixBootstrapEnvironment(env:NodeJS.ProcessEnv,rawUrl:string){
  if(env.HOSTED_GCP_PROJECT_ID!==fixedTarget.project||env.HOSTED_GCP_PROJECT_NUMBER!==fixedTarget.projectNumber||
    env.HOSTED_CLOUD_SQL_INSTANCE!==fixedTarget.instance||env.HOSTED_INSTANCE_CONNECTION_NAME!==fixedTarget.connection||
    env.HOSTED_DATABASE_NAME!==fixedTarget.database)throw new Error('Hosted SONIX bootstrap target approval mismatch');
  const url=new URL(rawUrl);
  if(url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||url.username!=='factact_migrator'||
    url.pathname!=='/factact_staging'||!/^\d+$/.test(url.port)||url.password||url.search||url.hash)
    throw new Error('D4-B database URL must be a credential-free fixed loopback Migration connection');
  return url;
}

export function verifyHostedSonixPrerequisiteManifest(raw:string,expectedSha256:string|undefined){
  if(!expectedSha256||!/^[a-f0-9]{64}$/.test(expectedSha256)||createHash('sha256').update(raw).digest('hex')!==expectedSha256)
    throw new Error('D4-B prerequisite manifest SHA-256 mismatch');
  return JSON.parse(raw) as unknown;
}

async function waitForProxy(port:number,proxy:ReturnType<typeof spawn>){
  for(let attempt=0;attempt<60;attempt++){
    if(proxy.exitCode!==null)throw new Error('Hosted SONIX bootstrap Cloud SQL Proxy exited');
    if(await new Promise<boolean>(resolve=>{const socket=connect({host:'127.0.0.1',port},()=>{socket.destroy();resolve(true);});socket.once('error',()=>resolve(false));}))return;
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  throw new Error('Hosted SONIX bootstrap Cloud SQL Proxy unavailable');
}

export async function verifyHostedSonixBootstrapTarget(pool:Pool,env:NodeJS.ProcessEnv){
  if(env.HOSTED_GCP_PROJECT_ID!==fixedTarget.project||env.HOSTED_GCP_PROJECT_NUMBER!==fixedTarget.projectNumber||
    env.HOSTED_CLOUD_SQL_INSTANCE!==fixedTarget.instance||env.HOSTED_INSTANCE_CONNECTION_NAME!==fixedTarget.connection||
    env.HOSTED_DATABASE_NAME!==fixedTarget.database)throw new Error('Hosted SONIX bootstrap target approval mismatch');
  const {rows:[row]}=await pool.query(`select current_database() database,current_user principal,
    current_setting('server_version_num')::integer server_version_num,
    (select count(*)::integer from supabase_migrations.schema_migrations) migrations,
    (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='factact' and c.relkind='r' and c.relrowsecurity and c.relforcerowsecurity) force_rls,
    (select rolsuper from pg_roles where rolname=current_user) rolsuper,
    (select rolinherit from pg_roles where rolname=current_user) rolinherit,
    (select rolcreaterole from pg_roles where rolname=current_user) rolcreaterole,
    (select rolbypassrls from pg_roles where rolname=current_user) rolbypassrls,
    (select array_agg(version::text order by version) from supabase_migrations.schema_migrations) migration_versions`);
  if(row?.database!==fixedTarget.database||row?.principal!=='factact_migrator'||row?.server_version_num<170000||
    row?.server_version_num>=180000||row?.migrations!==75||row?.force_rls!==57||row?.rolsuper!==false||
    row?.rolinherit!==false||row?.rolcreaterole!==true||row?.rolbypassrls!==false||
    JSON.stringify(row?.migration_versions)!==JSON.stringify(migrationVersions))
    throw new Error('Hosted SONIX bootstrap database contract mismatch');
}

async function main(){
  if(process.env.D4B_BOOTSTRAP_APPROVED!=='true')throw new Error('Explicit D4-B bootstrap approval is required');
  const mode=process.env.D4B_BOOTSTRAP_MODE;
  const phaseBR5=mode==='prerequisites-phase-b-r5'||mode==='prerequisites-phase-b-readback-r5';
  if(phaseBR5&&process.env.D4B_R5_PHASE_B_APPROVAL_ID!==r5PhaseBApproval)throw Error('Explicit R5 Phase B approval required');
  const browserGate=mode==='browser-work-readback-r5'?'work':mode==='browser-prep-revoked-readback-r5'?'prep-revoked':mode==='browser-final-readback-r5'?'final':null;
  const resumeGate=mode==='browser-isolation-resume-prepare-r5'?'resume-prepare':mode==='browser-isolation-resume-final-r5'?'resume-final':null;
  if(mode!=='additional-operator'&&mode!=='prerequisites-phase-a'&&mode!=='prerequisites-phase-b'&&mode!=='contract-preflight-r5'&&mode!=='contract-correction-r5'&&mode!=='contract-readback-r5'&&mode!=='browser-work-readback-r5'&&mode!=='browser-prep-revoked-readback-r5'&&mode!=='browser-final-readback-r5'&&!resumeGate&&!phaseBR5)
    throw new Error('D4-B bootstrap mode is invalid');
  if(mode?.startsWith('contract-')&&process.env.D4B_R5_CONTRACT_APPROVAL_ID!==r5Approval)throw Error('Explicit R5 contract approval required');
  if(browserGate&&process.env.D4B_R5_BROWSER_APPROVAL_ID!==r5BrowserApproval)throw Error('Explicit R5 browser readback approval required');
  const from=process.env.D4B_R5_GRANT_FROM,until=process.env.D4B_R5_GRANT_UNTIL;
  if(browserGate&&(!from||!until))throw Error('Fixed R5 Grant window required');
  const resumeFrom=process.env.D4B_R5_RESUME_FROM,resumeUntil=process.env.D4B_R5_RESUME_UNTIL,publicKey=process.env.D4B_R5_RESUME_PUBLIC_KEY_B64;
  if(resumeGate){
    if(process.env.D4B_R5_ISOLATION_RESUME_APPROVAL_ID!==r5IsolationResumeApproval||!resumeFrom||!resumeUntil)throw Error('Explicit R02 browser resume approval and window required');
    validateR02Window(resumeFrom,resumeUntil);
    if(resumeGate==='resume-prepare'){if(!publicKey)throw Error('R02 public key required');validateR02PublicKey(publicKey);}
    else if(publicKey!==undefined)throw Error('Unexpected R02 public key');
  }
  const rawUrl=process.env.MIGRATION_DATABASE_URL,password=process.env.MIGRATION_DATABASE_PASSWORD;
  const connection=process.env.HOSTED_INSTANCE_CONNECTION_NAME;
  if(!rawUrl||!password||!connection)throw new Error('D4-B bootstrap connection inputs are missing');
  const url=validateHostedSonixBootstrapEnvironment(process.env,rawUrl);
  const proxy=spawn('/cloud-sql-proxy',['--address','127.0.0.1','--port',url.port,'--private-ip',connection],{stdio:['ignore','inherit','inherit']});
  const pool=new Pool({host:url.hostname,port:Number(url.port),user:decodeURIComponent(url.username),
    database:decodeURIComponent(url.pathname.slice(1)),password,ssl:false,max:1,application_name:'factact_d4b_bootstrap'});
  try{
    await waitForProxy(Number(url.port),proxy);await verifyHostedSonixBootstrapTarget(pool,process.env);
    if(resumeGate){
      console.log('D4-B3-R5 '+await readD4B3R5BrowserGate(pool,resumeGate,resumeFrom!,resumeUntil!,publicKey));
    }else if(browserGate){
      console.log('D4-B3-R5 '+await readD4B3R5BrowserGate(pool,browserGate,from!,until!));
    }else if(mode==='contract-preflight-r5'||mode==='contract-correction-r5'||mode==='contract-readback-r5'){
      const operation=mode==='contract-preflight-r5'?'preflight':mode==='contract-correction-r5'?'apply':'readback';
      console.log('D4-B3-R5 '+await correctD4B3Contract(pool,operation));
    }else if(mode==='additional-operator'){
      const approval=process.env.D4B_OPERATOR_APPROVAL_FILE,proof=process.env.D4B_IDENTITY_PROOF_FILE;
      if(!approval||!proof)throw new Error('D4-B Operator approval/proof inputs are missing');
      console.log(`D4-B additional Operator bootstrap: ${await bootstrapHostedAdditionalOperator(pool,
        JSON.parse(await readFile(approval,'utf8')),JSON.parse(await readFile(proof,'utf8')))}`);
    }else{
      if(mode!=='prerequisites-phase-a'&&mode!=='prerequisites-phase-b'&&!phaseBR5)throw new Error('D4-B bootstrap mode is invalid');
      const manifest=process.env.D4B_PREREQUISITE_MANIFEST_FILE;
      if(!manifest)throw new Error('D4-B prerequisite manifest input is missing');
      const input=verifyHostedSonixPrerequisiteManifest(await readFile(manifest,'utf8'),process.env.D4B_PREREQUISITE_MANIFEST_SHA256);
      if(mode==='prerequisites-phase-b-r5'){
        console.log('D4-B prerequisite Phase B R5 bootstrap: '+await bootstrapHostedSonixPrerequisitesPhaseBR5(pool,input));
      }else if(mode==='prerequisites-phase-b-readback-r5'){
        console.log(await readbackHostedSonixPrerequisitesPhaseBR5(pool,input));
      }else{
        const result=mode==='prerequisites-phase-a'?await bootstrapHostedSonixPrerequisitesPhaseA(pool,input):
          await bootstrapHostedSonixPrerequisitesPhaseB(pool,input);
        console.log('D4-B prerequisite Phase '+(mode==='prerequisites-phase-a'?'A':'B')+' bootstrap: '+result);
      }
    }
    if(proxy.exitCode!==null)throw new Error('Hosted SONIX bootstrap Cloud SQL Proxy exited unexpectedly');
  }finally{
    await pool.end();
    if(proxy.exitCode===null){proxy.kill('SIGTERM');await Promise.race([new Promise(resolve=>proxy.once('exit',resolve)),new Promise(resolve=>setTimeout(resolve,5000))]);if(proxy.exitCode===null)proxy.kill('SIGKILL');}
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(()=>{console.error('D4-B Hosted bootstrap failed closed.');process.exitCode=1;});
