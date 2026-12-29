import {test,expect,type Page,type APIRequestContext} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {inflateRawSync} from 'node:zlib';
import type {Server} from 'node:http';
import pino from 'pino';
import {ids,testDatabase,freePort} from '../fixtures/database.js';
import {withTenant} from '../../apps/web/src/server/persistence/database.js';
import {PgJoinRepository} from '../../apps/web/src/server/persistence/join-repository.js';
import {PgIdentityStore} from '../../apps/web/src/server/persistence/identity-store.js';
import {PgScopedAccessReader} from '../../apps/web/src/server/persistence/scoped-access-reader.js';
import {PgSupportUnitOfWork} from '../../apps/web/src/server/persistence/support-repository.js';
import {PgProcedurePageStore} from '../../apps/web/src/server/persistence/procedure-page-store.js';
import {PgServiceRequestStore} from '../../apps/web/src/server/persistence/service-request-store.js';
import {SupportCommands} from '../../packages/application/src/support-commands.js';
import {SupportQueries} from '../../packages/application/src/support-queries.js';
import {tokenHash} from '../../apps/web/src/server/auth/pkce.js';
import {createApp} from '../../apps/web/src/server/app.js';
import type {Config} from '../../apps/web/src/server/config.js';

const at='2026-11-09T00:00:00.000Z',issuer='https://seed.example.invalid';
let db:Awaited<ReturnType<typeof testDatabase>>,server:Server,origin:string,identity:PgIdentityStore,procedures:PgProcedurePageStore;
test.use({timezoneId:'Asia/Tokyo'});
test.beforeAll(async()=>{
 test.setTimeout(120_000);
 db=await testDatabase();const port=await freePort();origin='http://127.0.0.1:'+port;
 const config:Config={nodeEnv:'test',port,origin,databaseUrl:'postgresql://test-only',oidcSessionDatabaseUrl:'postgresql://test-oidc',databaseSsl:false,
  issuer:'https://accounts.google.com',clientId:'test',clientSecret:'test',redirectUri:origin+'/auth/callback'};
 identity=new PgIdentityStore(db.runtime,db.oidc);
 const reader=new PgScopedAccessReader(db.runtime,{now:()=>at}),uow=new PgSupportUnitOfWork(db.runtime);
 procedures=new PgProcedurePageStore(db.runtime,{now:()=>at});
 // No Teams dispatcher, public external ingress or Web Push transport.
 const app=createApp(config,identity,{authorizationUrl:()=>'',verifyCallback:async()=>({issuer,subject:'unused'})},pino({level:'silent'}),
  undefined,{commands:new SupportCommands(uow,{now:()=>at,id:randomUUID},reader),queries:new SupportQueries(uow)},undefined,
  reader,undefined,reader,undefined,undefined,undefined,undefined,procedures,new PgServiceRequestStore(db.runtime));
 server=await new Promise<Server>(resolve=>{const s=app.listen(port,'127.0.0.1',()=>resolve(s));});
});
test.afterAll(async()=>{
 if(server)await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
 await db?.close();
});
async function actor(name:string,portalOnly=false){
 const id=randomUUID(),token='d1-'+randomUUID(),csrf='csrf-'+token;
 await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status,request_portal_only) values($1,$2,$3,$4,'ACTIVE',$5)",
  [id,ids.tenant,id+'@example.invalid',name,portalOnly]);
 await db.admin.query('insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,is_login_default) values($1,$2,$3,$4,true)',[issuer,token,ids.tenant,id]);
 await identity.createVerifiedSession(tokenHash(token),{tenantId:ids.tenant,operatorId:id},csrf,{issuer,subject:token});
 return {id,token,csrf};
}
async function grant(actorId:string,object:string,operations:string[]){
 const id=randomUUID();
 await db.admin.query("insert into factact.scoped_actor_grants(id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id) values($1,$2,$3,$4,$5,'SERVICE',$6,$7,'2026-11-01T00:00:00Z',$8)",
  [id,ids.tenant,actorId,ids.service,ids.contract,object,operations,ids.operator]);
 return id;
}
async function post(request:APIRequestContext,csrf:string,path:string,body:object,status=200){
 const r=await request.post(origin+'/api'+path,{headers:{Origin:origin,'x-csrf-token':csrf},data:body});
 expect(r.status(),path).toBe(status);
 return (await r.json()).data;
}
async function openWork(page:Page){
 await page.goto(origin);
 await page.getByRole('region',{name:'許可された対応一覧'}).getByRole('button',{name:/田中 一郎さんからの問い合わせ/}).click();
 const detail=page.getByRole('region',{name:'選択した対応の詳細'});
 await expect(detail.getByRole('region',{name:'対応履歴'})).toBeVisible();
 return detail;
}
function worksheet(bytes:Buffer){
 for(let off=0;bytes.readUInt32LE(off)===0x04034b50;){
  const size=bytes.readUInt32LE(off+18),nameLen=bytes.readUInt16LE(off+26),extra=bytes.readUInt16LE(off+28);
  const name=bytes.subarray(off+30,off+30+nameLen).toString(),start=off+30+nameLen+extra;
  if(name==='xl/worksheets/sheet1.xml')return inflateRawSync(bytes.subarray(start,start+size)).toString();
  off=start+size;
 }
 throw Error('Missing XLSX worksheet');
}

