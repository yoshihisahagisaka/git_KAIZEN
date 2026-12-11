import {createHash} from 'node:crypto';
import {lstat,readFile,readdir,realpath} from 'node:fs/promises';
import {connect} from 'node:net';
import {basename,dirname,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Pool, type PoolClient} from 'pg';
import {readRegistryPreflight} from './registry-migration-preflight.js';

const EXPECTED={
  project:'pj-factact',instance:'factact-staging-pg17',database:'factact_staging',
  connectionName:'pj-factact:asia-northeast1:factact-staging-pg17',
  applicationCommit:'464ace519be02931e86ed66ebc10399a213870b6',
  applicationTree:'0e7af2036cee33e6589cf75754fe554ff135952a',
  cliVersion:'3.5.0',migrationCount:74,baselineMigrationCount:73,forceRls:57,
  executorFunctions:49,runtimeRpcs:27,identityExecutorFunctions:10,
  manifestSha256:'5b872afad083dfed8cb26b9f39dfa5a53c9055819cf718a565e3e9532ed81e70',
  aclLedgerSha256:'383edd7dae21a65293fc32fdff5c313a05ec410eeec5aeb8cace8e224ac00bf5',
} as const;
const RUNNER_ROOT=dirname(fileURLToPath(import.meta.url));
const FIXED_PATHS={manifest:resolve(RUNNER_ROOT,'scripts/cloud-sql-migration-manifest.json'),
  migrations:resolve(RUNNER_ROOT,'supabase/migrations'),supabase:'/usr/local/bin/supabase',
  aclLedger:resolve(RUNNER_ROOT,'scripts/cloud-sql-migration-acl-ledger.json')};
const EXECUTORS=['factact_registry_executor','factact_device_executor',
  'factact_initial_import_executor','factact_contact_executor'];
const BUSINESS_ROLES=['factact_runtime','factact_oidc_session_minter',...EXECUTORS];

interface ManifestEntry{file:string;sha256:string}
interface Manifest{applicationCommit:string;applicationTree:string;migrations:ManifestEntry[]}
interface AclFunction{signature:string;owner:string;prosecdef:boolean;proconfig:string[]}
interface IdentityExecutorLedger{role:string;functions:string[];runtimeExecute:string[];oidcExecute:string[];
  policies:string[];tablePrivileges:string[];columnPrivileges:string[]}
interface AclLedger{executorFunctions:AclFunction[];runtimeRpcSignatures:string[];
  identityExecutor:IdentityExecutorLedger}
export interface RunnerConfig{
  mode:'preflight'|'apply';environment:'hosted'|'isolated';databaseUrl:URL;password:string;
  project:string;instance:string;database:string;connectionName:string;
  approvalId?:string;securityGate?:string;applyApproved:boolean;
  manifestPath:string;migrationsPath:string;supabaseBin:string;
  aclLedgerPath:string;cliTimeoutMs:number;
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
  if(environment==='hosted'&&(env.MIGRATION_MANIFEST_PATH||env.MIGRATIONS_PATH||env.SUPABASE_BIN||env.MIGRATION_ACL_LEDGER_PATH))
    throw Error('MIGRATION_GATE_HOSTED_PATH_OVERRIDE');
  if(environment==='hosted'&&env.MIGRATION_CLI_TIMEOUT_MS)throw Error('MIGRATION_GATE_HOSTED_TIMEOUT_OVERRIDE');
  const cliTimeoutMs=environment==='isolated'&&env.MIGRATION_CLI_TIMEOUT_MS?
    Number.parseInt(env.MIGRATION_CLI_TIMEOUT_MS,10):900_000;
  if(!Number.isInteger(cliTimeoutMs)||cliTimeoutMs<1_000||cliTimeoutMs>900_000)
    throw Error('MIGRATION_GATE_CLI_TIMEOUT_INVALID');
  return {mode,environment,databaseUrl,password,project,instance,database,connectionName,
    ...(env.MIGRATION_APPROVAL_ID?{approvalId:env.MIGRATION_APPROVAL_ID}:{}),
    ...(env.MIGRATION_SECURITY_GATE?{securityGate:env.MIGRATION_SECURITY_GATE}:{}),
    applyApproved:env.MIGRATION_APPLY_APPROVED==='true',
    manifestPath:environment==='hosted'?FIXED_PATHS.manifest:(env.MIGRATION_MANIFEST_PATH??resolve('scripts/cloud-sql-migration-manifest.json')),
    migrationsPath:environment==='hosted'?FIXED_PATHS.migrations:(env.MIGRATIONS_PATH??resolve('supabase/migrations')),
    supabaseBin:environment==='hosted'?FIXED_PATHS.supabase:(env.SUPABASE_BIN??resolve('node_modules/.bin/supabase')),
    aclLedgerPath:environment==='hosted'?FIXED_PATHS.aclLedger:(env.MIGRATION_ACL_LEDGER_PATH??resolve('scripts/cloud-sql-migration-acl-ledger.json')),
    cliTimeoutMs,
  };
}

