import {describe,expect,it} from 'vitest';
import {verifyHostedSonixBootstrapTarget} from '../../scripts/hosted-sonix-bootstrap.js';

const env={HOSTED_GCP_PROJECT_ID:'pj-factact',HOSTED_GCP_PROJECT_NUMBER:'778611433109',
 HOSTED_CLOUD_SQL_INSTANCE:'factact-staging-pg17',HOSTED_INSTANCE_CONNECTION_NAME:'pj-factact:asia-northeast1:factact-staging-pg17',
 HOSTED_DATABASE_NAME:'factact_staging'};
const valid={database:'factact_staging',principal:'factact_migrator',server_version_num:170011,migrations:75,force_rls:57,
 rolsuper:false,rolcreaterole:true,rolbypassrls:false};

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
});