test('D1 synthetic SONIX operational acceptance: reception, approved procedure, response, request exchange, handoff, close/reopen and report',async({page,browser})=>{
 test.setTimeout(180_000);await db.reset();
 const a=await actor('D1受付担当A'),b=await actor('D1引継ぎ担当B'),partner=await actor('D1 SONIX担当',true);
 const readGrant=await grant(a.id,'SUPPORT',['CREATE','READ','UPDATE','APPROVE']);
 await grant(a.id,'REGISTRY',['READ']);await grant(a.id,'PROCEDURE',['READ']);
 await grant(b.id,'SUPPORT',['READ','UPDATE','APPROVE']);await grant(b.id,'REGISTRY',['READ']);
 await withTenant(db.runtime,ids.tenant,c=>new PgJoinRepository(c,ids.tenant).ensureOrganizationRecipient(randomUUID(),ids.service,ids.organization));
 // Seed Person is JOINING; this synthetic caller must be ACTIVE for B5 matching.
 await db.admin.query("update factact.people set lifecycle_status='ACTIVE' where tenant_id=$1 and id=$2",[ids.tenant,ids.person]);
 await db.admin.query("insert into factact.contact_points(id,tenant_id,person_id,display_phone,normalized_phone,source,observed_at,verification_state) values($1,$2,$3,'090-0000-0041','09000000041','synthetic',now()-interval '1 day','UNVERIFIED')",[randomUUID(),ids.tenant,ids.person]);
 const manual=await procedures.create(ids.tenant,ids.operator,{requestId:randomUUID(),scopeKind:'SERVICE',serviceId:ids.service,category:'PROCEDURE',title:'D1合成公開手順',bodyText:'【対応手順】\n1. 接続状態を確認\nhttps://example.invalid/manual',sortOrder:10,reason:'合成検証'});
 await procedures.changeStatus(ids.tenant,ids.operator,manual.id,'PUBLISHED',{requestId:randomUUID(),expectedRevision:1,reason:'合成承認'});
 await procedures.create(ids.tenant,ids.operator,{requestId:randomUUID(),scopeKind:'SERVICE',serviceId:ids.service,category:'FAQ',title:'D1未公開手順',bodyText:'合成下書き',sortOrder:20,reason:'合成検証'});
 const partnerOrg=randomUUID(),roster=randomUUID(),objectId=randomUUID();
 await db.admin.query("insert into factact.organizations(id,tenant_id,name,status) values($1,$2,'D1 synthetic partner','ACTIVE')",[partnerOrg,ids.tenant]);
 await db.admin.query("insert into factact.service_request_channels(tenant_id,service_id,contract_profile_id,provider_party_id,partner_party_id,enabled,teams_enabled) values($1,$2,$3,$4,$5,true,true)",[ids.tenant,ids.service,ids.contract,ids.organization,partnerOrg]);
 await db.admin.query("insert into factact.service_request_participants(tenant_id,service_id,contract_profile_id,actor_operator_id,party_role,can_create,can_read,can_respond,enabled) values($1,$2,$3,$4,'PROVIDER',true,true,true,true),($1,$2,$3,$5,'PARTNER',true,true,true,true)",[ids.tenant,ids.service,ids.contract,a.id,partner.id]);
 await db.admin.query("insert into factact.service_request_teams_recipients(id,tenant_id,service_id,contract_profile_id,object_id,display_name,enabled) values($1,$2,$3,$4,$5,'D1 synthetic mention',true)",[roster,ids.tenant,ids.service,ids.contract,objectId]);
 await page.context().addCookies([{name:'factact_session',value:a.token,url:origin,httpOnly:true}]);
 page.on('dialog',d=>void d.accept());
 await page.goto(origin+'/support/cti?tel=090-0000-0041');
 await expect(page).toHaveURL(origin+'/support/cti');
 const lookup=page.getByRole('region',{name:'顧客検索と問い合わせ履歴'});
 await lookup.getByRole('button',{name:/Example株式会社.*電話番号一致/}).click();
 const hints=lookup.getByRole('region',{name:'電話番号からの担当者候補'});
 await expect(hints.getByRole('button',{name:'この担当者で新規対応'})).toHaveCount(1);
 expect((await db.admin.query('select count(*)::int n from factact.support_events')).rows).toEqual([{n:0}]);
 await hints.getByRole('button',{name:'この担当者で新規対応'}).click();
 const intake=page.getByRole('region',{name:'問い合わせ受付'}),form=intake.getByRole('region',{name:'登録済み問い合わせ者の受付'});
 await expect(form.getByLabel('問い合わせ者',{exact:true})).toHaveValue(ids.person);
 await expect(form.getByLabel('今回の発信番号（不明・非通知は空欄）')).toHaveValue('09000000041');
 await form.getByLabel('問い合わせ分類').selectOption('NETWORK');
 await form.getByLabel('問い合わせ内容').fill('D1合成ネットワーク相談');
 await form.getByRole('button',{name:'受付して対応を開始'}).click();
 await expect(intake.getByText(/受付記録を作成しました。/)).toBeVisible();
 const event=(await db.admin.query<{id:string}>('select id from factact.support_events where created_by_operator_id=$1',[a.id])).rows[0]!.id;
 const work=(await db.admin.query<{id:string}>('select id from factact.work where support_event_id=$1',[event])).rows[0]!.id;
 expect((await page.request.get(origin+'/api/scoped/support-work/'+work)).status()).toBe(404);
 const beneficiary=intake.getByRole('region',{name:'支援対象企業を確認'});
 await beneficiary.getByLabel('実際の支援対象企業').selectOption(ids.organization);
 await beneficiary.getByLabel('確認した内容・理由').fill('D1合成支援対象確認');
 await beneficiary.getByRole('checkbox',{name:'上記の企業が今回の支援対象であると確認しました（会員資格の確認ではありません）'}).check();
 await beneficiary.getByRole('button',{name:'支援対象の確認を記録'}).click();
 await expect(beneficiary.getByText(/支援対象企業の確認記録を保存しました/)).toBeVisible();

 let detail=await openWork(page);
 const response=detail.getByRole('region',{name:'対応の記録'});
 await response.getByLabel('対応内容').fill('D1初回対応・接続確認');
 await detail.getByRole('button',{name:'手順書・トーク・FAQを検索'}).click();
 const dialog=page.getByRole('dialog',{name:'手順書・FAQ'});
 await dialog.getByRole('button',{name:'D1合成公開手順'}).click();
 await expect(dialog.getByRole('region',{name:'公開手順書の内容'})).toContainText('接続状態を確認');
 await expect(dialog.getByRole('link',{name:'https://example.invalid/manual'})).toHaveAttribute('href','https://example.invalid/manual');
 await dialog.getByRole('button',{name:'閉じる',exact:true}).click();
 await expect(response.getByLabel('対応内容')).toHaveValue('D1初回対応・接続確認');
 expect((await db.admin.query('select count(*)::int n from factact.support_work_records where work_id=$1',[work])).rows).toEqual([{n:0}]);
 await response.getByLabel('対応後の状態').selectOption('MONITORING');
 await response.getByLabel('次回確認予定').fill('2026-11-10T10:00');
 await response.getByRole('button',{name:'対応を記録',exact:true}).click();
 await expect(detail.getByRole('region',{name:'対応履歴'})).toContainText('D1初回対応・接続確認');
 const workPath='/scoped/support-work/'+work;
 const summary=async()=>{const r=await page.request.get(origin+'/api'+workPath);expect(r.status()).toBe(200);return (await r.json()).data;};
 const current=await summary();
 const escalation=await post(page.request,a.csrf,workPath+'/escalations',{requestId:randomUUID(),expectedLifecycleRevision:current.lifecycleRevision,kind:'REQUEST',
  target:'D1専門担当',requested:'ネットワーク調査',reason:'通常案内で未解決'});
 const beforeRequest=(await db.admin.query('select status,lifecycle_revision,work_owner_operator_id,follow_up_at from factact.work where id=$1',[work])).rows;
 const requestId=randomUUID(),ctx={serviceId:ids.service,contractProfileId:ids.contract};
 await post(page.request,a.csrf,'/requests',{...ctx,id:requestId,type:'INVESTIGATION_REQUEST',content:'D1合成調査依頼',
  teams:{mode:'SELECTED',recipientIds:[roster]}},201);
 const partnerContext=await browser.newContext();
 try{
  await partnerContext.addCookies([{name:'factact_session',value:partner.token,url:origin,httpOnly:true}]);
  const p=partnerContext.request;
  expect((await p.get(origin+'/api/scoped/support-work/'+work)).status()).toBe(403);
  expect((await p.get(origin+'/api/support-work/'+work+'/procedure-pages')).status()).toBe(403);
  const inbox=await p.get(origin+'/api/request-notifications',{params:ctx});expect(inbox.status()).toBe(200);
  expect((await inbox.json()).data).toMatchObject({unread:1,items:[{requestId,read:false}]});
  await post(p,partner.csrf,'/requests/'+requestId+'/acknowledge',{throughRevision:0});
  expect((await (await p.get(origin+'/api/requests/'+requestId)).json()).data).toMatchObject({status:'PENDING'});
  await post(p,partner.csrf,'/requests/'+requestId+'/responses',{commandId:randomUUID(),expectedRevision:0,status:'IN_PROGRESS',comment:'D1調査中'});
  await post(p,partner.csrf,'/requests/'+requestId+'/responses',{commandId:randomUUID(),expectedRevision:1,status:'COMPLETED',comment:'D1調査回答'});
  const reverse=randomUUID();
  await post(p,partner.csrf,'/requests',{...ctx,id:reverse,type:'CALL_REQUEST',content:'D1合成折返し依頼'},201);
  await post(page.request,a.csrf,'/requests/'+reverse+'/responses',{commandId:randomUUID(),expectedRevision:0,status:'COMPLETED',comment:'D1折返し完了'});
 }finally{await partnerContext.close();}
 expect((await (await page.request.get(origin+'/api/requests/'+requestId)).json()).data).toMatchObject({status:'COMPLETED',revision:2});
 expect((await db.admin.query('select parent_work_id from factact.service_requests where id=$1',[requestId])).rows).toEqual([{parent_work_id:null}]);
 expect((await db.admin.query('select selection,recipient_ids from factact.service_request_teams_intents where request_id=$1',[requestId])).rows).toEqual([{selection:'SELECTED',recipient_ids:[roster]}]);
 expect((await db.admin.query('select count(*)::int n from factact.service_request_teams_attempts')).rows).toEqual([{n:0}]);
 expect((await db.admin.query('select status,lifecycle_revision,work_owner_operator_id,follow_up_at from factact.work where id=$1',[work])).rows).toEqual(beforeRequest);
 const latest=await summary();
 await post(page.request,a.csrf,workPath+'/escalations',{requestId:randomUUID(),expectedLifecycleRevision:latest.lifecycleRevision,kind:'RESULT',escalationEventId:escalation.id,reason:'D1専門調査の回答を記録'});

 detail=await openWork(page);
 await detail.getByRole('button',{name:'担当者を引き継ぐ'}).click();
 const handoff=detail.getByRole('region',{name:'担当者の引継ぎ'});
 await handoff.getByLabel('引継ぎ先').selectOption(b.id);
 await handoff.getByLabel('引継ぎ理由').fill('D1次シフトへ引継ぎ');
 await handoff.getByRole('button',{name:'引継ぎを記録'}).click();
 await expect(detail.getByText('担当者を引き継ぎました。')).toBeVisible();
 expect((await db.admin.query('select work_owner_operator_id from factact.work where id=$1',[work])).rows).toEqual([{work_owner_operator_id:b.id}]);

 const nextContext=await browser.newContext();
 try{
  await nextContext.addCookies([{name:'factact_session',value:b.token,url:origin,httpOnly:true}]);
  const next=await nextContext.newPage();next.on('dialog',d=>void d.accept());
  const d=await openWork(next);
  await expect(d.getByRole('region',{name:'対応履歴'})).toContainText('D1初回対応・接続確認');
  await d.getByRole('region',{name:'対応の記録'}).getByLabel('対応内容').fill('D1復旧を確認');
  await d.getByRole('button',{name:'対応を完了'}).click();
  const close=d.getByRole('region',{name:'対応完了の確認'});
  await close.getByLabel('終了理由').fill('D1復旧・残責任なし');
  await close.getByRole('checkbox',{name:'残る対応責任が終了したことを確認しました'}).check();
  await close.getByRole('button',{name:'完了を記録'}).click();
  await expect(d.getByText('対応を完了しました。')).toBeVisible();
  await d.getByRole('button',{name:'対応を再開'}).click();
  const reopen=d.getByRole('region',{name:'対応再開の確認'});
  await reopen.getByLabel('再開理由').fill('D1再発確認');
  await reopen.getByLabel('再開後の次回確認予定').fill('2026-11-11T11:00');
  await reopen.getByRole('button',{name:'再開を記録'}).click();
  await expect(d.getByText('対応を再開しました。')).toBeVisible();
  await d.getByRole('region',{name:'対応の記録'}).getByLabel('対応内容').fill('D1再発対応後に復旧確認');
  await d.getByRole('button',{name:'対応を完了'}).click();
  const final=d.getByRole('region',{name:'対応完了の確認'});
  await final.getByLabel('終了理由').fill('D1最終確認・責任終了');
  await final.getByRole('checkbox',{name:'残る対応責任が終了したことを確認しました'}).check();
  await final.getByRole('button',{name:'完了を記録'}).click();
  await expect(d.getByText('対応を完了しました。')).toBeVisible();
 }finally{await nextContext.close();}
 expect((await db.admin.query('select count(*)::int n from factact.support_work_close_decisions where work_id=$1',[work])).rows).toEqual([{n:2}]);
 for(const [decision,reason] of [['DEFERRED',''],['NOT_APPLICABLE','D1案内対象外']] as const){
  const r=await post(page.request,a.csrf,'/scoped/support-intake/existing-caller',{requestId:randomUUID(),serviceId:ids.service,
   caller:{kind:'EXISTING',personId:ids.person},symptom:'D1 '+decision,decision,reason,
   intakeMetadata:{channel:'PHONE',callerPhone:null,category:null}},201);
  expect(r.workId).toBeNull();
  await post(page.request,a.csrf,'/scoped/support-intake/events/'+r.eventId+'/beneficiary',{requestId:randomUUID(),serviceId:ids.service,expectedRevision:0,
   kind:'CONFIRMED',organizationId:ids.organization,humanConfirmed:true,reason:'D1確認'});
 }
 expect((await db.admin.query('select count(*)::int n from factact.work')).rows).toEqual([{n:1}]);
 await page.goto(origin);
 await page.getByRole('button',{name:'実績出力',exact:true}).click();
 const exportPanel=page.getByRole('region',{name:'問い合わせ対応実績のExcel出力'});
 await exportPanel.getByRole('button',{name:'出力条件を指定'}).click();
 await exportPanel.getByLabel('受付日（開始）').fill('2026-11-09');
 await exportPanel.getByLabel('受付日（終了・当日を含む）').fill('2026-11-09');
 const [download]=await Promise.all([page.waitForEvent('download'),exportPanel.getByRole('button',{name:'Excel出力（.xlsx）'}).click()]);
 const file=await download.path();if(!file)throw Error('Missing XLSX');
 const sheet=worksheet(await readFile(file));
 expect(sheet).toContain('D1再発対応後に復旧確認');expect(sheet).toContain('D1引継ぎ担当B');
 expect(sheet).toContain('09000000041');expect(sheet).toContain('D1最終確認・責任終了');
 expect(sheet).toContain('受付のみ（判断保留）');expect(sheet).toContain('対応不要（Workなし）');
 expect(sheet).toContain('<autoFilter ref="A1:W4"/>');
 expect(sheet).not.toContain('D1調査回答'); // request detail is not a Work response
 await db.admin.query("update factact.scoped_actor_grants set status='REVOKED',revoked_at=now(),revoked_by_operator_id=$2,revocation_reason='D1終了' where id=$1",[readGrant,ids.operator]);
 expect((await page.request.get(origin+'/api'+workPath)).status()).toBe(404);
 const denied=await page.request.post(origin+'/api/scoped/support-report/xlsx',{headers:{Origin:origin,'x-csrf-token':a.csrf},data:{serviceId:ids.service,receivedFrom:'2026-11-08T15:00:00Z',receivedUntil:'2026-11-09T15:00:00Z'}});
 expect(denied.status()).toBe(404);
});

