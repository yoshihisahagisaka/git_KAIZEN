import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {ids,testDatabase} from '../fixtures/database.js';
import {provisionHostedGrantApprover} from '../../scripts/hosted-grant-approver-bootstrap.js';

const subject='synthetic-hosted-grant-approver';
const approval={approvalId:'D3J2-SYNTHETIC-APPROVAL',tenantId:ids.tenant,operatorId:ids.operator,
  issuer:'https://accounts.google.com' as const,subject,approvedEmail:'yoshihisa.hagisaka@atlib.jp' as const};
const now=Date.parse('2026-12-12T00:05:00Z');
const proof={issuer:approval.issuer,subject,verifiedEmail:approval.approvedEmail,
  verifiedAt:'2026-12-12T00:00:00Z'};
let db:Awaited<ReturnType<typeof testDatabase>>;

beforeAll(async()=>{db=await testDatabase({migrationAsNonSuperuser:true});},60_000);
beforeEach(async()=>{
  await db.reset();
  await db.admin.query('delete from factact_private.scoped_grant_approvers');
  await db.admin.query(`insert into factact_private.operator_identities
    (issuer,subject,tenant_id,operator_id,status,is_login_default)
    values($1,$2,$3,$4,'ACTIVE',true)`,[approval.issuer,subject,ids.tenant,ids.operator]);
});
afterAll(async()=>{await db?.close();},60_000);

describe('Hosted single Grant approver bootstrap candidate',()=>{
  it('creates exactly one approver and Audit and is exactly idempotent',async()=>{
    await expect(provisionHostedGrantApprover(db.migrator,approval,proof,{now})).resolves.toBe('CREATED');
    await expect(provisionHostedGrantApprover(db.migrator,approval,proof,{now})).resolves.toBe('EXISTS');
    expect((await db.admin.query('select count(*)::int count from factact_private.scoped_grant_approvers')).rows[0]?.count).toBe(1);
    expect((await db.admin.query(`select count(*)::int count from factact.audit_events
      where event_type='SCOPED_GRANT_APPROVER_BOOTSTRAPPED'`)).rows[0]?.count).toBe(1);
    expect((await db.admin.query(`select count(*)::int count from pg_policies
      where policyname='hosted_grant_approver_bootstrap'`)).rows[0]?.count).toBe(0);
    expect((await db.admin.query('select count(*)::int count from factact.scoped_actor_grants')).rows[0]?.count).toBe(0);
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
});