const digest=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
export async function verifyMigrationManifest(manifestPath:string,migrationsPath:string){
  const raw=await readFile(manifestPath),manifest=JSON.parse(raw.toString('utf8')) as Manifest;
  const canonicalManifestSha=digest(raw.toString('utf8').replace(/\r\n/gu,'\n'));
  if(canonicalManifestSha!==EXPECTED.manifestSha256)throw Error('MIGRATION_GATE_MANIFEST_SELF_HASH_MISMATCH');
  if(manifest.applicationCommit!==EXPECTED.applicationCommit||manifest.applicationTree!==EXPECTED.applicationTree||
    manifest.migrations.length!==EXPECTED.migrationCount)throw Error('MIGRATION_GATE_MANIFEST_METADATA_MISMATCH');
  const files=(await readdir(migrationsPath)).filter(x=>/^\d{14}_.+\.sql$/u.test(x)).sort();
  if(files.length!==EXPECTED.migrationCount||files.some((file,index)=>file!==manifest.migrations[index]?.file))
    throw Error('MIGRATION_GATE_MANIFEST_FILESET_MISMATCH');
  for(const entry of manifest.migrations){
    const canonicalSql=(await readFile(resolve(migrationsPath,entry.file),'utf8')).replace(/\r?\n/gu,'\r\n');
    if(!/^[a-f0-9]{64}$/u.test(entry.sha256)||digest(canonicalSql)!==entry.sha256)
      throw Error(`MIGRATION_GATE_MANIFEST_HASH_MISMATCH:${entry.file}`);
  }
  return {manifest,manifestSha256:canonicalManifestSha,versions:files.map(file=>file.slice(0,14))};
}

export async function verifyExecutionPaths(config:RunnerConfig){
  for(const path of [config.manifestPath,config.migrationsPath,config.supabaseBin,config.aclLedgerPath]){
    const stat=await lstat(path);
    if(stat.isSymbolicLink())throw Error('MIGRATION_GATE_EXECUTION_PATH_SYMLINK');
  }
  if(config.environment==='hosted'){
    const actual=await Promise.all([config.manifestPath,config.migrationsPath,config.supabaseBin,config.aclLedgerPath].map(path=>realpath(path)));
    const expected=await Promise.all([FIXED_PATHS.manifest,FIXED_PATHS.migrations,FIXED_PATHS.supabase,FIXED_PATHS.aclLedger].map(path=>realpath(path)));
    if(actual.some((path,index)=>path!==expected[index]))throw Error('MIGRATION_GATE_EXECUTION_PATH_MISMATCH');
  }
  if(basename(config.migrationsPath)!=='migrations'||basename(dirname(config.migrationsPath))!=='supabase')
    throw Error('MIGRATION_GATE_MIGRATION_PATH_INVALID');
}

export async function readAclLedger(path:string){
  const raw=await readFile(path,'utf8');
  if(digest(raw.replace(/\r\n/gu,'\n'))!==EXPECTED.aclLedgerSha256)
    throw Error('MIGRATION_GATE_ACL_LEDGER_HASH_MISMATCH');
  const value=JSON.parse(raw) as AclLedger;
  if(value.executorFunctions.length!==EXPECTED.executorFunctions||value.runtimeRpcSignatures.length!==EXPECTED.runtimeRpcs||
    value.identityExecutor?.role!=='factact_identity_executor'||
    value.identityExecutor.functions.length!==EXPECTED.identityExecutorFunctions||
    value.identityExecutor.runtimeExecute.length!==9||value.identityExecutor.oidcExecute.length!==1||
    value.identityExecutor.policies.length!==2||value.identityExecutor.tablePrivileges.length!==6||
    value.identityExecutor.columnPrivileges.length!==14)
    throw Error('MIGRATION_GATE_ACL_LEDGER_INVALID');
  return value;
}

