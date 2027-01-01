import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {afterEach,describe,expect,it} from 'vitest';
import {loadRunnerConfig,monitorProxy,readAclLedger,readDatabaseState,
  verifyMigrationManifest} from '../../scripts/cloud-sql-migration-runner.js';

const base={
  MIGRATION_DATABASE_URL:'postgresql://factact_migrator@127.0.0.1:5432/factact_staging',
  MIGRATION_DATABASE_PASSWORD:'synthetic-secret',MIGRATION_TARGET_PROJECT:'pj-factact',
  MIGRATION_TARGET_INSTANCE:'factact-staging-pg17',INSTANCE_CONNECTION_NAME:'isolated',
  MIGRATION_APPLICATION_COMMIT:'fd6bdfa356d12925c503cad79f062b13e56ffdf0',
  MIGRATION_APPLICATION_TREE:'cfd67d56aa05b875f6ac549a89b63ef8518acef8',
  MIGRATION_ENVIRONMENT:'isolated',
};
const hosted={...base,MIGRATION_ENVIRONMENT:'hosted',
  INSTANCE_CONNECTION_NAME:'pj-factact:asia-northeast1:factact-staging-pg17'};
const directories:string[]=[];
afterEach(async()=>{for(const directory of directories.splice(0))await rm(directory,{recursive:true,force:true});});

