import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import type {Pool} from 'pg';
import {ids,testDatabase} from '../fixtures/database.js';
import {provisionHostedGrantApprover,verifyHostedGrantApproverTarget} from '../../scripts/hosted-grant-approver-bootstrap.js';

const subject='synthetic-hosted-grant-approver';
const approval={approvalId:'D3J2-SYNTHETIC-APPROVAL',tenantId:ids.tenant,operatorId:ids.operator,
  issuer:'https://accounts.google.com' as const,subject,approvedEmail:'yoshihisa.hagisaka@atlib.jp' as const};
const now=Date.parse('2026-12-12T00:05:00Z');
const proof={issuer:approval.issuer,subject,verifiedEmail:approval.approvedEmail,
  verifiedAt:'2026-12-12T00:00:00Z'};
const hostedTarget={HOSTED_GCP_PROJECT_ID:'pj-factact',HOSTED_GCP_PROJECT_NUMBER:'778611433109',
  HOSTED_CLOUD_SQL_INSTANCE:'factact-staging-pg17',
  HOSTED_INSTANCE_CONNECTION_NAME:'pj-factact:asia-northeast1:factact-staging-pg17',
  HOSTED_DATABASE_NAME:'factact_staging'};
let db:Awaited<ReturnType<typeof testDatabase>>;

beforeAll(async()=>{db=await testDatabase({migrationAsNonSuperuser:true});},60_000);
beforeEach(async()=>{
  await db.reset();
  await db.admin.query('delete from factact_private.scoped_grant_approvers');
  await db.admin.query('update factact.tenants set name=$1 where id=$2',['atLIB',ids.tenant]);
  await db.admin.query('update factact.operators set email=$1 where tenant_id=$2 and id=$3',
    [approval.approvedEmail,ids.tenant,ids.operator]);
  await db.admin.query(`insert into factact_private.operator_identities
    (issuer,subject,tenant_id,operator_id,status,is_login_default)
    values($1,$2,$3,$4,'ACTIVE',true)`,[approval.issuer,subject,ids.tenant,ids.operator]);
});
afterAll(async()=>{await db?.close();},60_000);

describe('Hosted single Grant approver bootstrap candidate',()=>{
  it('creates exactly one approver and Audit and is exactly idempotent',async()=>{
    const protectedBefore=await db.admin.query(`select
      (select count(*)::int from factact.operators) operators,
      (select count(*)::int from factact.operator_roles) roles,
      (select count(*)::int from factact_private.operator_identities) identities,
      (select count(*)::int from factact.scoped_actor_grants) grants,
      (select count(*)::int from factact_private.scoped_grant_management_requests) requests`);
    await expect(provisionHostedGrantApprover(db.migrator,approval,proof,{now})).resolves.toBe('CREATED');
    await expect(provisionHostedGrantApprover(db.migrator,approval,proof,{now})).resolves.toBe('EXISTS');
    expect((await db.admin.query('select count(*)::int count from factact_private.scoped_grant_approvers')).rows[0]?.count).toBe(1);
    expect((await db.admin.query(`select count(*)::int count from factact.audit_events
      where event_type='SCOPED_GRANT_APPROVER_BOOTSTRAPPED'`)).rows[0]?.count).toBe(1);
    expect((await db.admin.query(`select count(*)::int count from pg_policies
      where policyname='hosted_grant_approver_bootstrap'`)).rows[0]?.count).toBe(0);
    expect((await db.admin.query('select count(*)::int count from factact.scoped_actor_grants')).rows[0]?.count).toBe(0);
    const protectedAfter=await db.admin.query(`select
      (select count(*)::int from factact.operators) operators,
      (select count(*)::int from factact.operator_roles) roles,
      (select count(*)::int from factact_private.operator_identities) identities,
      (select count(*)::int from factact.scoped_actor_grants) grants,
      (select count(*)::int from factact_private.scoped_grant_management_requests) requests`);
    expect(protectedAfter.rows).toEqual(protectedBefore.rows);
  });

  it('rejects stale or mismatched proof without changing registration',async()=>{
    await expect(provisionHostedGrantApprover(db.migrator,approval,{...proof,subject:'other'},{now}))
      .rejects.toThrow('does not match');
    await expect(provisionHostedGrantApprover(db.migrator,approval,
      {...proof,verifiedAt:'2026-12-11T23:00:00Z'},{now})).rejects.toThrow('Fresh verified');
    expect((await db.admin.query('select count(*)::int count from factact_private.scoped_grant_approvers')).rows[0]?.count).toBe(0);
  });

  it('rolls back approver, Audit and temporary policies on failure',async()=>{
    await expect(provisionHostedGrantApprover(db.migrator,approval,proof,{now,injectFailure:true})).rejects.toThrow();
    expect((await db.admin.query('select count(*)::int count from factact_private.scoped_grant_approvers')).rows[0]?.count).toBe(0);
    expect((await db.admin.query(`select count(*)::int count from factact.audit_events
      where event_type='SCOPED_GRANT_APPROVER_BOOTSTRAPPED'`)).rows[0]?.count).toBe(0);
    expect((await db.admin.query(`select count(*)::int count from pg_policies
      where policyname='hosted_grant_approver_bootstrap'`)).rows[0]?.count).toBe(0);
  });

  it('requires the fixed Hosted target, Migration 75 and the Migration Principal',async()=>{
    const acceptedTargetPool={query:async()=>({rows:[{database:'factact_staging',principal:'factact_migrator',
      server_version_num:170012,migrations:75,latest_migration:'20261212000100',force_rls:57,
      rolsuper:false,rolcreaterole:true,rolbypassrls:false}]})} as unknown as Pool;
    await expect(verifyHostedGrantApproverTarget(acceptedTargetPool,hostedTarget)).resolves.toBeUndefined();
    await expect(verifyHostedGrantApproverTarget(acceptedTargetPool,
      {...hostedTarget,HOSTED_DATABASE_NAME:'other'})).rejects.toThrow('target approval record mismatch');
    await expect(provisionHostedGrantApprover(db.runtime,approval,proof,{now}))
      .rejects.toThrow('Migration Principal');
    expect((await db.admin.query('select count(*)::int count from factact_private.scoped_grant_approvers'))
      .rows[0]?.count).toBe(0);
  });

  it('rejects an exact replay when the existing bootstrap Audit is not exact',async()=>{
    await expect(provisionHostedGrantApprover(db.migrator,approval,proof,{now})).resolves.toBe('CREATED');
    await db.admin.query(`update factact.audit_events set metadata_json='{}'::jsonb
      where event_type='SCOPED_GRANT_APPROVER_BOOTSTRAPPED'`);
    await expect(provisionHostedGrantApprover(db.migrator,approval,proof,{now}))
      .rejects.toThrow('administrative review');
    expect((await db.admin.query('select count(*)::int count from factact_private.scoped_grant_approvers'))
      .rows[0]?.count).toBe(1);
  });
});
