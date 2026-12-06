import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {afterEach,describe,expect,it} from 'vitest';
import {loadRunnerConfig,verifyMigrationManifest} from '../../scripts/cloud-sql-migration-runner.js';

const base={
  MIGRATION_DATABASE_URL:'postgresql://factact_migrator@127.0.0.1:5432/factact_staging',
  MIGRATION_DATABASE_PASSWORD:'synthetic-secret',MIGRATION_TARGET_PROJECT:'pj-factact',
  MIGRATION_TARGET_INSTANCE:'factact-staging-pg17',INSTANCE_CONNECTION_NAME:'isolated',
  MIGRATION_APPLICATION_COMMIT:'d2ef290a4a186423fba85d5b7e06e7ff2ecec273',
  MIGRATION_APPLICATION_TREE:'b65b236389959524e92b3b6b46aa27f10f7ac19e',
  MIGRATION_ENVIRONMENT:'isolated',
};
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

  it('requires explicit apply inputs without weakening isolated or hosted scope',()=>{
    const config=loadRunnerConfig({...base,MIGRATION_MODE:'apply',MIGRATION_APPLY_APPROVED:'true',
      MIGRATION_APPROVAL_ID:'D3D-ISOLATED-20261206',MIGRATION_SECURITY_GATE:'ISOLATED_TEST_APPROVED'});
    expect(config.mode).toBe('apply');expect(config.applyApproved).toBe(true);
  });

  it('rejects a changed migration and an unexpected manifest file set',async()=>{
    const root=await mkdtemp(resolve(tmpdir(),'factact-manifest-'));directories.push(root);
    const migrations=resolve(root,'migrations');await mkdir(migrations);
    await writeFile(resolve(migrations,'20260101000000_one.sql'),'select 1;');
    const manifest=resolve(root,'manifest.json');
    await writeFile(manifest,JSON.stringify({applicationCommit:base.MIGRATION_APPLICATION_COMMIT,
      applicationTree:base.MIGRATION_APPLICATION_TREE,migrations:[]}));
    await expect(verifyMigrationManifest(manifest,migrations))
      .rejects.toThrow('MIGRATION_GATE_MANIFEST_METADATA_MISMATCH');
  });
});
