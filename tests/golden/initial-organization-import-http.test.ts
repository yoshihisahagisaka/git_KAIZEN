import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {beforeAll,beforeEach,afterAll,describe,expect,it} from 'vitest';
import request from 'supertest';
import pino from 'pino';
import {ids,testDatabase} from '../fixtures/database.js';
import {tokenHash} from '../../apps/web/src/server/auth/pkce.js';
import {PgIdentityStore} from '../../apps/web/src/server/persistence/identity-store.js';
import {PgScopedAccessReader} from '../../apps/web/src/server/persistence/scoped-access-reader.js';
import {PgSupportUnitOfWork} from '../../apps/web/src/server/persistence/support-repository.js';
import {SupportCommands} from '../../packages/application/src/support-commands.js';
import type {Operator} from '../../packages/domain/src/operator.js';
import {createApp} from '../../apps/web/src/server/app.js';
import {previewCustomerImport} from '../../packages/application/src/customer-import-preview.js';

const issuer='https://accounts.google.com',proposer=randomUUID(),reviewer=randomUUID(),other=randomUUID();
const pToken='import-http-proposer',rToken='import-http-reviewer',oToken='import-http-other';
const config={nodeEnv:'test' as const,port:8080,origin:'http://localhost:5173',databaseUrl:'postgresql://test',
 oidcSessionDatabaseUrl:'postgresql://test-oidc',databaseSsl:false,issuer:issuer as 'https://accounts.google.com',
 clientId:'test',clientSecret:'test',redirectUri:'http://localhost:5173/auth/callback'};
let db:Awaited<ReturnType<typeof testDatabase>>,store:PgIdentityStore,app:ReturnType<typeof createApp>;
let proposerGrant:string;
const base='/api/scoped/initial-import/services/'+ids.service;
const get=(path:string,token:string)=>request(app).get(path).set('Cookie','factact_session='+token);
const post=(path:string,token:string,body:object,csrf='csrf')=>request(app).post(path)
 .set('Cookie','factact_session='+token).set('Origin',config.origin).set('x-csrf-token',csrf).send(body);
