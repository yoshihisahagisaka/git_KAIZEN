import {randomUUID} from 'node:crypto';
import request from 'supertest';
import pino from 'pino';
import {createApp} from '../../apps/web/src/server/app.js';
import {PgScopedAccessReader} from '../../apps/web/src/server/persistence/scoped-access-reader.js';
import {beforeAll,beforeEach,afterAll,describe,expect,it} from 'vitest';
import {ids,testDatabase} from '../fixtures/database.js';
import {tokenHash} from '../../apps/web/src/server/auth/pkce.js';
import {PgIdentityStore} from '../../apps/web/src/server/persistence/identity-store.js';
import {PgJoinRepository} from '../../apps/web/src/server/persistence/join-repository.js';
import {withTenant} from '../../apps/web/src/server/persistence/database.js';

let db:Awaited<ReturnType<typeof testDatabase>>,identity:PgIdentityStore;
let recipient:string,proposerGrant:string;
const proposer=randomUUID(),reviewer=randomUUID(),person=randomUUID(),otherOrg=randomUUID(),otherPerson=randomUUID();
const issuer='https://accounts.google.com';
const pHash=tokenHash('contact-add-synthetic-proposer'),rHash=tokenHash('contact-add-synthetic-reviewer');
beforeAll(async()=>{db=await testDatabase();identity=new PgIdentityStore(db.runtime,db.oidc);},120_000);
afterAll(async()=>await db?.close(),60_000);
async function actor(id:string,hash:string,subject:string,ops:string[]){
 await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status) values($1,$2,$3,$4,'ACTIVE')",[id,ids.tenant,subject+'@example.invalid',subject]);
 await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,is_login_default) values($1,$2,$3,$4,true)`,[issuer,subject,ids.tenant,id]);
 await identity.createVerifiedSession(hash,{tenantId:ids.tenant,operatorId:id},'csrf',{issuer,subject});
 const g=randomUUID();
 await db.admin.query(`insert into factact.scoped_actor_grants
  (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,service_recipient_id,object_kind,operations,effective_from,issued_by_operator_id)
  values($1,$2,$3,$4,$5,'SERVICE_RECIPIENT',$6,'REGISTRY',$7,now()-interval '1 day',$8)`,
  [g,ids.tenant,id,ids.service,ids.contract,recipient,ops,ids.operator]);
 return g;
}
beforeEach(async()=>{
 await db.reset();
 recipient=await withTenant(db.runtime,ids.tenant,c=>new PgJoinRepository(c,ids.tenant).ensureOrganizationRecipient(randomUUID(),ids.service,ids.organization));
 await db.admin.query("insert into factact.organizations(id,tenant_id,name,status) values($1,$2,'Other synthetic','ACTIVE')",[otherOrg,ids.tenant]);
 for(const [id,org] of [[person,ids.organization],[otherPerson,otherOrg]])await db.admin.query(
  "insert into factact.people(id,tenant_id,organization_id,display_name,lifecycle_status) values($1,$2,$3,'Synthetic person','ACTIVE')",[id,ids.tenant,org]);
 proposerGrant=await actor(proposer,pHash,'contact-proposer',['READ','CREATE']);
 await actor(reviewer,rHash,'contact-reviewer',['READ','REVIEW','APPROVE']);
},60_000);
type Input={id?:string;org?:string;person?:string|null;phones?:string[];hash?:string;reason?:string};
async function propose(o:Input={}){
 const {rows}=await withTenant(db.runtime,ids.tenant,c=>c.query<{id:string}>(
  'select factact.contact_add_propose_session($1,$2,$3,$4,$5,$6::text[],$7,$8) id',
  [o.hash??pHash,o.id??randomUUID(),ids.service,o.org??ids.organization,o.person??null,o.phones??['03-0000-0000','+81 90 0000 0000'],'合成資料',o.reason??'電話番号追加']));
 return rows[0]!.id;
}
async function confirm(change:string,hash=rHash,summary='独立した資料確認'){
 const {rows}=await withTenant(db.runtime,ids.tenant,c=>c.query<{id:string}>(
  'select factact.contact_add_confirm_session($1,$2,$3) id',[hash,change,summary]));
 return rows[0]!.id;
}
describe('B2b typed Contact Point DB addition',()=>{
 it('adopts multiple numbers atomically for Organization and Person, allowing shared phone and preserving audit',async()=>{
  const input={id:randomUUID()};
  const first=await propose(input);
  expect(await propose(input)).toBe(first);
  await expect(propose({...input,reason:'変更'})).rejects.toMatchObject({code:'23505'});
  expect((await db.admin.query('select count(*)::int n from factact.contact_points')).rows[0].n).toBe(0);
  await expect(confirm(first,pHash)).rejects.toMatchObject({code:'42501'});
  expect(await confirm(first)).toBe(first);expect(await confirm(first)).toBe(first);
  const second=await propose({person});
  await confirm(second);
  expect((await db.admin.query('select organization_id,person_id,normalized_phone,verification_state,verified_at from factact.contact_points order by normalized_phone,person_id nulls first')).rows).toEqual([
   {organization_id:ids.organization,person_id:null,normalized_phone:'0300000000',verification_state:'UNVERIFIED',verified_at:null},
   {organization_id:null,person_id:person,normalized_phone:'0300000000',verification_state:'UNVERIFIED',verified_at:null},
   {organization_id:ids.organization,person_id:null,normalized_phone:'09000000000',verification_state:'UNVERIFIED',verified_at:null},
   {organization_id:null,person_id:person,normalized_phone:'09000000000',verification_state:'UNVERIFIED',verified_at:null},
  ]);
  expect((await db.admin.query("select count(*)::int n from factact.audit_events where event_type='CONTACT_ADD_COMMITTED'")).rows[0].n).toBe(2);
  expect((await db.admin.query('select count(*)::int n from factact.work')).rows[0].n).toBe(0);
  await expect(propose({phones:['03-0000-0000']})).rejects.toMatchObject({code:'40001'});
 });
 it('rejects invalid batch, foreign or inactive target, and unauthorized Session',async()=>{
  await expect(propose({phones:['03-0000-0000','+81 3 0000 0000']})).rejects.toMatchObject({code:'22023'});
  await expect(propose({phones:['03-0000-0000 ext 1']})).rejects.toMatchObject({code:'22023'});
  await expect(propose({person:ids.person})).rejects.toMatchObject({code:'42501'});
  await expect(propose({person:otherPerson})).rejects.toMatchObject({code:'42501'});
  await expect(propose({org:otherOrg})).rejects.toMatchObject({code:'42501'});
  await expect(propose({hash:rHash})).rejects.toMatchObject({code:'42501'});
  await expect(propose({hash:'invalid'})).rejects.toMatchObject({code:'42501'});
  expect((await db.admin.query('select count(*)::int n from factact.contact_point_add_requests')).rows[0].n).toBe(0);
 });
 it('rolls back an entire batch when another operation registers one number first',async()=>{
  const change=await propose();
  await db.admin.query(`insert into factact.contact_points(id,tenant_id,organization_id,display_phone,normalized_phone,source,observed_at,verification_state)
   values($1,$2,$3,'090-0000-0000','09000000000','synthetic competing source',now(),'UNVERIFIED')`,[randomUUID(),ids.tenant,ids.organization]);
  await expect(confirm(change)).rejects.toMatchObject({code:'23505'});
  expect((await db.admin.query('select status from factact.changes where id=$1',[change])).rows).toEqual([{status:'PROPOSED'}]);
  expect((await db.admin.query('select normalized_phone,source from factact.contact_points')).rows).toEqual([{normalized_phone:'09000000000',source:'synthetic competing source'}]);
  expect((await db.admin.query("select count(*)::int n from factact.audit_events where event_type in ('CONTACT_ADD_VERIFIED','CONTACT_ADD_COMMITTED')")).rows[0].n).toBe(0);
 });
 it('fails closed after proposer revocation and denies runtime direct source and Contact Point mutation',async()=>{
  const change=await propose();
  await db.admin.query(`update factact.scoped_actor_grants set status='REVOKED',revoked_at=now(),revoked_by_operator_id=$2,revocation_reason='synthetic' where id=$1`,[proposerGrant,ids.operator]);
  await expect(confirm(change)).rejects.toMatchObject({code:'42501'});
  await expect(db.runtime.query('select * from factact.contact_point_add_requests')).rejects.toMatchObject({code:'42501'});
  await expect(db.runtime.query("update factact.contact_points set verification_state='VERIFIED'")).rejects.toMatchObject({code:'42501'});
  expect((await withTenant(db.runtime,ids.tenant,c=>c.query('select id from factact.changes where id=$1',[change]))).rowCount).toBe(0);
  expect((await db.admin.query('select count(*)::int n from factact.contact_points')).rows[0].n).toBe(0);
 });
});

describe('B2b-2 Contact Point management HTTP boundary',()=>{
 it('lists only authorized organizations, submits an explicit Person batch and confirms through separate reviewer queue',async()=>{
  const config={nodeEnv:'test' as const,port:8080,origin:'http://localhost:5173',databaseUrl:'postgresql://test',
   oidcSessionDatabaseUrl:'postgresql://test-oidc',databaseSsl:false,issuer:'https://accounts.google.com' as const,
   clientId:'test',clientSecret:'test',redirectUri:'http://localhost:5173/auth/callback'};
  const app=createApp(config,identity,{authorizationUrl:()=>'',verifyCallback:async()=>({issuer,subject:'unused'})},
   pino({level:'silent'}),undefined,undefined,undefined,undefined,undefined,new PgScopedAccessReader(db.runtime));
  const base='/api/scoped/registry/contact-management',pToken='contact-add-synthetic-proposer',rToken='contact-add-synthetic-reviewer';
  const post=(path:string,token:string,body:object,csrf='csrf')=>request(app).post(base+path).set('Cookie','factact_session='+token)
   .set('Origin',config.origin).set('x-csrf-token',csrf).send(body);
  const queue=(token:string,mode:string,org=ids.organization)=>request(app).get(base+'/queue?serviceId='+ids.service+'&organizationId='+org+'&mode='+mode)
   .set('Cookie','factact_session='+token);
  await request(app).post(base+'/directory').send({q:''}).expect(401);
  await post('/directory',pToken,{q:''},'bad').expect(403);
  const directory=(await post('/directory',pToken,{q:''}).expect(200)).body.data;
  expect(directory.items).toEqual([expect.objectContaining({recipientId:recipient,organizationId:ids.organization,canPropose:true,canReview:false})]);
  const reviewDirectory=(await post('/directory',rToken,{q:''}).expect(200)).body.data;
  expect(reviewDirectory.items).toEqual([expect.objectContaining({recipientId:recipient,canPropose:false,canReview:true})]);
  expect((await post('/directory',pToken,{q:'Other synthetic'}).expect(200)).body.data.items).toEqual([]);
  await queue(pToken,'OWN',otherOrg).expect(404);
  const input={requestId:randomUUID(),serviceId:ids.service,owner:{kind:'PERSON',organizationId:ids.organization,personId:person},
   phones:['03-0000-0000','090-0000-0000'],sourceLabel:'合成資料',reason:'追加'};
  await post('/proposals',pToken,{...input,owner:{...input.owner,personId:otherPerson}}).expect(404);
  await post('/proposals',rToken,input).expect(404);
  await post('/proposals',pToken,{...input,actorId:proposer}).expect(400);
  await post('/proposals',pToken,{...input,phones:['03-0000-0000','+81 3 0000 0000']}).expect(400);
  const proposed=(await post('/proposals',pToken,input).expect(202)).body.data;
  expect((await post('/proposals',pToken,input).expect(202)).body.data).toEqual(proposed);
  expect((await queue(pToken,'OWN').expect(200)).body.data.items).toEqual([expect.objectContaining({changeId:proposed.changeId,status:'PROPOSED',personId:person})]);
  expect((await queue(pToken,'REVIEW').expect(200)).body.data.items).toEqual([]);
  expect((await queue(rToken,'REVIEW').expect(200)).body.data.items).toEqual([expect.objectContaining({changeId:proposed.changeId,numbers:[{displayPhone:'03-0000-0000',normalizedPhone:'0300000000'},{displayPhone:'090-0000-0000',normalizedPhone:'09000000000'}]})]);
  const review={attestation:'REVIEWED_CONTACT_SOURCE_V1',summary:'独立確認'};
  await post('/changes/'+proposed.changeId+'/confirm',pToken,review).expect(404);
  await post('/changes/'+proposed.changeId+'/confirm',rToken,review).expect(200);
  await post('/changes/'+proposed.changeId+'/confirm',rToken,review).expect(200);
  expect((await queue(rToken,'REVIEW').expect(200)).body.data.items).toEqual([]);
  expect((await queue(pToken,'OWN').expect(200)).body.data.items).toEqual([expect.objectContaining({changeId:proposed.changeId,status:'COMMITTED'})]);
  expect((await db.admin.query('select person_id,verification_state from factact.contact_points order by normalized_phone')).rows).toEqual([{person_id:person,verification_state:'UNVERIFIED'},{person_id:person,verification_state:'UNVERIFIED'}]);
 });
});

describe('B3a standalone affiliated Person adoption',()=>{
 const proposePerson=async(name:string,options:{requestId?:string;organizationId?:string;email?:string|null;status?:string;distinct?:boolean;hash?:string}={})=>{
  const {rows}=await withTenant(db.runtime,ids.tenant,c=>c.query<{id:string}>(
   'select factact.affiliated_person_propose_session($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) id',
   [options.hash??pHash,options.requestId??randomUUID(),ids.service,options.organizationId??ids.organization,name,options.email??null,options.status??'ACTIVE',options.distinct??false,'合成資料','所属担当者追加']));
  return rows[0]!.id;
 };
 const confirmPerson=async(changeId:string,hash=rHash,summary='独立した資料確認')=>{
  const {rows}=await withTenant(db.runtime,ids.tenant,c=>c.query<{id:string}>('select factact.affiliated_person_confirm_session($1,$2,$3) id',[hash,changeId,summary]));
  return rows[0]!.id;
 };
 it('requires a selected contract and independent service-scoped approval for contract-party imports',async()=>{
  await db.admin.query('update factact.services set organization_id=$2 where id=$1',[ids.service,otherOrg]);
  const registry=(operator:string,operations:string[])=>db.admin.query(`insert into factact.scoped_actor_grants
   (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
   values($1,$2,$3,$4,$5,'SERVICE','REGISTRY',$6,now()-interval '1 day',$7)`,
   [randomUUID(),ids.tenant,operator,ids.service,ids.contract,operations,ids.operator]);
  await registry(proposer,['READ','CREATE']);await registry(reviewer,['READ','REVIEW','APPROVE']);
  const insert=(contract:string,requestId:string)=>withTenant(db.runtime,ids.tenant,c=>c.query<{id:string}>(
   'select factact.affiliated_person_propose_for_contract_session($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as id',
   [pHash,requestId,ids.service,contract,otherOrg,'Synthetic contract employee',null,'ACTIVE',false,'Synthetic CSV','Import']));
  await expect(proposePerson('Outside legacy path',{organizationId:otherOrg})).rejects.toMatchObject({code:'42501'});
  const requestId=randomUUID();
  await expect(insert(randomUUID(),requestId)).rejects.toMatchObject({code:'42501'});
  const change=(await insert(ids.contract,requestId)).rows[0]!.id;
  await expect(confirmPerson(change,pHash)).rejects.toMatchObject({code:'42501'});
  await expect(confirmPerson(change)).resolves.toBe(change);
  const source=(await db.admin.query(
   'select r.service_recipient_id,p.organization_id from factact.affiliated_person_add_requests r join factact.people p on p.id=r.target_person_id where r.id=$1',
   [requestId])).rows;
  expect(source).toEqual([{service_recipient_id:null,organization_id:otherOrg}]);
 });
 it('creates multiple affiliated people without phone, Work, Service Recipient or login account; reuses existing contact addition',async()=>{
  const requestId=randomUUID();
  const baseline=(await db.admin.query('select count(*)::int n from factact.people')).rows[0].n;
  const recipients=(await db.admin.query('select count(*)::int n from factact.service_recipients')).rows[0].n;
  const operators=(await db.admin.query('select count(*)::int n from factact.operators')).rows[0].n;
  const a=await proposePerson('合成担当者 A',{requestId});
  expect(await proposePerson('合成担当者 A',{requestId})).toBe(a);
  await expect(proposePerson('合成担当者 B',{requestId})).rejects.toMatchObject({code:'23505'});
  const b=await proposePerson('合成担当者 B',{email:'B@example.invalid',status:'JOINING'});
  expect((await db.admin.query('select count(*)::int n from factact.people')).rows[0].n).toBe(baseline);
  await expect(confirmPerson(a,pHash)).rejects.toMatchObject({code:'42501'});
  expect(await confirmPerson(a)).toBe(a);expect(await confirmPerson(a)).toBe(a);
  await confirmPerson(b);
  const created=(await db.admin.query("select id,organization_id,display_name,email,lifecycle_status from factact.people where display_name in ('合成担当者 A','合成担当者 B') order by display_name")).rows;
  expect(created).toEqual([
   expect.objectContaining({organization_id:ids.organization,display_name:'合成担当者 A',email:null,lifecycle_status:'ACTIVE'}),
   expect.objectContaining({organization_id:ids.organization,display_name:'合成担当者 B',email:'b@example.invalid',lifecycle_status:'JOINING'}),
  ]);
  expect((await db.admin.query('select count(*)::int n from factact.contact_points')).rows[0].n).toBe(0);
  expect((await db.admin.query('select count(*)::int n from factact.work')).rows[0].n).toBe(0);
  expect((await db.admin.query('select count(*)::int n from factact.service_recipients')).rows[0].n).toBe(recipients);
  expect((await db.admin.query('select count(*)::int n from factact.operators')).rows[0].n).toBe(operators);
  const contact=await propose({person:created[0].id});await confirm(contact);
  expect((await db.admin.query('select count(*)::int n from factact.contact_points where person_id=$1',[created[0].id])).rows[0].n).toBe(2);
 });
 it('checks same names at proposal and commit, allows confirmed distinct persons, does not silently merge',async()=>{
  await expect(proposePerson('Ｓｙｎｔｈｅｔｉｃ　ｐｅｒｓｏｎ')).rejects.toMatchObject({code:'40001'});
  const distinct=await proposePerson('Synthetic person',{distinct:true});
  await confirmPerson(distinct);
  expect((await db.admin.query("select count(*)::int n from factact.people where organization_id=$1 and display_name='Synthetic person'",[ids.organization])).rows[0].n).toBe(2);
  const first=await proposePerson('合成競合');const second=await proposePerson('合成競合');
  await confirmPerson(first);
  await expect(confirmPerson(second)).rejects.toMatchObject({code:'40001'});
  expect((await db.admin.query('select status from factact.changes where id=$1',[second])).rows).toEqual([{status:'PROPOSED'}]);
 });
 it('denies foreign scope, invalid data, revoked authority and runtime direct source access',async()=>{
  await expect(proposePerson('合成',{organizationId:otherOrg})).rejects.toMatchObject({code:'42501'});
  await expect(proposePerson('合成',{hash:rHash})).rejects.toMatchObject({code:'42501'});
  await expect(proposePerson('合成',{status:'INACTIVE'})).rejects.toMatchObject({code:'22023'});
  await expect(proposePerson('合成',{email:'invalid'})).rejects.toMatchObject({code:'22023'});
  const change=await proposePerson('合成未確定');
  await db.admin.query("update factact.scoped_actor_grants set status='REVOKED',revoked_at=now(),revoked_by_operator_id=$2,revocation_reason='synthetic' where id=$1",[proposerGrant,ids.operator]);
  await expect(confirmPerson(change)).rejects.toMatchObject({code:'42501'});
  await expect(db.runtime.query('select * from factact.affiliated_person_add_requests')).rejects.toMatchObject({code:'42501'});
  expect((await withTenant(db.runtime,ids.tenant,c=>c.query('select id from factact.changes where id=$1',[change]))).rowCount).toBe(0);
  expect((await db.admin.query("select count(*)::int n from factact.people where display_name='合成未確定'")).rows[0].n).toBe(0);
 });
});

describe('B3b affiliated Person management HTTP boundary',()=>{
 it('isolates source projections and completes distinct review without an inquiry',async()=>{
  const config={nodeEnv:'test' as const,port:8080,origin:'http://localhost:5173',databaseUrl:'postgresql://test',
   oidcSessionDatabaseUrl:'postgresql://test-oidc',databaseSsl:false,issuer:'https://accounts.google.com' as const,
   clientId:'test',clientSecret:'test',redirectUri:'http://localhost:5173/auth/callback'};
  const app=createApp(config,identity,{authorizationUrl:()=>'',verifyCallback:async()=>({issuer,subject:'unused'})},
   pino({level:'silent'}),undefined,undefined,undefined,undefined,undefined,new PgScopedAccessReader(db.runtime));
  const base='/api/scoped/registry/contact-management/people',pToken='contact-add-synthetic-proposer',rToken='contact-add-synthetic-reviewer';
  const post=(path:string,token:string,body:object,csrf='csrf')=>request(app).post(base+path).set('Cookie','factact_session='+token)
   .set('Origin',config.origin).set('x-csrf-token',csrf).send(body);
  const queue=(token:string,mode:string,org=ids.organization)=>request(app).get(base+'/queue?serviceId='+ids.service+'&organizationId='+org+'&mode='+mode)
   .set('Cookie','factact_session='+token);
  const input={requestId:randomUUID(),serviceId:ids.service,organizationId:ids.organization,displayName:'合成担当者登録',
   email:'synthetic-person@example.invalid',lifecycleStatus:'ACTIVE',distinctPersonConfirmed:false,sourceLabel:'合成資料',reason:'担当者追加'};
  await request(app).post(base+'/proposals').send(input).expect(401);
  await post('/proposals',pToken,input,'bad').expect(403);
  await post('/proposals',pToken,{...input,organizationId:otherOrg}).expect(404);
  await post('/proposals',rToken,input).expect(404);
  await post('/proposals',pToken,{...input,actorId:proposer}).expect(400);
  await post('/proposals',pToken,{...input,email:'not-email'}).expect(400);
  await post('/proposals',pToken,{...input,displayName:'Synthetic person'}).expect(409);
  const proposed=(await post('/proposals',pToken,input).expect(202)).body.data;
  expect((await post('/proposals',pToken,input).expect(202)).body.data).toEqual(proposed);
  expect((await queue(pToken,'OWN').expect(200)).body.data.items).toEqual([expect.objectContaining({changeId:proposed.changeId,status:'PROPOSED',displayName:input.displayName,personId:null})]);
  expect((await queue(pToken,'REVIEW').expect(200)).body.data.items).toEqual([]);
  expect((await queue(rToken,'OWN').expect(200)).body.data.items).toEqual([]);
  expect((await queue(rToken,'REVIEW').expect(200)).body.data.items).toEqual([expect.objectContaining({changeId:proposed.changeId,email:input.email,personId:null})]);
  await queue(rToken,'REVIEW',otherOrg).expect(404);
  expect((await db.admin.query('select count(*)::int n from factact.people where display_name=$1',[input.displayName])).rows[0].n).toBe(0);
  const confirmBody={attestation:'REVIEWED_AFFILIATED_PERSON_SOURCE_V1',summary:'独立資料確認'};
  await post('/changes/'+proposed.changeId+'/confirm',pToken,confirmBody).expect(404);
  await post('/changes/'+proposed.changeId+'/confirm',rToken,confirmBody).expect(200);
  await post('/changes/'+proposed.changeId+'/confirm',rToken,confirmBody).expect(200);
  expect((await queue(rToken,'REVIEW').expect(200)).body.data.items).toEqual([]);
  const committed=(await queue(pToken,'OWN').expect(200)).body.data.items;
  expect(committed).toEqual([expect.objectContaining({changeId:proposed.changeId,status:'COMMITTED',personId:expect.any(String)})]);
  const personId=committed[0].personId;
  expect((await db.admin.query('select organization_id,email,lifecycle_status from factact.people where id=$1',[personId])).rows).toEqual([{organization_id:ids.organization,email:input.email,lifecycle_status:'ACTIVE'}]);
  expect((await db.admin.query('select count(*)::int n from factact.work')).rows[0].n).toBe(0);
  const contact=await propose({person:personId});await confirm(contact);
  expect((await db.admin.query('select count(*)::int n from factact.contact_points where person_id=$1',[personId])).rows[0].n).toBe(2);
 });
});

describe('B4a Contact Point lifecycle',()=>{
 async function updateGrant(){
  const id=randomUUID();
  await db.admin.query(`insert into factact.scoped_actor_grants
   (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,service_recipient_id,object_kind,operations,effective_from,issued_by_operator_id)
   values($1,$2,$3,$4,$5,'SERVICE_RECIPIENT',$6,'REGISTRY',array['UPDATE'],now()-interval '1 day',$7)`,
   [id,ids.tenant,proposer,ids.service,ids.contract,recipient,ids.operator]);
  return id;
 }
 async function seedContact(owner:{org?:string;person?:string},number='0300000000'){
  const id=randomUUID();
  await db.admin.query(`insert into factact.contact_points(id,tenant_id,organization_id,person_id,display_phone,normalized_phone,source,observed_at,verification_state)
   values($1,$2,$3,$4,$5,$5,'synthetic original',now()-interval '1 day','UNVERIFIED')`,
   [id,ids.tenant,owner.org??null,owner.person??null,number]);
  return id;
 }
 async function lifecycle(contactId:string,operation:string,revision:number,options:{requestId?:string;org?:string;evidence?:string|null;replacement?:string|null;hash?:string;reason?:string}={}){
  const {rows}=await withTenant(db.runtime,ids.tenant,c=>c.query<{id:string}>(
   'select factact.contact_lifecycle_propose_session($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) id',
   [options.hash??pHash,options.requestId??randomUUID(),ids.service,options.org??ids.organization,contactId,operation,revision,options.evidence??null,options.replacement??null,'合成資料',options.reason??'連絡先の確認・訂正']));
  return rows[0]!.id;
 }
 async function adopt(change:string,hash=rHash,summary='独立した資料確認'){
  const {rows}=await withTenant(db.runtime,ids.tenant,c=>c.query<{id:string}>('select factact.contact_lifecycle_confirm_session($1,$2,$3) id',[hash,change,summary]));
  return rows[0]!.id;
 }
 async function state(contactId:string){
  return (await db.admin.query('select display_phone,normalized_phone,source,usage_state,contact_revision,verification_state,verified_at,usage_changed_at from factact.contact_points where id=$1',[contactId])).rows[0];
 }
 it('requires UPDATE, actual evidence and independent reviewer; retains old verified state on retirement, resets on reinstatement',async()=>{
  const contact=await seedContact({org:ids.organization});
  await expect(lifecycle(contact,'RETIRE',0)).rejects.toMatchObject({code:'42501'});
  await updateGrant();
  await expect(lifecycle(contact,'VERIFY',0)).rejects.toMatchObject({code:'22023'});
  await expect(lifecycle(contact,'VERIFY',0,{evidence:'2000-01-01T00:00:00Z'})).rejects.toMatchObject({code:'22023'});
  const evidence=new Date(Date.now()-1000).toISOString(),requestId=randomUUID();
  const change=await lifecycle(contact,'VERIFY',0,{evidence,requestId});
  expect(await lifecycle(contact,'VERIFY',0,{evidence,requestId})).toBe(change);
  expect(await state(contact)).toMatchObject({usage_state:'ACTIVE',contact_revision:0,verification_state:'UNVERIFIED'});
  await expect(adopt(change,pHash)).rejects.toMatchObject({code:'42501'});
  await adopt(change);expect(await adopt(change)).toBe(change);
  expect(await state(contact)).toMatchObject({usage_state:'ACTIVE',contact_revision:1,verification_state:'VERIFIED',verified_at:new Date(evidence)});
  const retired=await lifecycle(contact,'RETIRE',1);await adopt(retired);
  expect(await state(contact)).toMatchObject({usage_state:'RETIRED',contact_revision:2,verification_state:'VERIFIED',verified_at:new Date(evidence),source:'synthetic original'});
  await expect(propose({phones:['03-0000-0000']})).rejects.toMatchObject({code:'40001'});
  const reinstated=await lifecycle(contact,'REINSTATE',2);await adopt(reinstated);
  expect(await state(contact)).toMatchObject({usage_state:'ACTIVE',contact_revision:3,verification_state:'UNVERIFIED',verified_at:null,source:'synthetic original'});
  await expect(lifecycle(contact,'VERIFY',3,{evidence})).rejects.toMatchObject({code:'22023'});
  const history=(await db.admin.query('select operation,expected_revision,previous_verification_state,previous_verified_at from factact.contact_point_lifecycle_requests where contact_id=$1 order by expected_revision',[contact])).rows;
  expect(history).toEqual([
   {operation:'VERIFY',expected_revision:0,previous_verification_state:'UNVERIFIED',previous_verified_at:null},
   {operation:'RETIRE',expected_revision:1,previous_verification_state:'VERIFIED',previous_verified_at:new Date(evidence)},
   {operation:'REINSTATE',expected_revision:2,previous_verification_state:'VERIFIED',previous_verified_at:new Date(evidence)},
  ]);
  expect((await db.admin.query("select count(*)::int n from factact.audit_events where event_type='CONTACT_LIFECYCLE_COMMITTED'")).rows[0].n).toBe(3);
 });
 it('atomically replaces an existing Person number, preserves the old row, excludes retired number from matching',async()=>{
  await updateGrant();
  const contact=await seedContact({person});
  const replacement=await lifecycle(contact,'REPLACE',0,{replacement:'090-0000-0000'});
  await adopt(replacement);
  expect(await state(contact)).toMatchObject({usage_state:'RETIRED',contact_revision:1,normalized_phone:'0300000000'});
  const points=(await db.admin.query('select normalized_phone,usage_state,verification_state from factact.contact_points where person_id=$1 order by normalized_phone',[person])).rows;
  expect(points).toEqual([{normalized_phone:'0300000000',usage_state:'RETIRED',verification_state:'UNVERIFIED'},
   {normalized_phone:'09000000000',usage_state:'ACTIVE',verification_state:'UNVERIFIED'}]);
  for(const [object,ops] of [['SUPPORT',['CREATE']],['REGISTRY',['READ']]] as const){
   await db.admin.query(`insert into factact.scoped_actor_grants
    (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
    values($1,$2,$3,$4,$5,'SERVICE',$6,$7,now()-interval '1 day',$8)`,[randomUUID(),ids.tenant,proposer,ids.service,ids.contract,object,ops,ids.operator]);
  }
  const reader=new PgScopedAccessReader(db.runtime);
  expect((await reader.scopedMemberCandidates(ids.tenant,proposer,ids.service,'','03-0000-0000')).items).toEqual([]);
  expect((await reader.scopedMemberCandidates(ids.tenant,proposer,ids.service,'','090-0000-0000')).items.map(x=>x.organizationId)).toEqual([ids.organization]);
  const directory=await reader.registryContactPoints(ids.tenant,proposer,ids.service,ids.organization,20,null);
  expect(directory?.items).toEqual(expect.arrayContaining([expect.objectContaining({contactId:contact,usageState:'RETIRED',contactRevision:1})]));
 });
 it('rejects stale revision, foreign contact, revoked UPDATE; competing replacement rolls back retirement',async()=>{
  const grantId=await updateGrant();
  const contact=await seedContact({org:ids.organization});
  const foreign=await seedContact({person:otherPerson});
  await expect(lifecycle(foreign,'RETIRE',0)).rejects.toMatchObject({code:'42501'});
  const first=await lifecycle(contact,'RETIRE',0),second=await lifecycle(contact,'RETIRE',0);
  await adopt(first);await expect(adopt(second)).rejects.toMatchObject({code:'40001'});
  await adopt(await lifecycle(contact,'REINSTATE',1));
  const replace=await lifecycle(contact,'REPLACE',2,{replacement:'090-0000-0000'});
  await seedContact({org:ids.organization},'09000000000');
  await expect(adopt(replace)).rejects.toMatchObject({code:'23505'});
  expect(await state(contact)).toMatchObject({usage_state:'ACTIVE',contact_revision:2});
  expect((await db.admin.query('select status from factact.changes where id=$1',[replace])).rows).toEqual([{status:'PROPOSED'}]);
  const retire=await lifecycle(contact,'RETIRE',2);
  await db.admin.query("update factact.scoped_actor_grants set status='REVOKED',revoked_at=now(),revoked_by_operator_id=$2,revocation_reason='synthetic' where id=$1",[grantId,ids.operator]);
  await expect(adopt(retire)).rejects.toMatchObject({code:'42501'});
  await expect(db.runtime.query('select * from factact.contact_point_lifecycle_requests')).rejects.toMatchObject({code:'42501'});
  await expect(db.runtime.query("update factact.contact_points set usage_state='RETIRED'")).rejects.toMatchObject({code:'42501'});
  expect(await state(contact)).toMatchObject({usage_state:'ACTIVE',contact_revision:2});
 });
});

describe('B4b lifecycle HTTP boundary',()=>{
 it('allows update-only navigation, isolates history, rejects unauthorized replacement and confirms retirement',async()=>{
  await db.admin.query("update factact.scoped_actor_grants set status='REVOKED',revoked_at=now(),revoked_by_operator_id=$2,revocation_reason='synthetic' where id=$1",[proposerGrant,ids.operator]);
  const g=randomUUID(),contact=randomUUID(),foreign=randomUUID();
  await db.admin.query(`insert into factact.scoped_actor_grants
   (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,service_recipient_id,object_kind,operations,effective_from,issued_by_operator_id)
   values($1,$2,$3,$4,$5,'SERVICE_RECIPIENT',$6,'REGISTRY',array['READ','UPDATE'],now()-interval '1 day',$7)`,
   [g,ids.tenant,proposer,ids.service,ids.contract,recipient,ids.operator]);
  for(const [id,org] of [[contact,ids.organization],[foreign,otherOrg]])await db.admin.query(`
   insert into factact.contact_points(id,tenant_id,organization_id,display_phone,normalized_phone,source,observed_at,verification_state)
   values($1,$2,$3,'03-0000-0000','0300000000','synthetic',now()-interval '1 day','UNVERIFIED')`,[id,ids.tenant,org]);
  const config={nodeEnv:'test' as const,port:8080,origin:'http://localhost:5173',databaseUrl:'postgresql://test',
   oidcSessionDatabaseUrl:'postgresql://test-oidc',databaseSsl:false,issuer:'https://accounts.google.com' as const,
   clientId:'test',clientSecret:'test',redirectUri:'http://localhost:5173/auth/callback'};
  const app=createApp(config,identity,{authorizationUrl:()=>'',verifyCallback:async()=>({issuer,subject:'unused'})},
   pino({level:'silent'}),undefined,undefined,undefined,undefined,undefined,new PgScopedAccessReader(db.runtime));
  const base='/api/scoped/registry/contact-management',pToken='contact-add-synthetic-proposer',rToken='contact-add-synthetic-reviewer';
  const post=(path:string,token:string,body:object,csrf='csrf')=>request(app).post(base+path).set('Cookie','factact_session='+token)
   .set('Origin',config.origin).set('x-csrf-token',csrf).send(body);
  const queue=(token:string,mode:string,org=ids.organization)=>request(app).get(base+'/lifecycle/queue?serviceId='+ids.service+'&organizationId='+org+'&mode='+mode)
   .set('Cookie','factact_session='+token);
  const directory=(await post('/directory',pToken,{q:''}).expect(200)).body.data;
  expect(directory.items).toEqual([expect.objectContaining({organizationId:ids.organization,canUpdate:true,canPropose:false,canReview:false})]);
  expect((await queue(pToken,'OWN').expect(200)).body.data).toMatchObject({canPropose:false,canUpdate:true,canReplace:false,canReview:false,items:[]});
  await queue(pToken,'OWN',otherOrg).expect(404);
  const input={requestId:randomUUID(),serviceId:ids.service,organizationId:ids.organization,contactId:contact,operation:'RETIRE',
   expectedRevision:0,evidenceAt:null,replacementPhone:null,sourceLabel:'合成資料',reason:'旧番号停止'};
  await request(app).post(base+'/lifecycle/proposals').send(input).expect(401);
  await post('/lifecycle/proposals',pToken,input,'bad').expect(403);
  await post('/lifecycle/proposals',pToken,{...input,contactId:foreign}).expect(404);
  await post('/lifecycle/proposals',pToken,{...input,operation:'REPLACE',replacementPhone:'090-0000-0000'}).expect(404);
  await post('/lifecycle/proposals',pToken,{...input,operation:'VERIFY'}).expect(400);
  const proposed=(await post('/lifecycle/proposals',pToken,input).expect(202)).body.data;
  expect((await post('/lifecycle/proposals',pToken,input).expect(202)).body.data).toEqual(proposed);
  expect((await queue(pToken,'OWN').expect(200)).body.data.items).toEqual([expect.objectContaining({changeId:proposed.changeId,status:'PROPOSED',operation:'RETIRE',phone:'03-0000-0000',previousUsageState:'ACTIVE'})]);
  expect((await queue(pToken,'REVIEW').expect(200)).body.data.items).toEqual([]);
  expect((await queue(rToken,'REVIEW').expect(200)).body.data.items).toEqual([expect.objectContaining({changeId:proposed.changeId})]);
  const body={attestation:'REVIEWED_CONTACT_LIFECYCLE_V1',summary:'合成資料確認'};
  await post('/lifecycle/changes/'+proposed.changeId+'/confirm',pToken,body).expect(404);
  await post('/lifecycle/changes/'+proposed.changeId+'/confirm',rToken,body).expect(200);
  await post('/lifecycle/changes/'+proposed.changeId+'/confirm',rToken,body).expect(200);
  expect((await queue(rToken,'REVIEW').expect(200)).body.data.items).toEqual([]);
  expect((await queue(pToken,'OWN').expect(200)).body.data.items).toEqual([expect.objectContaining({changeId:proposed.changeId,status:'COMMITTED',previousUsageState:'ACTIVE'})]);
  expect((await db.admin.query('select usage_state,contact_revision from factact.contact_points where id=$1',[contact])).rows).toEqual([{usage_state:'RETIRED',contact_revision:1}]);
  expect((await db.admin.query('select usage_state,contact_revision from factact.contact_points where id=$1',[foreign])).rows).toEqual([{usage_state:'ACTIVE',contact_revision:0}]);
 });
});

describe('B5 scoped reception phone-matched Person hints',()=>{
 it('returns only matching active Persons of the chosen authorized organization; shared phones remain multiple candidates',async()=>{
  const reader=new PgScopedAccessReader(db.runtime);
  const second=randomUUID(),inactive=randomUUID(),retired=randomUUID();
  for(const [id,name,status] of [[second,'Second synthetic','ACTIVE'],[inactive,'Inactive synthetic','INACTIVE'],[retired,'Retired synthetic','ACTIVE']]){
   await db.admin.query("insert into factact.people(id,tenant_id,organization_id,display_name,lifecycle_status) values($1,$2,$3,$4,$5)",[id,ids.tenant,ids.organization,name,status]);
  }
  for(const [org,personId,verification,usage] of [[ids.organization,null,'UNVERIFIED','ACTIVE'],[null,person,'UNVERIFIED','ACTIVE'],[null,second,'VERIFIED','ACTIVE'],[null,inactive,'VERIFIED','ACTIVE'],[null,retired,'VERIFIED','RETIRED'],[null,otherPerson,'VERIFIED','ACTIVE']]){
   await db.admin.query(`insert into factact.contact_points(id,tenant_id,organization_id,person_id,display_phone,normalized_phone,source,observed_at,verification_state,verified_at,usage_state,usage_changed_at)
    values($1,$2,$3,$4,'03-0000-0000','0300000000','synthetic',now()-interval '1 day',$5,case when $5='VERIFIED' then now() end,$6,case when $6='RETIRED' then now() end)`,[randomUUID(),ids.tenant,org,personId,verification,usage]);
  }
  expect(await reader.scopedPersonPhoneCandidates(ids.tenant,proposer,ids.service,ids.organization,'03-0000-0000')).toBeNull();
  const grants:string[]=[];
  for(const [object,ops] of [['SUPPORT',['CREATE']],['REGISTRY',['READ']]] as const){
   const id=randomUUID();grants.push(id);
   await db.admin.query(`insert into factact.scoped_actor_grants(id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
    values($1,$2,$3,$4,$5,'SERVICE',$6,$7,now()-interval '1 day',$8)`,[id,ids.tenant,proposer,ids.service,ids.contract,object,ops,ids.operator]);
  }
  const config={nodeEnv:'test' as const,port:8080,origin:'http://localhost:5173',databaseUrl:'postgresql://test',
   oidcSessionDatabaseUrl:'postgresql://test-oidc',databaseSsl:false,issuer:'https://accounts.google.com' as const,
   clientId:'test',clientSecret:'test',redirectUri:'http://localhost:5173/auth/callback'};
  const app=createApp(config,identity,{authorizationUrl:()=>'',verifyCallback:async()=>({issuer,subject:'unused'})},
   pino({level:'silent'}),undefined,undefined,undefined,reader);
  const url=(org:string)=>'/api/scoped/support-intake/services/'+ids.service+'/organizations/'+org+'/person-phone-candidates';
  const post=(org:string,phone:string,csrf='csrf')=>request(app).post(url(org)).set('Cookie','factact_session=contact-add-synthetic-proposer')
   .set('Origin',config.origin).set('x-csrf-token',csrf).send({phone});
  await request(app).post(url(ids.organization)).send({phone:'0300000000'}).expect(401);
  await post(ids.organization,'0300000000','bad').expect(403);
  await post(otherOrg,'0300000000').expect(404);
  const result=(await post(ids.organization,'+81 3 0000 0000').expect(200)).body.data;
  expect(result).toMatchObject({organizationPhoneMatch:true,tooMany:false});
  expect(result.items).toHaveLength(2);
  expect(result.items).toEqual(expect.arrayContaining([{personId:person,displayName:'Synthetic person',verificationState:'UNVERIFIED'},{personId:second,displayName:'Second synthetic',verificationState:'VERIFIED'}]));
  expect((await post(ids.organization,'09000000000').expect(200)).body.data).toEqual({organizationPhoneMatch:false,items:[],tooMany:false});
  await db.admin.query("update factact.scoped_actor_grants set status='REVOKED',revoked_at=now(),revoked_by_operator_id=$2,revocation_reason='synthetic' where id=$1",[grants[1],ids.operator]);
  await post(ids.organization,'0300000000').expect(404);
  expect((await db.admin.query('select count(*)::int n from factact.work')).rows[0].n).toBe(0);
 });
});
