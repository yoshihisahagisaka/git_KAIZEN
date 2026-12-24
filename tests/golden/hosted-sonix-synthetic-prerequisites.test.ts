import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {bootstrapHostedSonixPrerequisitesPhaseA,bootstrapHostedSonixPrerequisitesPhaseB} from '../../scripts/hosted-sonix-synthetic-prerequisites.js';
import {ids,testDatabase} from '../fixtures/database.js';

const reception='d4b00000-0000-4000-8000-000000000401',partner='d4b00000-0000-4000-8000-000000000403';
const manifest={phaseAApprovalId:'PO-D4B2-SYNTHETIC-PHASE-A',phaseBApprovalId:'PO-D4B2-SYNTHETIC-PHASE-B',tenantId:ids.tenant,approvedByOperatorId:ids.operator,
 organizations:[
  {id:'d4b00000-0000-4000-8000-000000000101',name:'SONIX-D4B-CUSTOMER-A',kind:'CUSTOMER_A' as const},
  {id:'d4b00000-0000-4000-8000-000000000102',name:'SONIX-D4B-CUSTOMER-B',kind:'CUSTOMER_B' as const},
  {id:'d4b00000-0000-4000-8000-000000000103',name:'SONIX-D4B-PARTNER',kind:'PARTNER' as const},
  {id:'d4b00000-0000-4000-8000-000000000104',name:'SONIX-D4B-PROVIDER',kind:'PROVIDER' as const}],
 people:[{id:'d4b00000-0000-4000-8000-000000000201',organizationId:'d4b00000-0000-4000-8000-000000000101',displayName:'SONIX D4B Caller A'},
  {id:'d4b00000-0000-4000-8000-000000000202',organizationId:'d4b00000-0000-4000-8000-000000000102',displayName:'SONIX D4B Caller B'}],
 service:{id:'d4b00000-0000-4000-8000-000000000301',organizationId:'d4b00000-0000-4000-8000-000000000103',name:'SONIX D4B Service'},
 contract:{id:'d4b00000-0000-4000-8000-000000000302',effectiveFrom:'2026-12-13T00:00:00.000Z'},
 recipients:[{id:'d4b00000-0000-4000-8000-000000000311',organizationId:'d4b00000-0000-4000-8000-000000000101'},
  {id:'d4b00000-0000-4000-8000-000000000312',organizationId:'d4b00000-0000-4000-8000-000000000102'}],
 receptionOperatorId:reception,partnerOperatorId:partner};
const alternate={...manifest,phaseAApprovalId:'PO-D4B2-ROLLBACK-A',phaseBApprovalId:'PO-D4B2-ROLLBACK-B',
 organizations:manifest.organizations.map((x,index)=>({...x,id:`d4b10000-0000-4000-8000-00000000010${index+1}`})),
 people:manifest.people.map((x,index)=>({...x,id:`d4b10000-0000-4000-8000-00000000020${index+1}`,organizationId:`d4b10000-0000-4000-8000-00000000010${index+1}`})),
 service:{...manifest.service,id:'d4b10000-0000-4000-8000-000000000301',organizationId:'d4b10000-0000-4000-8000-000000000103'},
 contract:{...manifest.contract,id:'d4b10000-0000-4000-8000-000000000302'},
 recipients:manifest.recipients.map((x,index)=>({...x,id:`d4b10000-0000-4000-8000-00000000031${index+1}`,organizationId:`d4b10000-0000-4000-8000-00000000010${index+1}`}))};
