import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {bootstrapHostedInitialOperator} from '../../scripts/hosted-initial-operator-bootstrap.js';
import {testDatabase} from '../fixtures/database.js';

const now=Date.parse('2026-12-11T03:00:00Z');
const approval={
  approvalId:'PO-D3J-INITIAL-OPERATOR-001',
  tenantId:'a0000000-0000-4000-8000-000000000001',tenantName:'Synthetic Hosted Tenant',
  operatorId:'a0000000-0000-4000-8000-000000000002',operatorEmail:'synthetic-operator@example.invalid',
  operatorDisplayName:'Synthetic Hosted Operator',roles:['OPERATOR'] as const,
  readAuthorityMode:'SCOPED' as const,issuer:'https://accounts.google.com',subject:'synthetic-hosted-subject',
};
const proof={issuer:approval.issuer,subject:approval.subject,verifiedEmail:approval.operatorEmail,
  verifiedAt:new Date(now).toISOString()};
let db:Awaited<ReturnType<typeof testDatabase>>;
const run=(a:unknown=approval,p:unknown=proof,injectFailure=false)=>
  bootstrapHostedInitialOperator(db.migrator,a,p,{now,injectFailure});
const count=async(table:string)=>Number((await db.admin.query(`select count(*)::int n from ${table}`)).rows[0].n);

beforeAll(async()=>{db=await testDatabase({migrationAsNonSuperuser:true,skipSeed:true});},120_000);
afterAll(async()=>{await db?.close();},60_000);

describe('Hosted initial Operator bootstrap',()=>{
  it('atomically creates only the approved SCOPED Operator binding, roles and Audit',async()=>{
    expect(await run()).toBe('CREATED');
    expect((await db.admin.query('select name,status from factact.tenants where id=$1',[approval.tenantId])).rows)
      .toEqual([{name:approval.tenantName,status:'ACTIVE'}]);
    expect((await db.admin.query(`select email,display_name,status,read_authority_mode,request_portal_only
      from factact.operators where id=$1`,[approval.operatorId])).rows).toEqual([{
        email:approval.operatorEmail,display_name:approval.operatorDisplayName,status:'ACTIVE',
        read_authority_mode:'SCOPED',request_portal_only:false,
      }]);
    expect((await db.admin.query('select role from factact.operator_roles where operator_id=$1',[approval.operatorId])).rows)
      .toEqual([{role:'OPERATOR'}]);
    expect((await db.admin.query(`select status,is_login_default from factact_private.operator_identities
      where subject=$1`,[approval.subject])).rows).toEqual([{status:'ACTIVE',is_login_default:true}]);
    expect(await count('factact_private.scoped_grant_approvers')).toBe(0);
    expect(await count('factact.scoped_actor_grants')).toBe(0);
    expect((await db.admin.query(`select count(*)::int n from factact.audit_events
      where event_type='HOSTED_INITIAL_OPERATOR_BOOTSTRAPPED'`)).rows[0].n).toBe(1);
    expect((await db.admin.query(`select count(*)::int n from pg_policies
      where policyname='hosted_initial_operator_bootstrap'`)).rows[0].n).toBe(0);
  });
  it('returns EXISTS for the exact approved registration without duplicate rows',async()=>{
    const before=await count('factact.audit_events');
    expect(await run()).toBe('EXISTS');
    expect(await count('factact.audit_events')).toBe(before);
  });
  it('rejects changed approval, stale proof and a non-Migration Principal',async()=>{
    await expect(run({...approval,roles:['ADMIN']})).rejects.toThrow('partial or different');
    await expect(run(approval,{...proof,verifiedAt:new Date(now-700_000).toISOString()})).rejects.toThrow('Fresh');
    await expect(run(approval,{...proof,verifiedEmail:'different@example.invalid'})).rejects.toThrow('email');
    await expect(run(approval,{issuer:proof.issuer,subject:proof.subject,
      verifiedAt:proof.verifiedAt})).rejects.toThrow();
    await expect(bootstrapHostedInitialOperator(db.runtime,approval,proof,{now})).rejects.toThrow('Migration Principal');
  });
  it('rejects changed Audit content and an additional identity instead of accepting a partial no-op',async()=>{
    await db.admin.query(`update factact.audit_events set metadata_json=metadata_json||'{"roles":["ADMIN"]}'::jsonb
      where event_type='HOSTED_INITIAL_OPERATOR_BOOTSTRAPPED'`);
    await expect(run()).rejects.toThrow('partial or different');
    await db.admin.query(`update factact.audit_events set metadata_json=metadata_json||'{"roles":["OPERATOR"]}'::jsonb
      where event_type='HOSTED_INITIAL_OPERATOR_BOOTSTRAPPED'`);
    const extraTenant='c0000000-0000-4000-8000-000000000001';
    const extraOperator='c0000000-0000-4000-8000-000000000002';
    await db.admin.query(`insert into factact.tenants(id,name,status) values($1,'Synthetic extra','ACTIVE')`,
      [extraTenant]);
    await db.admin.query(`insert into factact.operators
      (id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only)
      values($1,$2,'extra@example.invalid','Synthetic extra','ACTIVE','SCOPED',false)`,
      [extraOperator,extraTenant]);
    await db.admin.query(`insert into factact_private.operator_identities
      (issuer,subject,tenant_id,operator_id,status,is_login_default)
      values($1,$2,$3,$4,'ACTIVE',false)`,
      [approval.issuer,approval.subject,extraTenant,extraOperator]);
    await expect(run()).rejects.toThrow('partial or different');
  });
  it('rolls back Tenant, Operator, Identity, Audit and temporary policies on failure',async()=>{
    const another={...approval,approvalId:'PO-D3J-ROLLBACK',tenantId:'b0000000-0000-4000-8000-000000000001',
      operatorId:'b0000000-0000-4000-8000-000000000002',subject:'synthetic-rollback-subject'};
    const anotherProof={...proof,subject:another.subject};
    await expect(run(another,anotherProof,true)).rejects.toThrow();
    expect((await db.admin.query('select 1 from factact.tenants where id=$1',[another.tenantId])).rowCount).toBe(0);
    expect((await db.admin.query('select 1 from factact_private.operator_identities where subject=$1',[another.subject])).rowCount).toBe(0);
    expect((await db.admin.query(`select 1 from pg_policies where policyname='hosted_initial_operator_bootstrap'`)).rowCount).toBe(0);
  });
});