test('K2 knowledge capture, independent review and next Work reference preserve draft and authority',async({page,browser})=>{
 test.setTimeout(150_000);await db.reset();
 const a=await actor('K2受付担当'),b=await actor('K2確認担当'),c=await actor('K2参照専用');
 await grant(a.id,'SUPPORT',['CREATE','READ','UPDATE']);await grant(a.id,'REGISTRY',['READ']);
 await grant(a.id,'KNOWLEDGE',['READ','CREATE']);
 await grant(b.id,'SUPPORT',['READ']);await grant(b.id,'KNOWLEDGE',['READ','REVIEW','APPROVE']);
 const readerGrant=await grant(c.id,'KNOWLEDGE',['READ']);
 await withTenant(db.runtime,ids.tenant,client=>new PgJoinRepository(client,ids.tenant).ensureOrganizationRecipient(randomUUID(),ids.service,ids.organization));
 await db.admin.query("update factact.people set lifecycle_status='ACTIVE' where tenant_id=$1 and id=$2",[ids.tenant,ids.person]);
 await page.context().addCookies([{name:'factact_session',value:a.token,url:origin,httpOnly:true}]);
 page.on('dialog',d=>void d.accept());await page.goto(origin);
 const input={requestId:randomUUID(),serviceId:ids.service,caller:{kind:'EXISTING',personId:ids.person},symptom:'K2合成接続相談',
  decision:'REQUIRED',reason:'K2対応開始',intakeMetadata:{channel:'PHONE',callerPhone:null,category:'NETWORK'}};
 const first=await post(page.request,a.csrf,'/scoped/support-intake/existing-caller',input,201);
 await post(page.request,a.csrf,'/scoped/support-intake/events/'+first.eventId+'/beneficiary',{requestId:randomUUID(),serviceId:ids.service,
  expectedRevision:0,kind:'CONFIRMED',organizationId:ids.organization,humanConfirmed:true,reason:'K2合成支援対象確認'});
 const detail=await openWork(page),response=detail.getByRole('region',{name:'対応の記録'});
 await response.getByLabel('対応内容').fill('K2合成対応：接続状態の確認で解決');
 await response.getByLabel('次回確認予定').fill('2026-11-10T10:00');
 await response.getByRole('button',{name:'対応を記録',exact:true}).click();
 await expect(detail.getByRole('region',{name:'対応履歴'})).toContainText('K2合成対応：接続状態の確認で解決');
 const recorded=(await db.admin.query<{id:string}>("select id from factact.support_work_records where work_id=$1 and kind='RESPONSE'",[first.workId])).rows[0]!.id;
 const capture=detail.getByRole('region',{name:'対応からナレッジを蓄積'});
 await capture.getByRole('button',{name:'ナレッジ候補を登録'}).click();
 await capture.getByLabel('出典の対応記録').selectOption(recorded);
 await capture.getByLabel('ナレッジのタイトル').fill('K2接続確認の知識');
 await capture.getByRole('button',{name:'ひな形を挿入'}).click();
 await expect(capture.getByLabel('再利用する知識')).toHaveValue(/【発生状況】/);
 await capture.getByLabel('再利用する知識').fill('【確認方法】\nK2接続状態を確認する。');
 const before=(await db.admin.query('select id,status,lifecycle_revision,follow_up_at from factact.work order by id')).rows;
 await capture.getByRole('button',{name:'候補として蓄積'}).click();
 await expect(capture.getByRole('status')).toContainText('ナレッジ候補として蓄積しました。');
 const candidate=(await db.admin.query<{id:string}>("select id from factact.knowledge_candidates where source_work_id=$1 and source_record_id=$2",[first.workId,recorded])).rows[0]!.id;
 const readerContext=await browser.newContext(),reviewerContext=await browser.newContext();
 try{
  await readerContext.addCookies([{name:'factact_session',value:c.token,url:origin,httpOnly:true}]);
  const r=await readerContext.newPage();await r.goto(origin);
  const serviceList=await r.request.get(origin+'/api/scoped/knowledge/services');expect(serviceList.status()).toBe(200);
  expect((await serviceList.json()).data).toEqual({items:[{id:ids.service,name:'情シスKAIZEN'}],nextCursor:null});
  await r.getByRole('button',{name:'Knowledge — ナレッジ',exact:true}).click();
  const library=r.getByRole('dialog',{name:'Knowledge 管理'});
  await library.getByLabel('ナレッジの対象サービス').selectOption(ids.service);
  await expect(library.getByText('該当するナレッジはありません。')).toBeVisible();
  await expect(library.getByRole('button',{name:'自分の候補・履歴'})).toHaveCount(0);
  expect((await r.request.get(origin+'/api/scoped/support-work/'+first.workId)).status()).toBe(404);

  await reviewerContext.addCookies([{name:'factact_session',value:b.token,url:origin,httpOnly:true}]);
  const review=await reviewerContext.newPage();review.on('dialog',d=>void d.accept());await review.goto(origin);
  await review.getByRole('button',{name:'Knowledge — ナレッジ',exact:true}).click();
  const manager=review.getByRole('dialog',{name:'Knowledge 管理'});
  await manager.getByLabel('ナレッジの対象サービス').selectOption(ids.service);
  await manager.getByRole('button',{name:'確認待ち候補'}).click();
  await expect(manager.getByRole('heading',{name:'K2接続確認の知識'})).toBeVisible();
  await expect(manager.getByText(new RegExp(first.workId))).toBeVisible();
  await manager.getByRole('button',{name:'承認する'}).click();
  await manager.getByLabel('確認理由').fill('K2根拠と公開範囲を確認');
  await manager.getByRole('checkbox',{name:/根拠・適用条件を確認し/}).check();
  await manager.getByRole('button',{name:'承認を確定'}).click();
  await expect(manager.getByText('ナレッジの確認記録を保存しました。')).toBeVisible();
  await library.getByLabel('キーワード').fill('K2接続');
  await library.getByRole('button',{name:'検索・更新'}).click();
  await expect(library.getByRole('heading',{name:'K2接続確認の知識'})).toBeVisible();
  await expect(library).not.toContainText(first.workId);
  await expect(library).not.toContainText('K2根拠と公開範囲を確認');
  expect((await db.admin.query('select id,status,lifecycle_revision,follow_up_at from factact.work order by id')).rows).toEqual(before);

  const next=await post(page.request,a.csrf,'/scoped/support-intake/new-caller-in-organization',{...input,requestId:randomUUID(),
   caller:{kind:'NEW',organizationId:ids.organization,displayName:'K2次の問い合わせ者',distinctPersonConfirmed:false},
   symptom:'K2別問い合わせ'},201);
  await post(page.request,a.csrf,'/scoped/support-intake/events/'+next.eventId+'/beneficiary',{requestId:randomUUID(),serviceId:ids.service,
   expectedRevision:0,kind:'CONFIRMED',organizationId:ids.organization,humanConfirmed:true,reason:'K2次の支援対象確認'});
  await page.goto(origin);
  await page.getByRole('region',{name:'許可された対応一覧'}).getByRole('button',{name:/K2次の問い合わせ者さんからの問い合わせ/}).click();
  const nextDetail=page.getByRole('region',{name:'選択した対応の詳細'});
  const nextResponse=nextDetail.getByRole('region',{name:'対応の記録'});
  await nextResponse.getByLabel('対応内容').fill('K2未保存の対応入力');
  await nextDetail.getByRole('button',{name:'ナレッジを検索・参照'}).click();
  const reference=page.getByRole('dialog',{name:'対応中のナレッジ'});
  await reference.getByLabel('キーワード').fill('接続');
  await reference.getByRole('button',{name:'検索・更新'}).click();
  await expect(reference.getByRole('heading',{name:'K2接続確認の知識'})).toBeVisible();
  await expect(reference.getByText('K2接続状態を確認する。',{exact:false})).toBeVisible();
  await expect(reference.getByRole('button',{name:'自分の候補・履歴'})).toHaveCount(0);
  await reference.getByRole('button',{name:'閉じる',exact:true}).click();
  await expect(nextResponse.getByLabel('対応内容')).toHaveValue('K2未保存の対応入力');
  expect((await db.admin.query('select count(*)::int n from factact.support_work_records where work_id=$1',[next.workId])).rows).toEqual([{n:0}]);
  expect((await db.admin.query('select count(*)::int n from factact.knowledge_candidate_reviews where candidate_id=$1',[candidate])).rows).toEqual([{n:1}]);
  await db.admin.query("update factact.scoped_actor_grants set status='REVOKED',revoked_at=now(),revoked_by_operator_id=$2,revocation_reason='K2終了' where id=$1",[readerGrant,ids.operator]);
  await library.getByRole('button',{name:'検索・更新'}).click();
  await expect(library.getByRole('alert')).toContainText('閲覧権限を確認してください。');
  await expect(library.getByRole('heading',{name:'K2接続確認の知識'})).toHaveCount(0);
 }finally{await reviewerContext.close();await readerContext.close();}
});
