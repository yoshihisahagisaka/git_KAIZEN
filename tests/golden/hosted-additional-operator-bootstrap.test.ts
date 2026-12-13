import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {bootstrapHostedAdditionalOperator} from '../../scripts/hosted-additional-operator-bootstrap.js';
import {ids,testDatabase} from '../fixtures/database.js';

const now=Date.parse('2026-12-13T03:00:00Z'),operator='d4b00000-0000-4000-8000-000000000401';
const approval={approvalId:'PO-D4B1-RECEPTION',tenantId:ids.tenant,operatorId:operator,
 operatorEmail:'d4b-reception@example.invalid',operatorDisplayName:'SONIX D4B Reception',requestPortalOnly:false,
 readAuthorityMode:'SCOPED' as const,roles:[] as const,issuer:'https://accounts.google.com' as const,
 subject:'synthetic-d4b-reception',approvedByOperatorId:ids.operator};
const proof={issuer:approval.issuer,subject:approval.subject,verifiedEmail:approval.operatorEmail,verifiedAt:new Date(now).toISOString()};
let db:Awaited<ReturnType<typeof testDatabase>>;
const run=(a:unknown=approval,p:unknown=proof,fail=false)=>bootstrapHostedAdditionalOperator(db.migrator,a,p,{now,nowAfterLock:now,injectFailure:fail});
beforeAll(async()=>{
 db=await testDatabase({migrationAsNonSuperuser:true});
 await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,status,is_login_default)
   values('https://accounts.google.com','synthetic-owner',$1,$2,'ACTIVE',true) on conflict do nothing`,[ids.tenant,ids.operator]);
 await db.admin.query(`insert into factact_private.scoped_grant_approvers(issuer,subject,approved_email,status)
   values('https://accounts.google.com','synthetic-owner','yoshihisa.hagisaka@atlib.jp','ACTIVE')`,[]);
},120_000);
afterAll(async()=>db?.close(),60_000);
describe('Hosted additional Operator bootstrap',()=>{
 it('adds only a role-less SCOPED Operator to the existing Tenant and is idempotent',async()=>{
  expect(await run()).toBe('CREATED');expect(await run()).toBe('EXISTS');
  expect((await db.admin.query(`select read_authority_mode,request_portal_only,status from factact.operators where id=$1`,[operator])).rows)
   .toEqual([{read_authority_mode:'SCOPED',request_portal_only:false,status:'ACTIVE'}]);
  expect((await db.admin.query('select count(*)::int n from factact.operator_roles where operator_id=$1',[operator])).rows[0].n).toBe(0);
  expect((await db.admin.query(`select count(*)::int n from pg_policies where policyname='hosted_additional_operator_bootstrap'`)).rows[0].n).toBe(0);
 });
 it('supports the existing external responder portal-only contract without granting a Role',async()=>{
  const a={...approval,approvalId:'PO-D4B1-PARTNER',operatorId:'d4b00000-0000-4000-8000-000000000403',
   operatorEmail:'d4b-partner@example.invalid',subject:'synthetic-d4b-partner',requestPortalOnly:true};
  const p={...proof,subject:a.subject,verifiedEmail:a.operatorEmail};expect(await run(a,p)).toBe('CREATED');
  expect((await db.admin.query('select request_portal_only from factact.operators where id=$1',[a.operatorId])).rows[0].request_portal_only).toBe(true);
 });
 it('rejects stale/mismatched proof, existing differences, missing approver and rolls back atomically',async()=>{
  await expect(run({...approval,operatorDisplayName:'changed'})).rejects.toThrow('partial or different');
  await expect(run({...approval,operatorId:'d4b00000-0000-4000-8000-000000000404'},
   {...proof,verifiedAt:new Date(now-700_000).toISOString()})).rejects.toThrow('Fresh');
  await db.admin.query("update factact_private.scoped_grant_approvers set status='REVOKED',revoked_at=clock_timestamp()");
  const a={...approval,approvalId:'PO-D4B1-ROLLBACK',operatorId:'d4b00000-0000-4000-8000-000000000404',
   operatorEmail:'rollback@example.invalid',subject:'synthetic-d4b-rollback'};const p={...proof,subject:a.subject,verifiedEmail:a.operatorEmail};
  await expect(run(a,p)).rejects.toThrow('registered Product Owner');
  await db.admin.query("update factact_private.scoped_grant_approvers set status='ACTIVE',revoked_at=null");
  await expect(run(a,p,true)).rejects.toThrow();
  expect((await db.admin.query('select 1 from factact.operators where id=$1',[a.operatorId])).rowCount).toBe(0);
 });
 it('rechecks proof freshness after acquiring the advisory lock and writes nothing when it expired',async()=>{
  const a={...approval,approvalId:'PO-D4B2-LOCK-EXPIRY',operatorId:'d4b00000-0000-4000-8000-000000000405',
   operatorEmail:'lock-expiry@example.invalid',subject:'synthetic-d4b-lock-expiry'};
  const p={...proof,subject:a.subject,verifiedEmail:a.operatorEmail};
  await expect(bootstrapHostedAdditionalOperator(db.migrator,a,p,{now,nowAfterLock:now+700_000})).rejects.toThrow('Fresh');
  expect((await db.admin.query('select 1 from factact.operators where id=$1',[a.operatorId])).rowCount).toBe(0);
  expect((await db.admin.query("select 1 from pg_policies where policyname='hosted_additional_operator_bootstrap'")).rowCount).toBe(0);
 });
});
