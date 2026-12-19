import {randomUUID} from 'node:crypto';
import {beforeAll,beforeEach,afterAll,describe,it,expect} from 'vitest';
import request from 'supertest';
import pino from 'pino';
import {ids,testDatabase} from '../fixtures/database.js';
import {PgScopedAccessReader} from '../../apps/web/src/server/persistence/scoped-access-reader.js';
import {PgSupportUnitOfWork} from '../../apps/web/src/server/persistence/support-repository.js';
import {PgIdentityStore} from '../../apps/web/src/server/persistence/identity-store.js';
import {SupportCommands} from '../../packages/application/src/support-commands.js';
import {SupportQueries} from '../../packages/application/src/support-queries.js';
import {tokenHash} from '../../apps/web/src/server/auth/pkce.js';
import {createApp} from '../../apps/web/src/server/app.js';
import type {Operator} from '../../packages/domain/src/operator.js';
const at='2026-11-09T00:00:00.000Z',issuer='https://accounts.google.com';
const internal:Operator={id:ids.operator,tenantId:ids.tenant,displayName:'Internal',tenantName:'Development',roles:['ADMIN','OPERATOR','REVIEWER']};
const config={nodeEnv:'test' as const,port:8080,origin:'http://localhost:5173',databaseUrl:'postgresql://test',
 oidcSessionDatabaseUrl:'postgresql://test-oidc',databaseSsl:false,issuer:issuer as 'https://accounts.google.com',clientId:'test',clientSecret:'test',redirectUri:'http://localhost:5173/auth/callback'};
