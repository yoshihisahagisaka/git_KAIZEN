import {createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {connect} from 'node:net';
import {resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {Pool, type PoolClient} from 'pg';
import {readRegistryPreflight} from './registry-migration-preflight.js';

const EXPECTED={
  project:'pj-factact',instance:'factact-staging-pg17',database:'factact_staging',
  connectionName:'pj-factact:asia-northeast1:factact-staging-pg17',
  applicationCommit:'d2ef290a4a186423fba85d5b7e06e7ff2ecec273',
  applicationTree:'b65b236389959524e92b3b6b46aa27f10f7ac19e',
  cliVersion:'2.117.0',migrationCount:73,forceRls:57,executorFunctions:49,runtimeRpcs:27,
} as const;
const EXECUTORS=['factact_registry_executor','factact_device_executor',
  'factact_initial_import_executor','factact_contact_executor'];
const BUSINESS_ROLES=['factact_runtime','factact_oidc_session_minter',...EXECUTORS];

interface ManifestEntry{file:string;sha256:string}
interface Manifest{applicationCommit:string;applicationTree:string;migrations:ManifestEntry[]}
export interface RunnerConfig{
  mode:'preflight'|'apply';environment:'hosted'|'isolated';databaseUrl:URL;password:string;
  project:string;instance:string;database:string;connectionName:string;
  approvalId?:string;securityGate?:string;applyApproved:boolean;
  manifestPath:string;migrationsPath:string;supabaseBin:string;
}

function required(env:NodeJS.ProcessEnv,name:string){const value=env[name];if(!value)throw Error(`MIGRATION_GATE_${name}_MISSING`);return value;}
export function loadRunnerConfig(env:NodeJS.ProcessEnv=process.env):RunnerConfig{
  const mode=(env.MIGRATION_MODE??'preflight') as RunnerConfig['mode'];
  if(!['preflight','apply'].includes(mode))throw Error('MIGRATION_GATE_MODE_INVALID');
  const environment=(env.MIGRATION_ENVIRONMENT??'hosted') as RunnerConfig['environment'];
  if(!['hosted','isolated'].includes(environment))throw Error('MIGRATION_GATE_ENVIRONMENT_INVALID');
  const raw=required(env,'MIGRATION_DATABASE_URL'),password=required(env,'MIGRATION_DATABASE_PASSWORD');
  const databaseUrl=new URL(raw);
  if(databaseUrl.protocol!=='postgresql:'||databaseUrl.password||databaseUrl.search||databaseUrl.hash)
    throw Error('MIGRATION_GATE_DATABASE_URL_INVALID');
  if(!['127.0.0.1','localhost'].includes(databaseUrl.hostname)||!databaseUrl.port||
    decodeURIComponent(databaseUrl.username)!=='factact_migrator')throw Error('MIGRATION_GATE_DATABASE_ENDPOINT_INVALID');
  const database=decodeURIComponent(databaseUrl.pathname.slice(1));
  const project=required(env,'MIGRATION_TARGET_PROJECT'),instance=required(env,'MIGRATION_TARGET_INSTANCE');
  const connectionName=required(env,'INSTANCE_CONNECTION_NAME');
  if(project!==EXPECTED.project||instance!==EXPECTED.instance||database!==EXPECTED.database)
    throw Error('MIGRATION_GATE_TARGET_MISMATCH');
  if(environment==='hosted'&&connectionName!==EXPECTED.connectionName)
    throw Error('MIGRATION_GATE_INSTANCE_CONNECTION_MISMATCH');
  if(required(env,'MIGRATION_APPLICATION_COMMIT')!==EXPECTED.applicationCommit||
    required(env,'MIGRATION_APPLICATION_TREE')!==EXPECTED.applicationTree)
    throw Error('MIGRATION_GATE_APPLICATION_IDENTITY_MISMATCH');
  return {mode,environment,databaseUrl,password,project,instance,database,connectionName,
    ...(env.MIGRATION_APPROVAL_ID?{approvalId:env.MIGRATION_APPROVAL_ID}:{}),
    ...(env.MIGRATION_SECURITY_GATE?{securityGate:env.MIGRATION_SECURITY_GATE}:{}),
    applyApproved:env.MIGRATION_APPLY_APPROVED==='true',
    manifestPath:env.MIGRATION_MANIFEST_PATH??resolve('scripts/cloud-sql-migration-manifest.json'),
    migrationsPath:env.MIGRATIONS_PATH??resolve('supabase/migrations'),
    supabaseBin:env.SUPABASE_BIN??resolve('node_modules/.bin/supabase'),
  };
}

const digest=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
export async function verifyMigrationManifest(manifestPath:string,migrationsPath:string){
  const raw=await readFile(manifestPath),manifest=JSON.parse(raw.toString('utf8')) as Manifest;
  if(manifest.applicationCommit!==EXPECTED.applicationCommit||manifest.applicationTree!==EXPECTED.applicationTree||
    manifest.migrations.length!==EXPECTED.migrationCount)throw Error('MIGRATION_GATE_MANIFEST_METADATA_MISMATCH');
  const files=(await readdir(migrationsPath)).filter(x=>/^\d{14}_.+\.sql$/u.test(x)).sort();
  if(files.length!==EXPECTED.migrationCount||files.some((file,index)=>file!==manifest.migrations[index]?.file))
    throw Error('MIGRATION_GATE_MANIFEST_FILESET_MISMATCH');
  for(const entry of manifest.migrations){
    if(!/^[a-f0-9]{64}$/u.test(entry.sha256)||digest(await readFile(resolve(migrationsPath,entry.file)))!==entry.sha256)
      throw Error(`MIGRATION_GATE_MANIFEST_HASH_MISMATCH:${entry.file}`);
  }
  return {manifest,manifestSha256:digest(raw),versions:files.map(file=>file.slice(0,14))};
}

async function run(bin:string,args:string[],env:NodeJS.ProcessEnv,collect=false){
  return await new Promise<string>((ok,fail)=>{
    const child=spawn(bin,args,{env,stdio:collect?['ignore','pipe','pipe']:'inherit'});
    let output='';
    if(collect){child.stdout?.on('data',x=>output+=String(x));child.stderr?.on('data',x=>output+=String(x));}
    child.once('error',fail);child.once('exit',code=>code===0?ok(output.trim()):fail(Error(`MIGRATION_CLI_FAILED:${code}`)));
  });
}

async function waitForPort(port:number){
  for(let i=0;i<60;i++){
    if(await new Promise<boolean>(ok=>{const socket=connect({host:'127.0.0.1',port},()=>{socket.destroy();ok(true);});socket.once('error',()=>ok(false));}))return;
    await new Promise(ok=>setTimeout(ok,1000));
  }
  throw Error('MIGRATION_GATE_PROXY_UNAVAILABLE');
}

function assertApplyGate(config:RunnerConfig){
  if(config.mode!=='apply')return;
  if(!config.applyApproved||!config.approvalId||!/^[A-Za-z0-9._:-]{8,128}$/u.test(config.approvalId))
    throw Error('MIGRATION_GATE_APPLY_NOT_APPROVED');
  const expected=config.environment==='isolated'?'ISOLATED_TEST_APPROVED':'APPROVED';
  if(config.securityGate!==expected)throw Error('MIGRATION_GATE_SECURITY_NOT_APPROVED');
}

async function readDatabaseState(client:PoolClient,versions:string[]){
  const historyExists=(await client.query(`select to_regclass('supabase_migrations.schema_migrations') is not null present`)).rows[0]?.present===true;
  const history=historyExists?(await client.query(`select version::text from supabase_migrations.schema_migrations order by version`)).rows.map(r=>r.version as string):[];
  const customSchemas=(await client.query(`select nspname from pg_namespace where nspname not in
    ('pg_catalog','information_schema','public','supabase_migrations') and nspname not like 'pg_toast%' and nspname not like 'pg_temp_%' order by 1`)).rows.map(r=>r.nspname as string);
  const businessRoles=(await client.query(`select rolname from pg_roles where rolname=any($1::text[]) order by 1`,[BUSINESS_ROLES])).rows.map(r=>r.rolname as string);
  if(history.length===0){
    if(customSchemas.length||businessRoles.length)throw Error('MIGRATION_GATE_UNEXPECTED_EXISTING_OBJECTS');
    return {state:'EMPTY' as const,history};
  }
  if(history.length!==versions.length||history.some((version,index)=>version!==versions[index]))
    throw Error('MIGRATION_GATE_HISTORY_MISMATCH');
  return {state:'INSTALLED' as const,history};
}

async function acquireGate(client:PoolClient,versions:string[]){
  const principal=(await client.query(`select current_database() database,current_user actor,
    current_setting('server_version_num')::integer version,current_setting('row_security') row_security,
    r.rolcanlogin,r.rolsuper,r.rolcreaterole,r.rolcreatedb,r.rolreplication,r.rolbypassrls,r.rolinherit,
    pg_try_advisory_lock(hashtext('factact-hosted-migration-v1')) locked
    from pg_roles r where r.rolname=current_user`)).rows[0];
  if(!principal||principal.database!==EXPECTED.database||principal.actor!=='factact_migrator'||
    principal.version<170000||principal.version>=180000||principal.row_security!=='on'||
    !principal.rolcanlogin||principal.rolsuper||!principal.rolcreaterole||principal.rolcreatedb||
    principal.rolreplication||principal.rolbypassrls||principal.rolinherit)
    throw Error('MIGRATION_GATE_PRINCIPAL_MISMATCH');
  if(!principal.locked)throw Error('MIGRATION_GATE_CONCURRENT_EXECUTION');
  return readDatabaseState(client,versions);
}

async function installedReadback(client:PoolClient){
  const result=(await client.query(`with executors as (
      select oid from pg_roles where rolname=any($1::text[])
    ), functions as (select p.* from pg_proc p where p.proowner in(select oid from executors))
    select
      (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r') tables,
      (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relrowsecurity and c.relforcerowsecurity) force_rls,
      (select count(*)::integer from functions) executor_functions,
      (select count(*)::integer from functions f where has_function_privilege('public',f.oid,'EXECUTE')) public_execute,
      (select count(*)::integer from functions f where has_function_privilege('factact_runtime',f.oid,'EXECUTE')) runtime_execute,
      (select count(*)::integer from functions f where has_function_privilege('factact_oidc_session_minter',f.oid,'EXECUTE')) oidc_execute,
      (select count(*)::integer from functions f where has_function_privilege('factact_migrator',f.oid,'EXECUTE')) migrator_execute,
      (select count(*)::integer from functions f where exists(select 1 from unnest(coalesce(f.proconfig,'{}'::text[])) x where x like 'search_path=%')) fixed_search_path,
      (select count(*)::integer from pg_auth_members m join pg_roles r on r.oid=m.roleid join pg_roles g on g.oid=m.grantor where r.rolname=any($1::text[]) and m.member='factact_migrator'::regrole and m.admin_option and not m.set_option and not m.inherit_option and g.rolsuper) admin_only,
      (select count(*)::integer from pg_auth_members m join pg_roles r on r.oid=m.roleid where r.rolname=any($1::text[])) executor_memberships`,[EXECUTORS])).rows[0];
  if(!result||result.tables!==EXPECTED.forceRls||result.force_rls!==EXPECTED.forceRls||
    result.executor_functions!==EXPECTED.executorFunctions||result.public_execute!==0||
    result.runtime_execute!==EXPECTED.runtimeRpcs||result.oidc_execute!==0||result.migrator_execute!==0||
    result.fixed_search_path!==EXPECTED.executorFunctions||result.admin_only!==EXECUTORS.length||
    result.executor_memberships!==EXECUTORS.length)throw Error('MIGRATION_GATE_ACL_READBACK_MISMATCH');
  const registry=await readRegistryPreflight({query:sql=>client.query(sql)});
  if(!registry.go||registry.phase!=='RETURN_INSTALLED')throw Error('MIGRATION_GATE_REGISTRY_PREFLIGHT_FAILED');
  return {tables:result.tables,forceRls:result.force_rls,executorFunctions:result.executor_functions,
    runtimeRpcs:result.runtime_execute,publicExecute:result.public_execute,oidcExecute:result.oidc_execute,
    migratorExecute:result.migrator_execute,fixedSearchPath:result.fixed_search_path,
    adminOnlyMemberships:result.admin_only,registryPhase:registry.phase};
}

export async function executeMigrationRunner(env:NodeJS.ProcessEnv=process.env){
  const config=loadRunnerConfig(env);assertApplyGate(config);
  const verified=await verifyMigrationManifest(config.manifestPath,config.migrationsPath);
  const cliVersion=await run(config.supabaseBin,['--version'],env,true);
  if(cliVersion.split(/\s/u)[0]!==EXPECTED.cliVersion)throw Error('MIGRATION_GATE_SUPABASE_VERSION_MISMATCH');
  let proxy:ReturnType<typeof spawn>|undefined;
  if(config.environment==='hosted'){
    proxy=spawn('/cloud-sql-proxy',['--address','127.0.0.1','--port',config.databaseUrl.port,
      '--private-ip',config.connectionName],{stdio:['ignore','inherit','inherit']});
    await waitForPort(Number(config.databaseUrl.port));
  }
  const pool=new Pool({connectionString:config.databaseUrl.toString(),password:config.password,max:2,
    application_name:'factact_hosted_migration_runner'});
  const client=await pool.connect();
  try{
    const before=await acquireGate(client,verified.versions);
    if(before.state==='INSTALLED')await installedReadback(client);
    if(config.mode==='apply'){
      await run(config.supabaseBin,['db','push','--db-url',config.databaseUrl.toString(),
        '--include-all','--skip-vault','--yes','--workdir',process.cwd()],
      {...env,PGPASSWORD:config.password,PGSSLMODE:'disable'});
    }
    const after=await readDatabaseState(client,verified.versions);
    if(config.mode==='apply'&&after.state!=='INSTALLED')throw Error('MIGRATION_GATE_APPLY_INCOMPLETE');
    const readback=after.state==='INSTALLED'?await installedReadback(client):null;
    const evidence={result:'PASS',mode:config.mode,environment:config.environment,
      target:{project:config.project,instance:config.instance,database:config.database},
      application:{commit:EXPECTED.applicationCommit,tree:EXPECTED.applicationTree},
      manifestSha256:verified.manifestSha256,migrations:{before:before.history.length,after:after.history.length},
      supabaseCli:EXPECTED.cliVersion,readback};
    console.log(JSON.stringify(evidence));
    return evidence;
  }finally{
    await client.query(`select pg_advisory_unlock(hashtext('factact-hosted-migration-v1'))`).catch(()=>{});
    client.release();await pool.end();
    if(proxy){proxy.kill('SIGTERM');await new Promise(ok=>proxy?.once('exit',ok));}
  }
}

if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
  executeMigrationRunner().catch(error=>{console.error(error instanceof Error?error.message:'MIGRATION_RUNNER_FAILED');process.exitCode=1;});
}