let db:Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async()=>{
 db=await testDatabase({migrationAsNonSuperuser:true});
 await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,status,is_login_default)
   values('https://accounts.google.com','synthetic-owner',$1,$2,'ACTIVE',true) on conflict do nothing`,[ids.tenant,ids.operator]);
 await db.admin.query(`insert into factact_private.scoped_grant_approvers(issuer,subject,approved_email,status)
   values('https://accounts.google.com','synthetic-owner','yoshihisa.hagisaka@atlib.jp','ACTIVE')`);
 await db.admin.query(`insert into factact.operators(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only)
   values($1,$2,$3,$3,'ACTIVE','SCOPED',false)`,[reception,ids.tenant,reception+'@example.invalid']);
},120_000);
afterAll(async()=>db?.close(),60_000);

describe('Hosted SONIX synthetic prerequisite bootstrap phases',()=>{
 it('allows Reception-only Phase A, rejects Phase B until Partner exists, then creates exact Phase B',async()=>{
  expect(await bootstrapHostedSonixPrerequisitesPhaseA(db.migrator,manifest)).toBe('CREATED');
  expect(await bootstrapHostedSonixPrerequisitesPhaseA(db.migrator,manifest)).toBe('EXISTS');
  expect((await db.admin.query('select 1 from factact.operators where id=$1',[partner])).rowCount).toBe(0);
  await expect(bootstrapHostedSonixPrerequisitesPhaseB(db.migrator,manifest)).rejects.toThrow('Phase A, Reception and Partner');
  await db.admin.query(`insert into factact.operators(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only)
    values($1,$2,$3,$3,'ACTIVE','SCOPED',true)`,[partner,ids.tenant,partner+'@example.invalid']);
  expect(await bootstrapHostedSonixPrerequisitesPhaseB(db.migrator,manifest)).toBe('CREATED');
  expect(await bootstrapHostedSonixPrerequisitesPhaseB(db.migrator,manifest)).toBe('EXISTS');
  expect((await db.admin.query('select provider_party_id,partner_party_id from factact.service_request_channels where service_id=$1',[manifest.service.id])).rows[0])
   .toEqual({provider_party_id:manifest.organizations[3]!.id,partner_party_id:manifest.organizations[2]!.id});
  expect((await db.admin.query('select actor_operator_id,party_role,can_create,can_read,can_respond,enabled from factact.service_request_participants where service_id=$1 order by actor_operator_id',[manifest.service.id])).rows)
   .toEqual([{actor_operator_id:reception,party_role:'PROVIDER',can_create:true,can_read:true,can_respond:true,enabled:true},
    {actor_operator_id:partner,party_role:'PARTNER',can_create:true,can_read:true,can_respond:true,enabled:true}]);
 });
 it('rejects an invalid manifest and participant differences without overwriting data',async()=>{
  await expect(bootstrapHostedSonixPrerequisitesPhaseA(db.migrator,{...manifest,service:{...manifest.service,organizationId:manifest.organizations[1]!.id}})).rejects.toThrow();
  await expect(bootstrapHostedSonixPrerequisitesPhaseA(db.migrator,{...manifest,
   people:manifest.people.map((x,index)=>index===0?{...x,organizationId:manifest.organizations[3]!.id}:x)})).rejects.toThrow();
  await expect(bootstrapHostedSonixPrerequisitesPhaseA(db.migrator,{...manifest,
   recipients:manifest.recipients.map((x,index)=>index===0?{...x,organizationId:manifest.organizations[2]!.id}:x)})).rejects.toThrow();
  await db.admin.query('update factact.service_request_participants set can_respond=false where service_id=$1 and actor_operator_id=$2',[manifest.service.id,partner]);
  await expect(bootstrapHostedSonixPrerequisitesPhaseB(db.migrator,manifest)).rejects.toThrow('partial or different');
  await db.admin.query('update factact.service_request_participants set can_respond=true where service_id=$1 and actor_operator_id=$2',[manifest.service.id,partner]);
 });
 it('rolls back each phase and removes its temporary policy',async()=>{
  await expect(bootstrapHostedSonixPrerequisitesPhaseA(db.migrator,alternate,{injectFailure:true})).rejects.toThrow();
  expect((await db.admin.query('select 1 from factact.services where id=$1',[alternate.service.id])).rowCount).toBe(0);
  expect((await db.admin.query("select 1 from pg_policies where policyname='hosted_sonix_prerequisites_phase_a'")).rowCount).toBe(0);
  expect(await bootstrapHostedSonixPrerequisitesPhaseA(db.migrator,alternate)).toBe('CREATED');
  await expect(bootstrapHostedSonixPrerequisitesPhaseB(db.migrator,alternate,{injectFailure:true})).rejects.toThrow();
  expect((await db.admin.query('select 1 from factact.service_request_channels where service_id=$1',[alternate.service.id])).rowCount).toBe(0);
  expect((await db.admin.query("select 1 from pg_policies where policyname='hosted_sonix_prerequisites_phase_b'")).rowCount).toBe(0);
 });
});
