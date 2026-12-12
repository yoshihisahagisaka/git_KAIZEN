import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {bootstrapHostedSonixPrerequisites} from '../../scripts/hosted-sonix-synthetic-prerequisites.js';
import {ids,testDatabase} from '../fixtures/database.js';

const reception='d4b00000-0000-4000-8000-000000000401',partner='d4b00000-0000-4000-8000-000000000403';
const manifest={approvalId:'PO-D4B1-SYNTHETIC-PREREQUISITES',tenantId:ids.tenant,approvedByOperatorId:ids.operator,
 organizations:[
  {id:'d4b00000-0000-4000-8000-000000000101',name:'SONIX-D4B-CUSTOMER-A',kind:'CUSTOMER_A' as const},
  {id:'d4b00000-0000-4000-8000-000000000102',name:'SONIX-D4B-CUSTOMER-B',kind:'CUSTOMER_B' as const},
  {id:'d4b00000-0000-4000-8000-000000000103',name:'SONIX-D4B-PARTNER',kind:'PARTNER' as const}],
 people:[{id:'d4b00000-0000-4000-8000-000000000201',organizationId:'d4b00000-0000-4000-8000-000000000101',displayName:'SONIX D4B Caller A'},
  {id:'d4b00000-0000-4000-8000-000000000202',organizationId:'d4b00000-0000-4000-8000-000000000102',displayName:'SONIX D4B Caller B'}],
 service:{id:'d4b00000-0000-4000-8000-000000000301',organizationId:'d4b00000-0000-4000-8000-000000000101',name:'SONIX D4B Service'},
 contract:{id:'d4b00000-0000-4000-8000-000000000302',effectiveFrom:'2026-12-13T00:00:00.000Z'},
 recipients:[{id:'d4b00000-0000-4000-8000-000000000311',organizationId:'d4b00000-0000-4000-8000-000000000101'},
  {id:'d4b00000-0000-4000-8000-000000000312',organizationId:'d4b00000-0000-4000-8000-000000000102'}],
 receptionOperatorId:reception,partnerOperatorId:partner};
let db:Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async()=>{
 db=await testDatabase({migrationAsNonSuperuser:true});
 await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,status,is_login_default)
   values('https://accounts.google.com','synthetic-owner',$1,$2,'ACTIVE',false) on conflict do nothing`,[ids.tenant,ids.operator]);
 await db.admin.query(`insert into factact_private.scoped_grant_approvers(issuer,subject,approved_email,status)
   values('https://accounts.google.com','synthetic-owner','yoshihisa.hagisaka@atlib.jp','ACTIVE')`);
 for(const [id,portal] of [[reception,false],[partner,true]] as const)await db.admin.query(`insert into factact.operators
   (id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only) values($1,$2,$3,$3,'ACTIVE','SCOPED',$4)`,
   [id,ids.tenant,id+'@example.invalid',portal]);
},120_000);
afterAll(async()=>db?.close(),60_000);
describe('Hosted SONIX synthetic prerequisite bootstrap',()=>{
 it('atomically creates only the fixed prerequisite manifest and exact service request participants',async()=>{
  expect(await bootstrapHostedSonixPrerequisites(db.migrator,manifest)).toBe('CREATED');
  expect(await bootstrapHostedSonixPrerequisites(db.migrator,manifest)).toBe('EXISTS');
  expect((await db.admin.query('select count(*)::int n from factact.organizations where id=any($1::uuid[])',[manifest.organizations.map(x=>x.id)])).rows[0].n).toBe(3);
  expect((await db.admin.query('select party_role,can_create,can_read,can_respond,enabled from factact.service_request_participants where service_id=$1 order by party_role',[manifest.service.id])).rows)
   .toEqual([{party_role:'PARTNER',can_create:true,can_read:true,can_respond:true,enabled:true},{party_role:'PROVIDER',can_create:true,can_read:true,can_respond:true,enabled:true}]);
  expect((await db.admin.query(`select count(*)::int n from pg_policies where policyname='hosted_sonix_synthetic_prerequisites'`)).rows[0].n).toBe(0);
 });
 it('rejects a changed or partial manifest without overwriting existing data',async()=>{
  await expect(bootstrapHostedSonixPrerequisites(db.migrator,{...manifest,service:{...manifest.service,name:'changed'}})).rejects.toThrow('partial or different');
  expect((await db.admin.query('select name from factact.services where id=$1',[manifest.service.id])).rows[0].name).toBe(manifest.service.name);
 });
 it('rolls back every prerequisite and temporary policy on an injected failure',async()=>{
  await db.admin.query('delete from factact.audit_events where event_type=\'HOSTED_SONIX_SYNTHETIC_PREREQUISITES_BOOTSTRAPPED\'');
  await db.admin.query('delete from factact.service_request_participants where service_id=$1',[manifest.service.id]);
  await db.admin.query('delete from factact.service_request_channels where service_id=$1',[manifest.service.id]);
  await db.admin.query('delete from factact.service_recipients where service_id=$1',[manifest.service.id]);
  await db.admin.query('delete from factact.contract_profiles where id=$1',[manifest.contract.id]);
  await db.admin.query('delete from factact.services where id=$1',[manifest.service.id]);
  await db.admin.query('delete from factact.people where id=any($1::uuid[])',[manifest.people.map(x=>x.id)]);
  await db.admin.query('delete from factact.organizations where id=any($1::uuid[])',[manifest.organizations.map(x=>x.id)]);
  await expect(bootstrapHostedSonixPrerequisites(db.migrator,manifest,{injectFailure:true})).rejects.toThrow();
  expect((await db.admin.query('select 1 from factact.services where id=$1',[manifest.service.id])).rowCount).toBe(0);
  expect((await db.admin.query(`select 1 from pg_policies where policyname='hosted_sonix_synthetic_prerequisites'`)).rowCount).toBe(0);
 });
});