function childEnvironment(config:RunnerConfig){
  return {PATH:process.env.PATH??'/usr/local/bin:/usr/bin:/bin',HOME:process.env.HOME??'/home/nonroot',NODE_ENV:'production',
    NO_COLOR:'1',PGPASSWORD:config.password,PGSSLMODE:'disable'};
}

async function run(bin:string,args:string[],env:NodeJS.ProcessEnv,collect=false,signal?:AbortSignal,timeoutMs=900_000){
  return await new Promise<string>((ok,fail)=>{
    const child=spawn(bin,args,{env,stdio:collect?['ignore','pipe','pipe']:'inherit'});
    let output='',failure:Error|undefined,killTimer:ReturnType<typeof setTimeout>|undefined,settled=false;
    if(collect){child.stdout?.on('data',x=>output+=String(x));child.stderr?.on('data',x=>output+=String(x));}
    const stop=(reason:Error)=>{
      if(failure)return;
      failure=reason;
      if(child.exitCode!==null)return;
      child.kill('SIGTERM');
      killTimer=setTimeout(()=>{if(child.exitCode===null)child.kill('SIGKILL');},5_000);
    };
    const onAbort=()=>stop(signal?.reason instanceof Error?signal.reason:Error('MIGRATION_RUNNER_INTERRUPTED'));
    if(signal){signal.addEventListener('abort',onAbort,{once:true});if(signal.aborted)onAbort();}
    const timer=setTimeout(()=>stop(Error('MIGRATION_CLI_TIMEOUT')),timeoutMs);
    child.once('error',error=>{if(!failure)failure=error;});
    child.once('close',code=>{
      if(settled)return;settled=true;
      clearTimeout(timer);if(killTimer)clearTimeout(killTimer);signal?.removeEventListener('abort',onAbort);
      if(failure)fail(failure);else if(code===0)ok(output.trim());else fail(Error(`MIGRATION_CLI_FAILED:${code}`));
    });
  });
}

async function waitForPort(port:number,proxy?:ReturnType<typeof spawn>){
  for(let i=0;i<60;i++){
    if(proxy?.exitCode!==null)throw Error('MIGRATION_GATE_PROXY_EXITED');
    if(await new Promise<boolean>(ok=>{const socket=connect({host:'127.0.0.1',port},()=>{socket.destroy();ok(true);});socket.once('error',()=>ok(false));}))return;
    await new Promise(ok=>setTimeout(ok,1000));
  }
  throw Error('MIGRATION_GATE_PROXY_UNAVAILABLE');
}

export function monitorProxy(proxy:ReturnType<typeof spawn>,abort:AbortController){
  const stop=(reason:Error)=>{if(!abort.signal.aborted)abort.abort(reason);};
  const onError=(error:Error)=>stop(Error(`MIGRATION_GATE_PROXY_ERROR:${error.message}`));
  const onExit=(code:number|null,signal:NodeJS.Signals|null)=>
    stop(Error(`MIGRATION_GATE_PROXY_EXITED:${code??'signal'}:${signal??'none'}`));
  const onClose=(code:number|null,signal:NodeJS.Signals|null)=>
    stop(Error(`MIGRATION_GATE_PROXY_CLOSED:${code??'signal'}:${signal??'none'}`));
  proxy.once('error',onError);proxy.once('exit',onExit);proxy.once('close',onClose);
  return ()=>{
    proxy.removeListener('error',onError);
    proxy.removeListener('exit',onExit);
    proxy.removeListener('close',onClose);
  };
}

function assertApplyGate(config:RunnerConfig){
  if(config.mode!=='apply')return;
  if(!config.applyApproved||!config.approvalId||!/^[A-Za-z0-9._:-]{8,128}$/u.test(config.approvalId))
    throw Error('MIGRATION_GATE_APPLY_NOT_APPROVED');
  const expected=config.environment==='isolated'?'ISOLATED_TEST_APPROVED':'APPROVED';
  if(config.securityGate!==expected)throw Error('MIGRATION_GATE_SECURITY_NOT_APPROVED');
}