describe('Cloud SQL migration runner fail-closed gate',()=>{
  it('defaults to read-only preflight and accepts only the fixed target',()=>{
    const config=loadRunnerConfig(base);
    expect(config.mode).toBe('preflight');expect(config.database).toBe('factact_staging');
    expect(()=>loadRunnerConfig({...base,MIGRATION_TARGET_INSTANCE:'other'}))
      .toThrow('MIGRATION_GATE_TARGET_MISMATCH');
    expect(()=>loadRunnerConfig({...base,MIGRATION_DATABASE_URL:'postgresql://factact_migrator:leak@127.0.0.1:5432/factact_staging'}))
      .toThrow('MIGRATION_GATE_DATABASE_URL_INVALID');
  });

  it('keeps the SCRAM secret byte-for-byte while rejecting missing, empty, embedded, and wrong-target inputs',()=>{
    const password='synthetic !@#$%^&*()[]{}:;,+? secret';
    expect(loadRunnerConfig({...base,MIGRATION_DATABASE_PASSWORD:password}).password).toBe(password);
    expect(()=>loadRunnerConfig({...base,MIGRATION_DATABASE_PASSWORD:undefined}))
      .toThrow('MIGRATION_GATE_MIGRATION_DATABASE_PASSWORD_MISSING');
    expect(()=>loadRunnerConfig({...base,MIGRATION_DATABASE_PASSWORD:''}))
      .toThrow('MIGRATION_GATE_MIGRATION_DATABASE_PASSWORD_MISSING');
    expect(()=>loadRunnerConfig({...base,
      MIGRATION_DATABASE_URL:'postgresql://factact_migrator:embedded@127.0.0.1:5432/factact_staging'}))
      .toThrow('MIGRATION_GATE_DATABASE_URL_INVALID');
    expect(()=>loadRunnerConfig({...base,
      MIGRATION_DATABASE_URL:'postgresql://factact_migrator@127.0.0.1:5432/wrong_database'}))
      .toThrow('MIGRATION_GATE_TARGET_MISMATCH');
  });

  it('requires explicit apply inputs without weakening isolated or hosted scope',()=>{
    const config=loadRunnerConfig({...base,MIGRATION_MODE:'apply',MIGRATION_APPLY_APPROVED:'true',
      MIGRATION_APPROVAL_ID:'D3D-ISOLATED-20261206',MIGRATION_SECURITY_GATE:'ISOLATED_TEST_APPROVED'});
    expect(config.mode).toBe('apply');expect(config.applyApproved).toBe(true);
    expect(()=>loadRunnerConfig({...base,MIGRATION_ENVIRONMENT:'hosted',
      INSTANCE_CONNECTION_NAME:'pj-factact:asia-northeast1:factact-staging-pg17',
      MIGRATION_MANIFEST_PATH:'C:/tmp/alternate.json'}))
      .toThrow('MIGRATION_GATE_HOSTED_PATH_OVERRIDE');
    expect(loadRunnerConfig({...base,MIGRATION_CLI_TIMEOUT_MS:'1000'}).cliTimeoutMs).toBe(1000);
    expect(()=>loadRunnerConfig({...base,MIGRATION_CLI_TIMEOUT_MS:'999'}))
      .toThrow('MIGRATION_GATE_CLI_TIMEOUT_INVALID');
  });

  it('uses only fixed hosted paths and timeout while preserving isolated overrides',()=>{
    const config=loadRunnerConfig(hosted);
    expect(config.mode).toBe('preflight');
    expect(config.supabaseBin).toBe('/usr/local/bin/supabase');
    expect(config.cliTimeoutMs).toBe(900_000);
    for(const override of [
      {SUPABASE_BIN:'/usr/local/bin/supabase'},
      {MIGRATION_MANIFEST_PATH:'/tmp/manifest.json'},
      {MIGRATIONS_PATH:'/tmp/migrations'},
      {MIGRATION_ACL_LEDGER_PATH:'/tmp/acl-ledger.json'},
    ])expect(()=>loadRunnerConfig({...hosted,...override}))
      .toThrow('MIGRATION_GATE_HOSTED_PATH_OVERRIDE');
    expect(()=>loadRunnerConfig({...hosted,MIGRATION_CLI_TIMEOUT_MS:'900000'}))
      .toThrow('MIGRATION_GATE_HOSTED_TIMEOUT_OVERRIDE');

    const isolated=loadRunnerConfig({...base,SUPABASE_BIN:'/tmp/supabase',
      MIGRATION_MANIFEST_PATH:'/tmp/manifest.json',MIGRATIONS_PATH:'/tmp/migrations',
      MIGRATION_ACL_LEDGER_PATH:'/tmp/acl-ledger.json',MIGRATION_CLI_TIMEOUT_MS:'1000'});
    expect(isolated.supabaseBin).toBe('/tmp/supabase');
    expect(isolated.manifestPath).toBe('/tmp/manifest.json');
    expect(isolated.migrationsPath).toBe('/tmp/migrations');
    expect(isolated.aclLedgerPath).toBe('/tmp/acl-ledger.json');
    expect(isolated.cliTimeoutMs).toBe(1000);
  });

  it('accepts only the canonical manifest and rejects a self-consistent replacement',async()=>{
    const root=await mkdtemp(resolve(tmpdir(),'factact-manifest-'));directories.push(root);
    const migrations=resolve('supabase/migrations');
    const manifest=resolve(root,'manifest.json');
    const canonical=await readFile(resolve('scripts/cloud-sql-migration-manifest.json'),'utf8');
    const replacement=JSON.parse(canonical); replacement.applicationCommit='0'.repeat(40);
    await writeFile(manifest,JSON.stringify(replacement));
    await expect(verifyMigrationManifest(manifest,migrations))
      .rejects.toThrow('MIGRATION_GATE_MANIFEST_SELF_HASH_MISMATCH');
  });

  it('pins the exact executor and runtime ACL ledger',async()=>{
    const canonical=resolve('scripts/cloud-sql-migration-acl-ledger.json');
    const ledger=await readAclLedger(canonical);
    expect(ledger.executorFunctions).toHaveLength(49);
    expect(ledger.runtimeRpcSignatures).toHaveLength(27);
    expect(ledger.identityExecutor.functions).toHaveLength(10);
    expect(ledger.identityExecutor.runtimeExecute).toHaveLength(9);
    expect(ledger.identityExecutor.oidcExecute).toEqual([
      'factact_private.create_verified_session(text,uuid,uuid,text,text,text)',
    ]);
    expect(ledger.identityExecutor.policies).toHaveLength(2);
    expect(ledger.grantExecutor.functions).toHaveLength(4);
    expect(ledger.grantExecutor.runtimeExecute).toHaveLength(2);
    expect(ledger.grantExecutor.policies).toHaveLength(14);
    expect(ledger.setupExecutor.functions).toHaveLength(8);
    expect(ledger.setupExecutor.policies).toHaveLength(11);
    const root=await mkdtemp(resolve(tmpdir(),'factact-acl-ledger-'));directories.push(root);
    const changed=resolve(root,'ledger.json');
    await writeFile(changed,(await readFile(canonical,'utf8')).replace(
      'factact.affiliated_person_confirm_session','factact.changed_confirm_session'));
    await expect(readAclLedger(changed)).rejects.toThrow('MIGRATION_GATE_ACL_LEDGER_HASH_MISMATCH');
  });

  it('recognizes the exact empty, 77, 81 and 82 histories',async()=>{
    const versions=Array.from({length:82},(_,index)=>String(index+1).padStart(14,'0'));
    const database=(history:string[],residue={partial:false})=>{
      return {query:async(sql:string)=>{
        if(sql.includes('to_regclass'))return {rows:[{present:history.length>0}]};
        if(sql.includes('schema_migrations order'))return {rows:history.map(version=>({version}))};
        if(sql.includes(') partial'))return {rows:[residue]};
        if(sql.includes('from pg_namespace'))return {rows:[]};
        if(sql.includes('from pg_roles where'))return {rows:[]};
        if(sql.includes('select count(*)::integer count'))return {rows:[{count:0}]};
        return {rows:[residue]};
      }};
    };
    await expect(readDatabaseState(database([]) as never,versions))
      .resolves.toMatchObject({state:'EMPTY'});
    await expect(readDatabaseState(database(versions.slice(0,77)) as never,versions))
      .resolves.toMatchObject({state:'BASELINE_77'});
    await expect(readDatabaseState(database(versions) as never,versions))
      .resolves.toMatchObject({state:'INSTALLED_82'});
    await expect(readDatabaseState(database(versions.slice(0,81)) as never,versions))
      .resolves.toMatchObject({state:'BASELINE_81'});
    await expect(readDatabaseState(database(versions.slice(0,81),{partial:true}) as never,versions))
      .rejects.toThrow('MIGRATION_GATE_QUALIFICATION_PARTIAL_STATE');
    await expect(readDatabaseState(database(versions.slice(0,77),{partial:true}) as never,versions))
      .rejects.toThrow('MIGRATION_GATE_RECIPIENT_PARTIAL_STATE');
    const swapped=versions.slice(0,77);swapped[76]='99999999999999';
    await expect(readDatabaseState(database(swapped) as never,versions))
      .rejects.toThrow('MIGRATION_GATE_HISTORY_MISMATCH');
  });

  it('aborts on an unexpected hosted proxy exit and permits intentional cleanup after monitoring stops',async()=>{
    const failed=spawn(process.execPath,['-e','process.exit(17)']);
    const aborted=new AbortController();
    monitorProxy(failed,aborted);
    await new Promise<void>(ok=>failed.once('close',()=>ok()));
    expect(aborted.signal.aborted).toBe(true);
    expect((aborted.signal.reason as Error).message).toMatch(/^MIGRATION_GATE_PROXY_(EXITED|CLOSED):17:/u);

    const cleanup=spawn(process.execPath,['-e','setTimeout(()=>{},10000)']);
    const active=new AbortController();
    const stop=monitorProxy(cleanup,active);stop();cleanup.kill('SIGTERM');
    await new Promise<void>(ok=>cleanup.once('close',()=>ok()));
    expect(active.signal.aborted).toBe(false);
  });
});