let db:Awaited<ReturnType<typeof testDatabase>>,reader:PgScopedAccessReader,identity:PgIdentityStore,commands:SupportCommands,scoped:SupportCommands,app:ReturnType<typeof createApp>;
let a:Operator,b:Operator,c:Operator,workId:string,recordId:string;
async function actor(token:string):Promise<Operator>{
 const id=randomUUID();
 await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status) values($1,$2,$3,$4,'ACTIVE')",[id,ids.tenant,token+'@example.invalid',token]);
 await db.admin.query("insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,is_login_default) values($1,$2,$3,$4,true)",[issuer,token,ids.tenant,id]);
 await identity.createVerifiedSession(tokenHash(token),{tenantId:ids.tenant,operatorId:id},'csrf-'+token,{issuer,subject:token});
 return {id,tenantId:ids.tenant,displayName:token,tenantName:'Development',roles:[]};
}
async function grant(actor:Operator,kind:string,ops:string[]){
 const id=randomUUID();
 await db.admin.query("insert into factact.scoped_actor_grants(id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id) values($1,$2,$3,$4,$5,'SERVICE',$6,$7,'2026-11-01T00:00:00Z',$8)",[id,ids.tenant,actor.id,ids.service,ids.contract,kind,ops,ids.operator]);
 return id;
}
const post=(token:string,path:string,body:object,csrf='csrf-'+token)=>request(app).post('/api'+path).set('Cookie','factact_session='+token).set('Origin',config.origin).set('x-csrf-token',csrf).send(body);
const search=(token:string,mode:string,q='')=>post(token,'/scoped/knowledge/search',{serviceId:ids.service,mode,q,cursor:null});
const propose=(token:string,body:object,id=workId)=>post(token,'/scoped/support-work/'+id+'/knowledge-candidates',body);
const review=(token:string,id:string,body:object)=>post(token,'/scoped/knowledge/'+id+'/review',body);
const draft=()=>({requestId:randomUUID(),sourceRecordId:recordId,title:'接続確認の知識',content:'【確認方法】\n接続状態を確認する。'});
beforeAll(async()=>{
 db=await testDatabase({migrationAsNonSuperuser:true});identity=new PgIdentityStore(db.runtime,db.oidc);reader=new PgScopedAccessReader(db.runtime,{now:()=>at});
 const uow=new PgSupportUnitOfWork(db.runtime);commands=new SupportCommands(uow,{id:randomUUID,now:()=>at});
 scoped=new SupportCommands(uow,{id:randomUUID,now:()=>at},reader);
 app=createApp(config,identity,{authorizationUrl:()=>'',verifyCallback:async()=>({issuer,subject:'unused'})},pino({level:'silent'}),undefined,{commands:scoped,queries:new SupportQueries(uow)},undefined,reader);
},60_000);
beforeEach(async()=>{
 await db.reset();a=await actor('knowledge-author');b=await actor('knowledge-reviewer');c=await actor('knowledge-reader');
 const event=await commands.createEvent(internal,{requestId:randomUUID(),personId:ids.person,serviceId:ids.service,symptom:'合成相談'});
 const w=await commands.evaluate(internal,event.id,'REQUIRED','確認必要');if(!w.work)throw Error('missing Work');workId=w.work.id;
 await commands.recordBeneficiary(internal,event.id,{kind:'CONFIRMED',requestId:randomUUID(),expectedRevision:0,organizationId:ids.organization,reason:'合成支援対象確認'});
 await grant(a,'SUPPORT',['READ','UPDATE']);
 recordId=(await scoped.recordScopedSupportResponse(a,workId,{requestId:randomUUID(),expectedLifecycleRevision:0,expectedRecordRevision:0,responseText:'合成対応結果',disposition:'MONITORING',followUpAt:'2026-11-10T00:00:00Z'})).id;
},60_000);
afterAll(async()=>{await db?.close();});
describe('K1 canonical Knowledge accumulation and independent review',()=>{
 it('requires independent knowledge grants, captures real provenance, approves service-safe text, and retires without changing Work',async()=>{
  const input=draft();
  await propose('knowledge-author',input).expect(404);
  await grant(a,'KNOWLEDGE',['READ','CREATE','REVIEW','APPROVE']);await grant(b,'SUPPORT',['READ']);await grant(b,'KNOWLEDGE',['READ','REVIEW','APPROVE']);await grant(c,'KNOWLEDGE',['READ']);
  await request(app).post('/api/scoped/knowledge/search').send({}).expect(401);
  await post('knowledge-author','/scoped/support-work/'+workId+'/knowledge-candidates',input,'bad').expect(403);
  await propose('knowledge-author',{...input,actorId:b.id}).expect(400);
  await propose('knowledge-author',{...input,sourceRecordId:randomUUID()}).expect(409);
  const before=(await db.admin.query('select * from factact.work where id=$1',[workId])).rows;
  const created=(await propose('knowledge-author',input).expect(201)).body.data;
  expect(created.id).toBe(input.requestId);
  expect((await propose('knowledge-author',input).expect(201)).body.data).toEqual(created);
  await propose('knowledge-author',{...input,title:'異なる内容'}).expect(409);
  expect((await db.admin.query('select source_work_id,source_record_id,source_decision_id,source_evidence_id from factact.knowledge_candidates where id=$1',[created.id])).rows)
   .toEqual([{source_work_id:workId,source_record_id:recordId,source_decision_id:null,source_evidence_id:null}]);
  expect((await search('knowledge-reader','APPROVED').expect(200)).body.data.items).toEqual([]);
  await search('knowledge-reader','OWN').expect(404);
  expect((await search('knowledge-author','OWN').expect(200)).body.data.items).toEqual([expect.objectContaining({id:created.id,sourceWorkId:workId,status:'CANDIDATE'})]);
  expect((await search('knowledge-reviewer','REVIEW').expect(200)).body.data.items).toEqual([expect.objectContaining({id:created.id,canReview:true})]);
  const approval={requestId:randomUUID(),decision:'APPROVED',reason:'合成資料・公開範囲を確認',safeForService:true};
  await review('knowledge-author',created.id,approval).expect(404);
  await review('knowledge-reader',created.id,approval).expect(404);
  await review('knowledge-reviewer',created.id,{...approval,safeForService:false}).expect(400);
  await review('knowledge-reviewer',created.id,approval).expect(200);
  await review('knowledge-reviewer',created.id,approval).expect(200);
  const library=(await search('knowledge-reader','APPROVED','接続').expect(200)).body.data.items;
  expect(library).toEqual([expect.objectContaining({id:created.id,status:'APPROVED',content:input.content,sourceWorkId:null,sourceRecordId:null,reviewReason:null,canReview:false})]);
  expect((await search('knowledge-reader','APPROVED','見つからない').expect(200)).body.data.items).toEqual([]);
  await review('knowledge-reviewer',created.id,{requestId:randomUUID(),decision:'RETIRED',reason:'古い知識を公開停止',safeForService:false}).expect(200);
  expect((await search('knowledge-reader','APPROVED').expect(200)).body.data.items).toEqual([]);
  expect((await search('knowledge-author','OWN').expect(200)).body.data.items).toEqual([expect.objectContaining({status:'RETIRED'})]);
  expect((await db.admin.query('select * from factact.work where id=$1',[workId])).rows).toEqual(before);
  expect((await db.admin.query('select count(*)::int n from factact.knowledge_candidate_reviews')).rows).toEqual([{n:2}]);
  await expect(db.runtime.query("delete from factact.knowledge_candidate_reviews")).rejects.toMatchObject({code:'42501'});
 });
 it('blocks stale response provenance, hides approved knowledge when the source response is corrected and honors revocation',async()=>{
  await grant(a,'KNOWLEDGE',['READ','CREATE']);await grant(b,'SUPPORT',['READ']);await grant(b,'KNOWLEDGE',['READ','REVIEW','APPROVE']);const g=await grant(c,'KNOWLEDGE',['READ']);
  const input=draft();await propose('knowledge-author',input).expect(201);
  const approval={requestId:randomUUID(),decision:'APPROVED',reason:'合成確認',safeForService:true};
  await review('knowledge-reviewer',input.requestId,approval).expect(200);
  const pending=draft();await propose('knowledge-author',pending).expect(201);
  const corrected=await scoped.correctScopedSupportResponse(a,workId,{requestId:randomUUID(),expectedRecordRevision:1,supersedesRecordId:recordId,responseText:'合成訂正結果',correctionReason:'記録訂正'});
  expect((await search('knowledge-reader','APPROVED').expect(200)).body.data.items).toEqual([]);
  await review('knowledge-reviewer',pending.requestId,{...approval,requestId:randomUUID()}).expect(409);
  await propose('knowledge-author',draft()).expect(409);
  await propose('knowledge-author',{...draft(),sourceRecordId:corrected.id}).expect(201);
  await db.admin.query("update factact.scoped_actor_grants set status='REVOKED',revoked_at=now(),revoked_by_operator_id=$2,revocation_reason='停止' where id=$1",[g,ids.operator]);
  await search('knowledge-reader','APPROVED').expect(404);
 });
});