async function actor(id:string,token:string,ops:string[]){
 await db.admin.query(`insert into factact.operators(id,tenant_id,email,display_name,status) values($1,$2,$3,$4,'ACTIVE')`,[id,ids.tenant,token+'@example.invalid',token]);
 await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,is_login_default) values($1,$2,$3,$4,true)`,[issuer,token,ids.tenant,id]);
 await store.createVerifiedSession(tokenHash(token),{tenantId:ids.tenant,operatorId:id},'csrf',{issuer,subject:token});
 const g=randomUUID();
 if(ops.length)await db.admin.query(`insert into factact.scoped_actor_grants
 (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
 values($1,$2,$3,$4,$5,'SERVICE','REGISTRY',$6,now()-interval '1 day',$7)`,[g,ids.tenant,id,ids.service,ids.contract,ops,ids.operator]);
 return g;
}
beforeAll(async()=>{
 db=await testDatabase();store=new PgIdentityStore(db.runtime,db.oidc);
 app=createApp(config,store,{authorizationUrl:()=>'',verifyCallback:async()=>({issuer,subject:'unused'})},
  pino({level:'silent'}),undefined,undefined,undefined,new PgScopedAccessReader(db.runtime,{now:()=>new Date().toISOString()}));
},120_000);
beforeEach(async()=>{
 await db.reset();
 proposerGrant=await actor(proposer,pToken,['READ','CREATE']);
 await actor(reviewer,rToken,['READ','REVIEW','APPROVE']);
 await actor(other,oToken,[]);
},60_000);
afterAll(async()=>await db?.close(),60_000);
const row=(n:number,name:string,phone:string|null=null)=>({requestId:randomUUID(),row:n,name,phone,existingId:null,
 addPhone:phone!==null,enrollNew:true,reason:'合成資料での初期情報確認'});
const batch=(rows:ReturnType<typeof row>[])=>({sourceLabel:'synthetic organizations.csv',rows});
const confirm=(id:string,token=rToken)=>post('/api/scoped/initial-import/changes/'+id+'/confirm',token,
 {attestation:'REVIEWED_INITIAL_ORGANIZATION_SOURCE_V1',summary:'合成資料を独立確認'});
describe('initial import page batch and review UI HTTP boundary',()=>{
 it('uses actual synthetic CSV, submits a page atomically, separates own and review queues, confirms and replays',async()=>{
  const preview=previewCustomerImport(readFileSync(new URL('../fixtures/initial-import/organizations.csv',import.meta.url),'utf8'));
  if(!preview.ok)throw Error('fixture invalid');
  const first=preview.rows[0]!,second=preview.rows[3]!;
  const input=batch([row(first.row,first.company,first.phone),row(second.row,second.company,second.phone)]);
  const result=await post(base+'/proposals',pToken,input).expect(202);
  const changes=result.body.data.rows as {row:number;changeId:string}[];
  expect(changes).toHaveLength(2);
  expect((await post(base+'/proposals',pToken,input).expect(202)).body.data.rows).toEqual(changes);
  expect((await db.admin.query('select count(*)::int n from factact.initial_organization_import_requests')).rows[0].n).toBe(2);
  const own=(await get(base+'/queue?mode=OWN',pToken).expect(200)).body.data;
  expect(own).toMatchObject({canPropose:true,canReview:false});
  expect(own.items).toHaveLength(2);
  expect(own.items.every((x:{status:string})=>x.status==='PROPOSED')).toBe(true);
  expect((await get(base+'/queue?mode=REVIEW',pToken).expect(200)).body.data.items).toEqual([]);
  expect((await get(base+'/queue?mode=OWN',rToken).expect(200)).body.data.items).toEqual([]);
  const firstPage=(await get(base+'/queue?mode=REVIEW&limit=1',rToken).expect(200)).body.data;
  expect(firstPage).toMatchObject({canPropose:false,canReview:true,items:[{status:'PROPOSED'}]});
  expect(firstPage.nextCursor).toBeTruthy();
  const next=(await get(base+'/queue?mode=REVIEW&limit=1&cursor='+firstPage.nextCursor,rToken).expect(200)).body.data;
  expect(next.items).toHaveLength(1);expect(next.items[0].changeId).not.toBe(firstPage.items[0].changeId);
  await confirm(changes[0]!.changeId,pToken).expect(404);
  await confirm(changes[0]!.changeId).expect(200);
  await confirm(changes[0]!.changeId).expect(200);
  const latest=(await get(base+'/queue?mode=OWN',pToken).expect(200)).body.data;
  expect(latest.items.find((x:{changeId:string})=>x.changeId===changes[0]!.changeId)).toMatchObject({status:'COMMITTED'});
  expect((await get(base+'/queue?mode=REVIEW',rToken).expect(200)).body.data.items).toHaveLength(1);
  expect((await db.admin.query('select verification_state from factact.contact_points')).rows).toEqual([{verification_state:'UNVERIFIED'}]);
 });
 it('denies unsafe input, unauthenticated or unauthorized actors and rolls back an entire invalid page',async()=>{
  const input=batch([row(2,'株式会社ダミー初期'),row(3,'株式会社Example')]);
  await request(app).get(base+'/queue').expect(401);
  await get(base+'/queue',oToken).expect(404);
  await post(base+'/proposals',pToken,input,'invalid').expect(403);
  await post(base+'/proposals',rToken,input).expect(404);
  await post(base+'/proposals',pToken,{...input,actorId:proposer}).expect(400);
  await post(base+'/proposals',pToken,batch([row(2,'A'),row(2,'B')])).expect(400);
  await post(base+'/proposals',pToken,input).expect(409);
  expect((await db.admin.query('select count(*)::int n from factact.initial_organization_import_requests')).rows[0].n).toBe(0);
  await get('/api/scoped/initial-import/services/'+randomUUID()+'/queue',pToken).expect(404);
 });
 it('hides pending items after proposer revocation and denies stale confirmation',async()=>{
  const result=await post(base+'/proposals',pToken,batch([row(2,'株式会社ダミー失効')])).expect(202);
  const change=result.body.data.rows[0].changeId;
  await db.admin.query(`update factact.scoped_actor_grants set status='REVOKED',revoked_at=now(),revoked_by_operator_id=$2,revocation_reason='synthetic' where id=$1`,[proposerGrant,ids.operator]);
  await get(base+'/queue',pToken).expect(404);
  expect((await get(base+'/queue?mode=REVIEW',rToken).expect(200)).body.data.items).toEqual([]);
  await confirm(change).expect(404);
 });
});

const batchConfirm=(ids:string[],token=rToken,summary='合成資料を独立一括確認',path=base)=>
 post(path+'/confirm-batch',token,{changeIds:ids,attestation:'REVIEWED_INITIAL_ORGANIZATION_SOURCE_V1',summary});
const returnChange=(id:string,token=rToken,reason='資料の内容を再確認')=>
 post('/api/scoped/initial-import/changes/'+id+'/return',token,{reason});
async function proposeNames(...names:string[]):Promise<string[]>{
 const result=await post(base+'/proposals',pToken,batch(names.map((name,i)=>row(i+2,name)))).expect(202);
 return result.body.data.rows.map((r:{changeId:string})=>r.changeId);
}
describe('A3c bounded batch confirmation and return',()=>{
 it('commits explicitly selected rows only, exact replay is idempotent, and preserves original source',async()=>{
  const changes=await proposeNames('株式会社ダミー選択A','株式会社ダミー選択B','株式会社ダミー保留C');
  const selected=[changes[1]!,changes[0]!];
  await batchConfirm(selected,pToken).expect(404);
  await batchConfirm(selected,oToken).expect(404);
  await batchConfirm([selected[0]!,selected[0]!]).expect(400);
  await batchConfirm(selected,rToken,'合成資料を独立一括確認','/api/scoped/initial-import/services/'+randomUUID()).expect(404);
  await post(base+'/confirm-batch',rToken,{changeIds:selected,attestation:'REVIEWED_INITIAL_ORGANIZATION_SOURCE_V1',summary:'確認'},'invalid').expect(403);
  const committed=await batchConfirm(selected).expect(200);
  expect(committed.body.data).toEqual({changeIds:selected,status:'COMMITTED'});
  await batchConfirm(selected).expect(200);
  await batchConfirm(selected,rToken,'異なる理由').expect(409);
  const own=(await get(base+'/queue?mode=OWN',pToken).expect(200)).body.data.items as {changeId:string;status:string}[];
  expect(own.filter(x=>x.status==='COMMITTED')).toHaveLength(2);
  expect(own.find(x=>x.changeId===changes[2])).toMatchObject({status:'PROPOSED'});
  expect((await db.admin.query("select count(*)::int n from factact.audit_events where event_type='INITIAL_IMPORT_COMMITTED'")).rows[0].n).toBe(2);
  expect((await db.admin.query('select count(*)::int n from factact.initial_organization_import_requests')).rows[0].n).toBe(3);
 });
 it('rolls back all new effects when any selected row has become a duplicate',async()=>{
  const changes=await proposeNames('株式会社ダミー原子A','株式会社ダミー原子B');
  await db.admin.query("insert into factact.organizations(id,tenant_id,name,status) values($1,$2,'ダミー原子B株式会社','ACTIVE')",[randomUUID(),ids.tenant]);
  await batchConfirm(changes).expect(409);
  const own=(await get(base+'/queue?mode=OWN',pToken).expect(200)).body.data.items as {status:string}[];
  expect(own.every(x=>x.status==='PROPOSED')).toBe(true);
  expect((await db.admin.query("select count(*)::int n from factact.organizations where name='株式会社ダミー原子A'")).rows[0].n).toBe(0);
  expect((await db.admin.query("select count(*)::int n from factact.audit_events where event_type in ('INITIAL_IMPORT_VERIFIED','INITIAL_IMPORT_COMMITTED')")).rows[0].n).toBe(0);
 });
 it('returns a proposal once without Registry writes, and exposes reason only in authorized history',async()=>{
  const [change]=await proposeNames('株式会社ダミー差戻');
  await returnChange(change!,pToken).expect(404);
  await returnChange(change!,oToken).expect(404);
  await returnChange(change!,rToken,' ').expect(400);
  const response=await returnChange(change!).expect(200);
  expect(response.body.data).toEqual({changeId:change,status:'REJECTED'});
  await returnChange(change!).expect(200);
  await returnChange(change!,rToken,'変更した理由').expect(409);
  await confirm(change!).expect(404);
  expect((await get(base+'/queue?mode=REVIEW',rToken).expect(200)).body.data.items).toEqual([]);
  const own=(await get(base+'/queue?mode=OWN',pToken).expect(200)).body.data.items;
  expect(own).toMatchObject([{changeId:change,status:'REJECTED',rejectionReason:'資料の内容を再確認'}]);
  expect((await db.admin.query("select count(*)::int n from factact.organizations where name='株式会社ダミー差戻'")).rows[0].n).toBe(0);
  expect((await db.admin.query("select count(*)::int n from factact.audit_events where event_type='INITIAL_IMPORT_RETURNED'")).rows[0].n).toBe(1);
 });
 it('denies stale batch and return after proposer grant revocation',async()=>{
  const changes=await proposeNames('株式会社ダミー失効A','株式会社ダミー失効B');
  await db.admin.query(`update factact.scoped_actor_grants set status='REVOKED',revoked_at=now(),revoked_by_operator_id=$2,revocation_reason='synthetic' where id=$1`,[proposerGrant,ids.operator]);
  await batchConfirm(changes).expect(404);
  await returnChange(changes[0]!).expect(404);
  expect((await db.admin.query("select count(*)::int n from factact.changes where id=any($1::uuid[]) and status='PROPOSED'",[changes])).rows[0].n).toBe(2);
 });
 it('rejects return of already committed change',async()=>{
  const [change]=await proposeNames('株式会社ダミー確定済');
  await confirm(change!).expect(200);
  await returnChange(change!).expect(409);
 });
});

async function supportCreate(actorId:string){
 const id=randomUUID();
 await db.admin.query(`insert into factact.scoped_actor_grants
  (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
  values($1,$2,$3,$4,$5,'SERVICE','SUPPORT',array['CREATE'],now()-interval '1 day',$6)`,[id,ids.tenant,actorId,ids.service,ids.contract,ids.operator]);
 return id;
}
async function receiveAffiliation(actorId:string,name:string){
 const clock={now:()=>new Date().toISOString(),id:randomUUID};
 const reader=new PgScopedAccessReader(db.runtime,clock);
 const commands=new SupportCommands(new PgSupportUnitOfWork(db.runtime),clock,reader);
 const actor:Operator={id:actorId,tenantId:ids.tenant,tenantName:'Synthetic',displayName:'合成担当者',roles:[],readAuthorityMode:'SCOPED'};
 const receipt=await commands.recordScopedNewCallerIntake(actor,{requestId:randomUUID(),serviceId:ids.service,
  symptom:'合成問い合わせ',caller:{kind:'NEW',organizationName:name,displayName:'合成受付者',distinctPersonConfirmed:false},
  decision:'DEFERRED',reason:''});
 const {rows}=await db.admin.query<{organization_id:string}>(`
  select p.organization_id from factact.support_events e join factact.service_recipients r on r.tenant_id=e.tenant_id and r.id=e.service_recipient_id
  join factact.people p on p.tenant_id=r.tenant_id and p.id=r.recipient_id where e.id=$1`,[receipt.eventId]);
 return {eventId:receipt.eventId,orgId:rows[0]!.organization_id};
}
describe('A3d-2 own affiliation adoption',()=>{
 it('reuses the existing Organization only after independent enrollment confirmation, with no receipt mutation',async()=>{
  await supportCreate(proposer);
  const name='株式会社ダミー受付再利用';
  const received=await receiveAffiliation(proposer,name);
  const lookup=await post(base+'/organization-candidates',pToken,{rows:[{row:2,company:'ダミー受付再利用株式会社',phone:''}]}).expect(200);
  expect(lookup.body.data.rows[0].items).toEqual([{organizationId:received.orgId,name,nameEvidence:'EXACT',phoneMatch:false,enrollRequired:true}]);
  const item={...row(2,name,'03-0000-0000'),existingId:received.orgId,enrollNew:true};
  const result=await post(base+'/proposals',pToken,{sourceLabel:'synthetic.csv',rows:[item]}).expect(202);
  const change=result.body.data.rows[0].changeId;
  expect((await db.admin.query('select source_support_event_id from factact.initial_organization_import_requests where id=$1',[item.requestId])).rows).toEqual([{source_support_event_id:received.eventId}]);
  expect((await db.admin.query("select id from factact.service_recipients where recipient_organization_id=$1",[received.orgId])).rowCount).toBe(0);
  await confirm(change,pToken).expect(404);
  await confirm(change).expect(200);
  await confirm(change).expect(200);
  expect((await db.admin.query("select count(*)::int n from factact.organizations where name=$1",[name])).rows[0].n).toBe(1);
  expect((await db.admin.query("select service_id,status from factact.service_recipients where recipient_organization_id=$1",[received.orgId])).rows).toEqual([{service_id:ids.service,status:'ACTIVE'}]);
  expect((await db.admin.query("select count(*)::int n from factact.support_events where id=$1",[received.eventId])).rows[0].n).toBe(1);
  expect((await db.admin.query("select count(*)::int n from factact.support_event_beneficiary_decisions")).rows[0].n).toBe(0);
  expect((await db.admin.query("select verification_state from factact.contact_points where organization_id=$1",[received.orgId])).rows).toEqual([{verification_state:'UNVERIFIED'}]);
 });
 it('never reveals or enrolls another actor’s non-recipient affiliation, and denies revoked source authority',async()=>{
  await supportCreate(proposer);await supportCreate(other);
  const hidden=await receiveAffiliation(other,'株式会社ダミー非公開');
  const result=await post(base+'/organization-candidates',pToken,{rows:[{row:2,company:'株式会社ダミー非公開',phone:''}]}).expect(200);
  expect(result.body.data.rows[0].items).toEqual([]);
  await post(base+'/proposals',pToken,{sourceLabel:'synthetic.csv',rows:[{...row(2,'株式会社ダミー非公開'),existingId:hidden.orgId,enrollNew:true}]}).expect(404);
  const own=await receiveAffiliation(proposer,'株式会社ダミー権限停止');
  const item={...row(3,'株式会社ダミー権限停止'),existingId:own.orgId,enrollNew:true};
  const proposed=await post(base+'/proposals',pToken,{sourceLabel:'synthetic.csv',rows:[item]}).expect(202);
  const id=proposed.body.data.rows[0].changeId;
  await db.admin.query(`update factact.scoped_actor_grants set status='REVOKED',revoked_at=now(),revoked_by_operator_id=$2,revocation_reason='synthetic'
   where actor_operator_id=$1 and object_kind='SUPPORT'`,[proposer,ids.operator]);
  await confirm(id).expect(404);
  await post(base+'/proposals',pToken,{sourceLabel:'synthetic.csv',rows:[item]}).expect(404);
  expect((await get(base+'/queue?mode=REVIEW',rToken).expect(200)).body.data.items).toEqual([]);
  expect((await db.admin.query("select id from factact.service_recipients where recipient_organization_id=$1",[own.orgId])).rowCount).toBe(0);
 });
});