export async function readDatabaseState(client:PoolClient,versions:string[]){
  const historyExists=(await client.query(`select to_regclass('supabase_migrations.schema_migrations') is not null present`)).rows[0]?.present===true;
  const history=historyExists?(await client.query(`select version::text from supabase_migrations.schema_migrations order by version`)).rows.map(r=>r.version as string):[];
  const customSchemas=(await client.query(`select nspname from pg_namespace where nspname not in
    ('pg_catalog','information_schema','public','supabase_migrations') and nspname not like 'pg_toast%' and nspname not like 'pg_temp_%' order by 1`)).rows.map(r=>r.nspname as string);
  const businessRoles=(await client.query(`select rolname from pg_roles where rolname=any($1::text[]) order by 1`,[BUSINESS_ROLES])).rows.map(r=>r.rolname as string);
  const publicObjects=(await client.query(`select count(*)::integer count from (
    select c.oid from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in('r','p','v','m','S','f')
    union all
    select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
  ) objects`)).rows[0]?.count as number;
  if(history.length===0){
    if(customSchemas.length||businessRoles.length||publicObjects!==0)throw Error('MIGRATION_GATE_UNEXPECTED_EXISTING_OBJECTS');
    return {state:'EMPTY' as const,history};
  }
  const baseline=versions.slice(0,EXPECTED.baselineMigrationCount);
  if(history.length===baseline.length&&history.every((version,index)=>version===baseline[index])){
    const residue=(await client.query(`select
      to_regrole('factact_identity_executor') is not null role_present,
      exists(select 1 from pg_policies where policyname='identity_executor_active') policy_present,
      exists(select 1 from pg_proc where proowner=coalesce(to_regrole('factact_identity_executor'),0::oid)) owned_present`)).rows[0];
    if(residue?.role_present||residue?.policy_present||residue?.owned_present)
      throw Error('MIGRATION_GATE_IDENTITY_EXECUTOR_PARTIAL_STATE');
    return {state:'BASELINE_73' as const,history};
  }
  if(history.length===versions.length&&history.every((version,index)=>version===versions[index]))
    return {state:'INSTALLED_74' as const,history};
  throw Error('MIGRATION_GATE_HISTORY_MISMATCH');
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

async function businessReadback(client:PoolClient,ledger:AclLedger){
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
  const functions=(await client.query(`select p.oid::regprocedure::text signature,r.rolname owner,
    p.prosecdef,p.proconfig,has_function_privilege('factact_runtime',p.oid,'EXECUTE') runtime_execute
    from pg_proc p join pg_roles r on r.oid=p.proowner where r.rolname=any($1::text[]) order by 1`,[EXECUTORS])).rows;
  const expectedFunctions=new Map(ledger.executorFunctions.map(item=>[item.signature,JSON.stringify(item)]));
  const actualFunctions=new Map(functions.map(item=>[item.signature,JSON.stringify({signature:item.signature,
    owner:item.owner,prosecdef:item.prosecdef,proconfig:item.proconfig})]));
  if(actualFunctions.size!==expectedFunctions.size||[...actualFunctions].some(([signature,value])=>expectedFunctions.get(signature)!==value))
    throw Error('MIGRATION_GATE_EXECUTOR_LEDGER_MISMATCH');
  const expectedRuntime=new Set(ledger.runtimeRpcSignatures);
  const actualRuntime=new Set(functions.filter(item=>item.runtime_execute).map(item=>item.signature));
  if(actualRuntime.size!==expectedRuntime.size||[...actualRuntime].some(signature=>!expectedRuntime.has(signature)))
    throw Error('MIGRATION_GATE_RUNTIME_ALLOWLIST_MISMATCH');
  const registry=await readRegistryPreflight({query:sql=>client.query(sql)});
  if(!registry.go||registry.phase!=='RETURN_INSTALLED')throw Error('MIGRATION_GATE_REGISTRY_PREFLIGHT_FAILED');
  return {tables:result.tables,forceRls:result.force_rls,executorFunctions:result.executor_functions,
    runtimeRpcs:result.runtime_execute,publicExecute:result.public_execute,oidcExecute:result.oidc_execute,
    migratorExecute:result.migrator_execute,fixedSearchPath:result.fixed_search_path,
    adminOnlyMemberships:result.admin_only,registryPhase:registry.phase};
}

async function identityReadback(client:PoolClient,ledger:AclLedger){
  const role=ledger.identityExecutor.role;
  const catalog=(await client.query(`select r.rolname,not r.rolcanlogin and not r.rolsuper and not r.rolbypassrls
      and not r.rolcreaterole and not r.rolcreatedb and not r.rolreplication and not r.rolinherit safe,
      (select count(*)::integer from pg_proc where proowner=r.oid) owned,
      (select count(*)::integer from pg_auth_members m join pg_roles g on g.oid=m.grantor
        where m.roleid=r.oid and m.member='factact_migrator'::regrole and m.admin_option
          and not m.set_option and not m.inherit_option and g.rolsuper) admin_only,
      (select count(*)::integer from pg_auth_members m where m.roleid=r.oid) memberships
    from pg_roles r where r.rolname=$1`,[role])).rows[0];
  if(!catalog?.safe||catalog.owned!==EXPECTED.identityExecutorFunctions||catalog.admin_only!==1||catalog.memberships!==1)
    throw Error('MIGRATION_GATE_IDENTITY_ROLE_MISMATCH');
  const functions=(await client.query(`select p.oid::regprocedure::text signature,p.prosecdef,p.proconfig,
      has_function_privilege('public',p.oid,'EXECUTE') public_execute,
      has_function_privilege('factact_runtime',p.oid,'EXECUTE') runtime_execute,
      has_function_privilege('factact_oidc_session_minter',p.oid,'EXECUTE') oidc_execute,
      has_function_privilege('factact_migrator',p.oid,'EXECUTE') migrator_execute
    from pg_proc p where p.proowner=to_regrole($1) order by 1`,[role])).rows;
  const expectedFunctions=new Set(ledger.identityExecutor.functions);
  const runtime=new Set(ledger.identityExecutor.runtimeExecute);
  const oidc=new Set(ledger.identityExecutor.oidcExecute);
  if(functions.length!==expectedFunctions.size||functions.some(item=>!expectedFunctions.has(item.signature)||
      !item.prosecdef||!item.proconfig?.includes('search_path=pg_catalog')||item.public_execute||item.migrator_execute||
      item.runtime_execute!==runtime.has(item.signature)||item.oidc_execute!==oidc.has(item.signature)))
    throw Error('MIGRATION_GATE_IDENTITY_FUNCTION_ACL_MISMATCH');
  const policies=(await client.query(`select schemaname||'.'||tablename||'.'||policyname key
    from pg_policies where policyname='identity_executor_active' and $1=any(roles) order by 1`,[role])).rows.map(x=>x.key);
  if(JSON.stringify(policies)!==JSON.stringify([...ledger.identityExecutor.policies].sort()))
    throw Error('MIGRATION_GATE_IDENTITY_POLICY_MISMATCH');
  const tablePrivileges=(await client.query(`select n.nspname||'.'||c.relname||':'||x.privilege_type key
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    cross join lateral aclexplode(c.relacl) x
    where c.relacl is not null and x.grantee=to_regrole($1)
      and n.nspname in('factact','factact_private') order by 1`,[role])).rows.map(x=>x.key);
  const columnPrivileges=(await client.query(`select n.nspname||'.'||c.relname||'.'||a.attname||':'||x.privilege_type key
    from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
    cross join lateral aclexplode(a.attacl) x
    where a.attacl is not null and x.grantee=to_regrole($1) and not a.attisdropped and a.attnum>0
      and n.nspname in('factact','factact_private') order by 1`,[role])).rows.map(x=>x.key);
  if(JSON.stringify(tablePrivileges)!==JSON.stringify([...ledger.identityExecutor.tablePrivileges].sort())||
    JSON.stringify(columnPrivileges)!==JSON.stringify([...ledger.identityExecutor.columnPrivileges].sort()))
    throw Error('MIGRATION_GATE_IDENTITY_TABLE_ACL_MISMATCH');
  const boundary=(await client.query(`select
    has_schema_privilege($1,'factact_private','CREATE') private_create,
    pg_has_role('factact_runtime',$1,'SET') runtime_set,
    pg_has_role('factact_oidc_session_minter',$1,'SET') oidc_set,
    pg_has_role('factact_runtime',$1,'MEMBER') runtime_member,
    pg_has_role('factact_oidc_session_minter',$1,'MEMBER') oidc_member`,[role])).rows[0];
  if(boundary?.private_create||boundary?.runtime_set||boundary?.oidc_set||boundary?.runtime_member||boundary?.oidc_member)
    throw Error('MIGRATION_GATE_IDENTITY_BOUNDARY_MISMATCH');
  return {identityExecutorFunctions:functions.length,identityAdminOnlyMemberships:catalog.admin_only,
    identityPolicies:policies.length};
}

async function installedReadback(client:PoolClient,ledger:AclLedger,state:'BASELINE_73'|'INSTALLED_74'){
  const business=await businessReadback(client,ledger);
  if(state==='BASELINE_73')return business;
  return {...business,...await identityReadback(client,ledger)};
}

export async function executeMigrationRunner(env:NodeJS.ProcessEnv=process.env){
  const config=loadRunnerConfig(env);assertApplyGate(config);
  await verifyExecutionPaths(config);
  const verified=await verifyMigrationManifest(config.manifestPath,config.migrationsPath);
  const ledger=await readAclLedger(config.aclLedgerPath);
  const cliEnv=childEnvironment(config);
  const cliVersion=await run(config.supabaseBin,['--version'],cliEnv,true);
  if(cliVersion.split(/\s/u)[0]!==EXPECTED.cliVersion)throw Error('MIGRATION_GATE_SUPABASE_VERSION_MISMATCH');
  const abort=new AbortController();
  const abortOnSignal=()=>abort.abort(Error('MIGRATION_RUNNER_INTERRUPTED'));
  process.once('SIGINT',abortOnSignal);process.once('SIGTERM',abortOnSignal);
  let proxy:ReturnType<typeof spawn>|undefined;
  let stopMonitoringProxy:(()=>void)|undefined;
  let pool:Pool|undefined;
  let client:PoolClient|undefined;
  try{
    if(config.environment==='hosted'){
      proxy=spawn('/cloud-sql-proxy',['--address','127.0.0.1','--port',config.databaseUrl.port,
        '--private-ip',config.connectionName],{stdio:['ignore','inherit','inherit'],signal:abort.signal});
      stopMonitoringProxy=monitorProxy(proxy,abort);
      await waitForPort(Number(config.databaseUrl.port),proxy);
    }
    pool=new Pool({host:config.databaseUrl.hostname,port:Number(config.databaseUrl.port),
      user:decodeURIComponent(config.databaseUrl.username),database:config.database,password:config.password,
      ssl:false,max:2,application_name:'factact_hosted_migration_runner'});
    client=await pool.connect();
    client.once('error',()=>abort.abort(Error('MIGRATION_DATABASE_CONNECTION_LOST')));
    const before=await acquireGate(client,verified.versions);
    if(before.state==='BASELINE_73'||before.state==='INSTALLED_74')await installedReadback(client,ledger,before.state);
    if(config.environment==='hosted'&&config.mode==='apply'&&before.state!=='BASELINE_73')
      throw Error('MIGRATION_GATE_HOSTED_APPLY_REQUIRES_BASELINE_73');
    if(config.mode==='apply'){
      await run(config.supabaseBin,['db','push',`--remote=${config.databaseUrl.toString()}`,
        '--include-all','--skip-vault','--yes','--workdir',dirname(dirname(config.migrationsPath))],
      cliEnv,false,abort.signal,config.cliTimeoutMs);
    }
    const after=await readDatabaseState(client,verified.versions);
    if(config.mode==='apply'&&after.state!=='INSTALLED_74')throw Error('MIGRATION_GATE_APPLY_INCOMPLETE');
    const readback=(after.state==='BASELINE_73'||after.state==='INSTALLED_74')?
      await installedReadback(client,ledger,after.state):null;
    if(abort.signal.aborted)throw abort.signal.reason;
    const evidence={result:'PASS',mode:config.mode,environment:config.environment,
      target:{project:config.project,instance:config.instance,database:config.database},
      application:{commit:EXPECTED.applicationCommit,tree:EXPECTED.applicationTree},
      manifestSha256:verified.manifestSha256,migrations:{before:before.history.length,after:after.history.length,
        beforeState:before.state,afterState:after.state},
      supabaseCli:EXPECTED.cliVersion,readback};
    console.log(JSON.stringify(evidence));
    return evidence;
  }finally{
    process.removeListener('SIGINT',abortOnSignal);process.removeListener('SIGTERM',abortOnSignal);
    stopMonitoringProxy?.();
    await client?.query(`select pg_advisory_unlock(hashtext('factact-hosted-migration-v1'))`).catch(()=>{});
    client?.release();await pool?.end().catch(()=>{});
    if(proxy&&proxy.exitCode===null){
      proxy.kill('SIGTERM');
      await Promise.race([new Promise(ok=>proxy?.once('exit',ok)),new Promise(ok=>setTimeout(ok,5_000))]);
      if(proxy.exitCode===null)proxy.kill('SIGKILL');
    }
  }
}

if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
  executeMigrationRunner().catch(error=>{console.error(error instanceof Error?error.message:'MIGRATION_RUNNER_FAILED');process.exitCode=1;});
}
