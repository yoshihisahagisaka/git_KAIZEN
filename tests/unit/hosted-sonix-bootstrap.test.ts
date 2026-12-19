import {describe,expect,it} from 'vitest';
import migrationManifest from '../../scripts/cloud-sql-migration-manifest.json';
import {createHash} from 'node:crypto';
import {validateHostedSonixBootstrapEnvironment,verifyHostedSonixBootstrapTarget,verifyHostedSonixPrerequisiteManifest} from '../../scripts/hosted-sonix-bootstrap.js';

const env={HOSTED_GCP_PROJECT_ID:'pj-factact',HOSTED_GCP_PROJECT_NUMBER:'778611433109',
 HOSTED_CLOUD_SQL_INSTANCE:'factact-staging-pg17',HOSTED_INSTANCE_CONNECTION_NAME:'pj-factact:asia-northeast1:factact-staging-pg17',
 HOSTED_DATABASE_NAME:'factact_staging'};
const valid={database:'factact_staging',principal:'factact_migrator',server_version_num:170011,migrations:75,force_rls:57,
 rolsuper:false,rolinherit:false,rolcreaterole:true,rolbypassrls:false,
 migration_versions:migrationManifest.migrations.map(({file})=>file.split('_',1)[0])};

describe('D4-B Hosted bootstrap target gate',()=>{
 it('accepts only the fixed PostgreSQL 17 / Migration 75 / FORCE RLS 57 contract',async()=>{
  const pool={query:async()=>({rows:[valid]})};
  await expect(verifyHostedSonixBootstrapTarget(pool as never,env)).resolves.toBeUndefined();
 });
 it('fails closed for a target or database-contract mismatch',async()=>{
  const pool={query:async()=>({rows:[{...valid,migrations:74}]})};
  await expect(verifyHostedSonixBootstrapTarget(pool as never,env)).rejects.toThrow('database contract mismatch');
  await expect(verifyHostedSonixBootstrapTarget({query:async()=>({rows:[valid]})} as never,{...env,HOSTED_DATABASE_NAME:'other'}))
   .rejects.toThrow('target approval mismatch');
 });
 it('accepts only a credential-free fixed loopback Migration URL',()=>{
  expect(validateHostedSonixBootstrapEnvironment(env,'postgresql://factact_migrator@127.0.0.1:5432/factact_staging').hostname).toBe('127.0.0.1');
  for(const url of ['postgresql://factact_migrator@localhost:5432/factact_staging',
   'postgresql://factact_migrator@127.0.0.1:5432/other','postgresql://factact_runtime@127.0.0.1:5432/factact_staging',
   'postgresql://factact_migrator:secret@127.0.0.1:5432/factact_staging'])
   expect(()=>validateHostedSonixBootstrapEnvironment(env,url)).toThrow('credential-free fixed loopback');
 });
 it('requires the approved prerequisite manifest SHA-256 before parsing it',()=>{
  const raw='{"fixed":true}',sha=createHash('sha256').update(raw).digest('hex');
  expect(verifyHostedSonixPrerequisiteManifest(raw,sha)).toEqual({fixed:true});
  expect(()=>verifyHostedSonixPrerequisiteManifest(raw,undefined)).toThrow('SHA-256 mismatch');
  expect(()=>verifyHostedSonixPrerequisiteManifest(raw,sha.slice(0,-1)+(sha.endsWith('0')?'1':'0'))).toThrow('SHA-256 mismatch');
 });
});
