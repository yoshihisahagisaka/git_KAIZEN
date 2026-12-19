import {randomUUID,generateKeyPairSync} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import request from 'supertest';
import pino from 'pino';
import {ids,testDatabase} from '../fixtures/database.js';
import {PgIdentityStore} from '../../apps/web/src/server/persistence/identity-store.js';
import {PgScopedGrantManager} from '../../apps/web/src/server/persistence/scoped-grant-manager.js';
import {PgScopedAccessReader} from '../../apps/web/src/server/persistence/scoped-access-reader.js';
import {PgSupportUnitOfWork} from '../../apps/web/src/server/persistence/support-repository.js';
import {PgJoinRepository} from '../../apps/web/src/server/persistence/join-repository.js';
import {withTenant} from '../../apps/web/src/server/persistence/database.js';
import {SupportCommands} from '../../packages/application/src/support-commands.js';
import {SupportQueries} from '../../packages/application/src/support-queries.js';
import {evaluatePc} from '../../packages/domain/src/join.js';
import {tokenHash} from '../../apps/web/src/server/auth/pkce.js';
import {createApp} from '../../apps/web/src/server/app.js';
import {bootstrapHostedSonixPrerequisitesPhaseA,bootstrapHostedSonixPrerequisitesPhaseB,bootstrapHostedSonixPrerequisitesPhaseBR5,readbackHostedSonixPrerequisitesPhaseBR5,r5PhaseBApproval,type HostedSonixPrerequisiteManifest} from '../../scripts/hosted-sonix-synthetic-prerequisites.js';
import {correctD4B3Contract} from '../../scripts/d4b3r5-contract-correction.js';
import {readD4B3R5BrowserGate} from '../../scripts/d4b3r5-browser-readback.js';
import {newContract,oldContract,sonixSyntheticContract} from '../../scripts/d4b3r5-contract-config.js';
import {buildD4B3GrantPlan,d4b3Ids} from '../../scripts/d4b3-grant-plan.js';
import {buildD4B3R5GrantPlan,buildD4B3R5IsolationResumePlan,openR02Handoff} from '../../scripts/d4b3r5-grant-plan.js';
const id=(suffix:string)=>`d4b00000-0000-4000-8000-00000000${suffix}`;
const service=d4b3Ids.service,reception=d4b3Ids.reception;
const issuer='https://accounts.google.com';
const ownerSubject='synthetic-r5-owner',receptionSubject='synthetic-r5-reception';
const ownerToken='r5-synthetic-owner-session';let receptionToken='r5-synthetic-reception-session';
const config={nodeEnv:'test' as const,port:8080,origin:'http://localhost:5173',databaseUrl:'postgresql://test',oidcSessionDatabaseUrl:'postgresql://test-oidc',databaseSsl:false,issuer:issuer as 'https://accounts.google.com',clientId:'test',clientSecret:'test',redirectUri:'http://localhost:5173/auth/callback'};
const clock=()=>new Date().toISOString();
const legacy={support:{enabled:true,executeRoles:['OPERATOR']},syntheticAcceptance:'D4-B'};
let db:Awaited<ReturnType<typeof testDatabase>>,app:ReturnType<typeof createApp>;
let manifest:HostedSonixPrerequisiteManifest;
const auth=(who:'owner'|'reception')=>`factact_session=${who==='owner'?ownerToken:receptionToken}`;
const post=(who:'owner'|'reception',path:string,body:object)=>request(app).post(path).set('Cookie',auth(who)).set('Origin',config.origin).set('x-csrf-token',who==='owner'?'owner-csrf':'reception-csrf').send(body);
const get=(path:string)=>request(app).get(path).set('Cookie',auth('reception'));
const window=()=>[new Date(Date.now()-60_000).toISOString(),new Date(Date.now()+3_600_000).toISOString()] as const;
const intake=(suffix:'A'|'B',requestId:string)=>({requestId,serviceId:service,symptom:`D4-B3 synthetic inquiry ${suffix} (not a real customer case)`,caller:{kind:'EXISTING',personId:id(suffix==='A'?'0201':'0202')},decision:'REQUIRED',reason:`D4-B3 synthetic ${suffix}: human determined assistance required`});
const beneficiary=(suffix:'A'|'B',requestId:string)=>({requestId,serviceId:service,expectedRevision:0,kind:'CONFIRMED',organizationId:id(suffix==='A'?'0101':'0102'),reason:`D4-B3 synthetic ${suffix}: human confirmed beneficiary`,humanConfirmed:true});
async function count(table:'support_events'|'work'|'scoped_actor_grants'|'service_request_channels'){
 return (await db.admin.query<{n:number}>(`select count(*)::int n from factact.${table} where service_id=$1`,[service])).rows[0]!.n;
}
async function rows(){return (await db.admin.query(`select id,version,status,effective_from,effective_to,configuration_json from factact.contract_profiles where service_id=$1 order by version`,[service])).rows;}
async function noPolicy(){expect((await db.admin.query("select 1 from pg_policies where policyname in ('hosted_d4b3r5_contract_correction','hosted_d4b3r5_browser_readback')")).rowCount).toBe(0);}
beforeAll(async()=>{
 db=await testDatabase({migrationAsNonSuperuser:true});
 await db.admin.query("update factact.tenants set name='atLIB' where id=$1",[ids.tenant]);
 await db.admin.query("update factact.operators set read_authority_mode='SCOPED' where id=$1",[ids.operator]);
 await db.admin.query("update factact_private.operator_identities set is_login_default=false where tenant_id=$1 and operator_id=$2",[ids.tenant,ids.operator]);
 await db.admin.query(`insert into factact.operators(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only) values($1,$2,'test@atlib.jp','Synthetic Reception','ACTIVE','SCOPED',false)`,[reception,ids.tenant]);
 await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,status,is_login_default) values($1,$2,$3,$4,'ACTIVE',true),($1,$5,$3,$6,'ACTIVE',true)`,[issuer,ownerSubject,ids.tenant,ids.operator,receptionSubject,reception]);
 await db.admin.query(`insert into factact_private.scoped_grant_approvers(issuer,subject,approved_email,status) values($1,$2,'yoshihisa.hagisaka@atlib.jp','ACTIVE')`,[issuer,ownerSubject]);
 manifest={phaseAApprovalId:'PO-D4B3-PHASE-A-20261213',phaseBApprovalId:'PO-D4B2-SYNTHETIC-PHASE-B',tenantId:ids.tenant,approvedByOperatorId:ids.operator,receptionOperatorId:reception,partnerOperatorId:id('0403'),
  organizations:[{id:id('0101'),name:'SONIX-D4B-CUSTOMER-A',kind:'CUSTOMER_A'},{id:id('0102'),name:'SONIX-D4B-CUSTOMER-B',kind:'CUSTOMER_B'},{id:id('0103'),name:'SONIX-D4B-PARTNER',kind:'PARTNER'},{id:id('0104'),name:'SONIX-D4B-PROVIDER',kind:'PROVIDER'}],
  people:[{id:id('0201'),organizationId:id('0101'),displayName:'SONIX D4B Caller A'},{id:id('0202'),organizationId:id('0102'),displayName:'SONIX D4B Caller B'}],service:{id:service,organizationId:id('0103'),name:'SONIX D4B Service'},contract:{id:oldContract,effectiveFrom:new Date(Date.now()-86_400_000).toISOString()},recipients:[{id:id('0311'),organizationId:id('0101')},{id:id('0312'),organizationId:id('0102')}]};
 expect(await bootstrapHostedSonixPrerequisitesPhaseA(db.migrator,manifest)).toBe('CREATED');
 // First prove corrected fresh Phase A is accepted by the real repository parser.
 expect((await withTenant(db.runtime,ids.tenant,c=>new PgJoinRepository(c,ids.tenant).effectiveContracts(service,clock()),true))[0]?.configurationJson).toEqual(sonixSyntheticContract());
 // Reproduce historical R4, in disposable test DB only. Hosted v1 is never overwritten.
 await db.admin.query('update factact.contract_profiles set configuration_json=$2 where id=$1',[oldContract,legacy]);
 const store=new PgIdentityStore(db.runtime,db.oidc);
 await store.createVerifiedSession(tokenHash(ownerToken),{tenantId:ids.tenant,operatorId:ids.operator},'owner-csrf',{issuer,subject:ownerSubject});
 await store.createVerifiedSession(tokenHash(receptionToken),{tenantId:ids.tenant,operatorId:reception},'reception-csrf',{issuer,subject:receptionSubject});
 const uow=new PgSupportUnitOfWork(db.runtime),reader=new PgScopedAccessReader(db.runtime,{now:clock});
 app=createApp(config,store,{authorizationUrl:()=>'',verifyCallback:async()=>({issuer,subject:receptionSubject})},pino({level:'silent'}),undefined,{commands:new SupportCommands(uow,{id:randomUUID,now:clock},reader),queries:new SupportQueries(uow)},undefined,reader,new PgScopedGrantManager(db.runtime));
},120_000);
afterAll(async()=>{await db?.close();},60_000);
describe('R5 exact historical failure -> version correction -> real SUPPORT API',()=>{
 it('reproduces R4, preserves history, validates rollback and reopens only through corrected contract and new Grants',async()=>{
  const old=buildD4B3GrantPlan(...window());
  for(const g of old.preparation)await post('owner','/api/admin/scoped-grants',g).expect(200);
  const failure=await post('reception','/api/scoped/support-intake/existing-caller',intake('A',id('0741'))).expect(409);
  expect(failure.body.error.code).toBe('INVALID_CONTRACT_CONFIGURATION');expect(await count('support_events')).toBe(0);expect(await count('work')).toBe(0);
  for(const r of old.revocations.preparation)await post('owner',`/api/admin/scoped-grants/${r.grantId}/revoke`,r.payload).expect(200);
  // One injected transaction failure proves old v1 and audit remain intact.
  const prior=await rows();expect(await correctD4B3Contract(db.migrator,'preflight')).toBe('READY_V1');expect(await rows()).toEqual(prior);await noPolicy();await expect(correctD4B3Contract(db.migrator,'apply',{injectFailure:true})).rejects.toThrow();expect(await rows()).toEqual(prior);await noPolicy();
  expect(await correctD4B3Contract(db.migrator,'apply')).toBe('CREATED_V2');
  expect(await correctD4B3Contract(db.migrator,'readback')).toBe('READBACK_V2');await noPolicy();
  const corrected=await rows();expect(corrected).toHaveLength(2);expect(corrected[0]).toMatchObject({id:oldContract,version:1,status:'INACTIVE',configuration_json:legacy});expect(corrected[1]).toMatchObject({id:newContract,version:2,status:'ACTIVE',configuration_json:sonixSyntheticContract()});expect(corrected[0]!.effective_to).toEqual(corrected[1]!.effective_from);
  await expect(correctD4B3Contract(db.migrator,'apply')).rejects.toThrow('NOT_EXACT_R4_BASELINE');await noPolicy();
  expect(evaluatePc(sonixSyntheticContract().requirements.COMPANY_PC,null).result).toBe('NOT_APPLICABLE');
  const plan=buildD4B3R5GrantPlan(...window());
  expect(plan.preparation.map(x=>x.requestId)).toEqual(['0811','0812','0813'].map(id));expect(plan.isolation.contractProfileId).toBe(newContract);
  // Old request identity cannot become a new Grant; changed payload must conflict.
  await post('owner','/api/admin/scoped-grants',{...plan.preparation[0],requestId:old.preparation[0].requestId}).expect(409);
  for(const g of plan.preparation)await post('owner','/api/admin/scoped-grants',g).expect(200);
  const works:Record<string,{eventId:string;workId:string}>={};
  for(const k of ['A','B'] as const){
   const received=await post('reception','/api/scoped/support-intake/existing-caller',intake(k,id(k==='A'?'0841':'0843'))).expect(201);const w=received.body.data as {eventId:string;workId:string};works[k]=w;
   const path=`/api/scoped/support-intake/events/${w.eventId}/beneficiary`;
   const before=await get(`${path}?serviceId=${service}`).expect(200);expect(before.body.data).toMatchObject({beneficiaryRevision:0,beneficiaryKind:null,canConfirm:true});
   await post('reception',path,beneficiary(k,id(k==='A'?'0842':'0844'))).expect(200);
   const after=await get(`${path}?serviceId=${service}`).expect(200);expect(after.body.data).toMatchObject({beneficiaryRevision:1,beneficiaryKind:'CONFIRMED'});
  }
  expect(await count('support_events')).toBe(2);expect(await count('work')).toBe(2);
  expect((await db.admin.query('select distinct contract_profile_id from factact.work where service_id=$1',[service])).rows).toEqual([{contract_profile_id:newContract}]);
  const from=plan.isolation.effectiveFrom,until=plan.isolation.effectiveUntil!;
  expect(await readD4B3R5BrowserGate(db.migrator,'work',from,until)).toBe('BROWSER_WORK_READY');await noPolicy();
  await expect(readD4B3R5BrowserGate(db.migrator,'prep-revoked',from,until)).rejects.toThrow('GRANT_SCOPE_OR_STATE_MISMATCH');await noPolicy();
  for(const r of plan.revocations.preparation)await post('owner',`/api/admin/scoped-grants/${r.grantId}/revoke`,r.payload).expect(200);
  expect((await db.admin.query("select 1 from factact.scoped_actor_grants where service_id=$1 and status='ACTIVE'",[service])).rowCount).toBe(0);
  expect(await readD4B3R5BrowserGate(db.migrator,'prep-revoked',from,until)).toBe('BROWSER_PREP_REVOKED');await noPolicy();
  const issued=await post('owner','/api/admin/scoped-grants',plan.isolation).expect(200);expect(issued.body.data.grantId).toBe(plan.isolation.requestId);
  await post('owner','/api/admin/scoped-grants',plan.isolation).expect(200);
  await post('owner','/api/admin/scoped-grants',{...plan.isolation,reason:plan.isolation.reason+' [synthetic conflict probe]'}).expect(409);
  const a=await get(`/api/scoped/support-work/${works.A!.workId}`).expect(200);expect(a.body.data).toMatchObject({serviceId:service,contractProfileId:newContract,serviceRecipientId:id('0311'),canUpdate:false});
  await get(`/api/scoped/support-work/${works.B!.workId}`).expect(404);await get(`/api/scoped/support-work/${id('0899')}`).expect(404);
  const list=await get(`/api/scoped/support-work?serviceId=${service}&limit=20`).expect(200);expect(list.body.data.items.map((x:{workId:string})=>x.workId)).toEqual([works.A!.workId]);
  await post('reception',`/api/scoped/support-work/${works.B!.workId}/responses`,{requestId:id('0845'),expectedLifecycleRevision:0,expectedRecordRevision:0,responseText:'D4-B3 synthetic forbidden update probe',disposition:'INVESTIGATING',followUpAt:new Date(Date.now()+600_000).toISOString()}).expect(404);
  await post('owner',`/api/admin/scoped-grants/${plan.revocations.isolation.grantId}/revoke`,plan.revocations.isolation.payload).expect(200);
  await get(`/api/scoped/support-work/${works.A!.workId}`).expect(404);await get(`/api/scoped/support-work/${works.B!.workId}`).expect(404);
  await post('reception','/auth/logout',{}).expect(200);await get('/api/session').expect(401);await get(`/api/scoped/support-work/${works.A!.workId}`).expect(401);
  expect(await count('scoped_actor_grants')).toBe(7);expect(await count('service_request_channels')).toBe(0);
  expect((await db.admin.query("select 1 from factact.scoped_actor_grants where service_id=$1 and status='ACTIVE'",[service])).rowCount).toBe(0);
  expect((await db.admin.query('select 1 from factact_private.scoped_grant_management_requests where grant_id in (select id from factact.scoped_actor_grants where service_id=$1)',[service])).rowCount).toBe(14);
  expect((await db.admin.query("select 1 from factact.audit_events where aggregate_type='SCOPED_ACTOR_GRANT' and aggregate_id in (select id from factact.scoped_actor_grants where service_id=$1)",[service])).rowCount).toBe(28);
  expect((await db.admin.query("select 1 from factact.audit_events where aggregate_id=$1 and event_type='HOSTED_D4B3_SYNTHETIC_CONTRACT_CORRECTED'",[service])).rowCount).toBe(1);
  expect(await readD4B3R5BrowserGate(db.migrator,'final',from,until)).toBe('BROWSER_FINAL_PASS');await noPolicy();
  // Actual R5 safe final state -> R02 only. Existing Work and historical receipts unchanged.
  const resumed=buildD4B3R5IsolationResumePlan(...window());
  const rf=resumed.isolation.effectiveFrom,ru=resumed.isolation.effectiveUntil!;
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:4096,publicKeyEncoding:{type:'spki',format:'der'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
  const key=publicKey.toString('base64');
  const sealed=await readD4B3R5BrowserGate(db.migrator,'resume-prepare',rf,ru,key);
  expect(sealed.startsWith('BROWSER_ISOLATION_RESUME_READY SEALED=')).toBe(true);
  const h=openR02Handoff(sealed.split(' SEALED=')[1]!,privateKey,rf,ru);
  expect(h).toMatchObject({tenantId:ids.tenant,ownerId:ids.operator,workA:works.A!.workId,workB:works.B!.workId});
  expect(sealed.includes(works.A!.workId)).toBe(false);expect(sealed.includes(works.B!.workId)).toBe(false);
  expect(()=>openR02Handoff(sealed.split(' SEALED=')[1]!,privateKey,from,until+'Z')).toThrow();
  await noPolicy();
  expect(await count('scoped_actor_grants')).toBe(7);
  // New authenticated Reception Session, same existing operator, no new identity.
  receptionToken='r02-synthetic-reception-session';
  await new PgIdentityStore(db.runtime,db.oidc).createVerifiedSession(tokenHash(receptionToken),{tenantId:ids.tenant,operatorId:reception},'reception-csrf',{issuer,subject:receptionSubject});
  await post('owner','/api/admin/scoped-grants',resumed.isolation).expect(200);
  await expect(readD4B3R5BrowserGate(db.migrator,'resume-final',rf,ru)).rejects.toThrow();await noPolicy();
  const ra=await get(`/api/scoped/support-work/${h.workA}`).expect(200);
  expect(ra.body.data).toMatchObject({serviceId:service,contractProfileId:newContract,serviceRecipientId:id('0311'),canUpdate:false});
  await get(`/api/scoped/support-work/${h.workB}`).expect(404);await get(`/api/scoped/support-work/${id('0899')}`).expect(404);
  expect((await get(`/api/scoped/support-work?serviceId=${service}&limit=20`).expect(200)).body.data.items.map((x:{workId:string})=>x.workId)).toEqual([h.workA]);
  await post('reception',`/api/scoped/support-work/${h.workB}/responses`,{requestId:id('0845'),expectedLifecycleRevision:0,expectedRecordRevision:0,responseText:'D4-B3 synthetic forbidden update probe',disposition:'INVESTIGATING',followUpAt:new Date(Date.now()+600_000).toISOString()}).expect(404);
  await post('owner',`/api/admin/scoped-grants/${resumed.revocations.isolation.grantId}/revoke`,resumed.revocations.isolation.payload).expect(200);
  await get(`/api/scoped/support-work/${h.workA}`).expect(404);await get(`/api/scoped/support-work/${h.workB}`).expect(404);
  expect((await get(`/api/scoped/support-work?serviceId=${service}&limit=20`).expect(200)).body.data).toMatchObject({items:[],nextCursor:null});
  await post('reception','/auth/logout',{}).expect(200);await get('/api/session').expect(401);await get(`/api/scoped/support-work?serviceId=${service}&limit=20`).expect(401);
  expect(await count('scoped_actor_grants')).toBe(8);
  expect(await count('work')).toBe(2);expect(await count('support_events')).toBe(2);
  expect(await readD4B3R5BrowserGate(db.migrator,'resume-final',rf,ru)).toBe('BROWSER_ISOLATION_RESUME_FINAL_PASS');await noPolicy();

  await noPolicy();

  // R02 safe end state is retained. Only Phase B is new in this isolated acceptance.
  const phaseB={...manifest,phaseBApprovalId:r5PhaseBApproval};
  const historicalContracts=await rows();
  const originalAudit=(await db.admin.query(`select id,metadata_json from factact.audit_events
    where aggregate_id=$1 and event_type in ('HOSTED_SONIX_PREREQUISITES_PHASE_A_BOOTSTRAPPED','HOSTED_D4B3_SYNTHETIC_CONTRACT_CORRECTED') order by id`,[service])).rows;
  const noPhaseB=async()=>{
   expect(await count('service_request_channels')).toBe(0);
   expect((await db.admin.query('select 1 from factact.service_request_participants where service_id=$1',[service])).rowCount).toBe(0);
   expect((await db.admin.query("select 1 from factact.audit_events where aggregate_id=$1 and event_type='HOSTED_SONIX_PREREQUISITES_PHASE_B_BOOTSTRAPPED'",[service])).rowCount).toBe(0);
   expect((await db.admin.query("select 1 from pg_policies where policyname='hosted_sonix_prerequisites_phase_b'")).rowCount).toBe(0);
  };
  await expect(bootstrapHostedSonixPrerequisitesPhaseBR5(db.migrator,phaseB)).rejects.toThrow('Phase A, Reception and Partner');
  await noPhaseB();
  // Simulated registered portal-only Partner, in disposable PG only.
  await db.admin.query(`insert into factact.operators(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only)
    values($1,$2,'synthetic-partner@example.invalid','Synthetic Partner','ACTIVE','SCOPED',true)`,[phaseB.partnerOperatorId,ids.tenant]);
  await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,status,is_login_default)
    values($1,'synthetic-phase-b-partner',$2,$3,'ACTIVE',true)`,[issuer,ids.tenant,phaseB.partnerOperatorId]);
  await expect(bootstrapHostedSonixPrerequisitesPhaseB(db.migrator,phaseB)).rejects.toThrow('Phase A, Reception and Partner');
  await expect(bootstrapHostedSonixPrerequisitesPhaseBR5(db.migrator,{...phaseB,contract:{...phaseB.contract,id:newContract}})).rejects.toThrow('fixed manifest mismatch');
  await expect(bootstrapHostedSonixPrerequisitesPhaseBR5(db.migrator,{...phaseB,phaseBApprovalId:'wrong'})).rejects.toThrow('fixed manifest mismatch');
  await expect(readbackHostedSonixPrerequisitesPhaseBR5(db.migrator,phaseB)).rejects.toThrow('independent readback mismatch');
  await expect(bootstrapHostedSonixPrerequisitesPhaseBR5(db.migrator,phaseB,{injectFailure:true})).rejects.toThrow();
  await noPhaseB();
  // Original Phase A must match the historical audit and original v1 start.
  await expect(bootstrapHostedSonixPrerequisitesPhaseBR5(db.migrator,{...phaseB,phaseAApprovalId:'wrong'})).rejects.toThrow('Phase A, Reception and Partner');
  await expect(bootstrapHostedSonixPrerequisitesPhaseBR5(db.migrator,{...phaseB,contract:{...phaseB.contract,effectiveFrom:'2025-01-01T00:00:00.000Z'}})).rejects.toThrow('Phase A, Reception and Partner');
  await noPhaseB();
  expect(await bootstrapHostedSonixPrerequisitesPhaseBR5(db.migrator,phaseB)).toBe('CREATED');
  expect(await readbackHostedSonixPrerequisitesPhaseBR5(db.migrator,phaseB)).toBe('PHASE_B_R5_READBACK_PASS');
  expect(await bootstrapHostedSonixPrerequisitesPhaseBR5(db.migrator,phaseB)).toBe('EXISTS');
  expect((await db.admin.query('select contract_profile_id,provider_party_id,partner_party_id,enabled,teams_enabled from factact.service_request_channels where service_id=$1',[service])).rows)
   .toEqual([{contract_profile_id:newContract,provider_party_id:id('0104'),partner_party_id:id('0103'),enabled:true,teams_enabled:false}]);
  expect((await db.admin.query('select actor_operator_id,contract_profile_id,party_role,can_create,can_read,can_respond,enabled from factact.service_request_participants where service_id=$1 order by actor_operator_id',[service])).rows)
   .toEqual([{actor_operator_id:reception,contract_profile_id:newContract,party_role:'PROVIDER',can_create:true,can_read:true,can_respond:true,enabled:true},
    {actor_operator_id:phaseB.partnerOperatorId,contract_profile_id:newContract,party_role:'PARTNER',can_create:true,can_read:true,can_respond:true,enabled:true}]);
  // Independent readback must reject changed permissions without repairing them.
  await db.admin.query('update factact.service_request_participants set can_respond=false where service_id=$1 and actor_operator_id=$2',[service,phaseB.partnerOperatorId]);
  await expect(readbackHostedSonixPrerequisitesPhaseBR5(db.migrator,phaseB)).rejects.toThrow('independent readback mismatch');
  await db.admin.query('update factact.service_request_participants set can_respond=true where service_id=$1 and actor_operator_id=$2',[service,phaseB.partnerOperatorId]);
  expect(await readbackHostedSonixPrerequisitesPhaseBR5(db.migrator,phaseB)).toBe('PHASE_B_R5_READBACK_PASS');
  expect(await rows()).toEqual(historicalContracts);
  expect((await db.admin.query(`select id,metadata_json from factact.audit_events
    where aggregate_id=$1 and event_type in ('HOSTED_SONIX_PREREQUISITES_PHASE_A_BOOTSTRAPPED','HOSTED_D4B3_SYNTHETIC_CONTRACT_CORRECTED') order by id`,[service])).rows).toEqual(originalAudit);
  expect((await db.admin.query("select metadata_json from factact.audit_events where aggregate_id=$1 and event_type='HOSTED_SONIX_PREREQUISITES_PHASE_B_BOOTSTRAPPED'",[service])).rows)
   .toEqual([{metadata_json:{approvalId:r5PhaseBApproval,phase:'B',synthetic:true,serviceId:service,contractId:newContract,providerOrganizationId:id('0104'),partnerOrganizationId:id('0103'),
     participants:[{actorOperatorId:reception,partyRole:'PROVIDER',canCreate:true,canRead:true,canRespond:true},{actorOperatorId:phaseB.partnerOperatorId,partyRole:'PARTNER',canCreate:true,canRead:true,canRespond:true}]}}]);
  expect(await count('work')).toBe(2);expect(await count('support_events')).toBe(2);expect(await count('scoped_actor_grants')).toBe(8);
  expect((await db.admin.query("select 1 from factact.scoped_actor_grants where service_id=$1 and status='ACTIVE'",[service])).rowCount).toBe(0);
  expect((await db.admin.query('select 1 from factact_private.scoped_grant_management_requests where grant_id in (select id from factact.scoped_actor_grants where service_id=$1)',[service])).rowCount).toBe(16);
  expect((await db.admin.query("select 1 from factact.audit_events where aggregate_type='SCOPED_ACTOR_GRANT' and aggregate_id in (select id from factact.scoped_actor_grants where service_id=$1)",[service])).rowCount).toBe(32);
  expect((await db.admin.query("select 1 from pg_policies where policyname='hosted_sonix_prerequisites_phase_b'")).rowCount).toBe(0);
 },180_000);
});
