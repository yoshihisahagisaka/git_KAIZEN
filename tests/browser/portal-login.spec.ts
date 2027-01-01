import {test,expect} from '@playwright/test';
import {type Server} from 'node:http';
import express from 'express';
import {resolve} from 'node:path';
import {freePort} from '../fixtures/database.js';
let server:Server,origin:string;
test.beforeAll(async()=>{
 const app=express();app.use(express.static(resolve('dist/client')));
 app.get('/portal/:slug',(_req,res)=>res.sendFile(resolve('dist/client/index.html')));
 app.get('/requests/:id',(_req,res)=>res.sendFile(resolve('dist/client/index.html')));
 const port=await freePort();origin='http://127.0.0.1:'+port;
 server=await new Promise<Server>(ok=>{const s=app.listen(port,'127.0.0.1',()=>ok(s));});
});
test.afterAll(async()=>{if(server)await new Promise<void>((ok,fail)=>server.close(error=>error?fail(error):ok()));});
// UI-only synthetic transport. The non-SUPERUSER Golden exercises actual
// HTTP/DB/cookie headers; this fixture checks browser UX and deep-link restoration.
test('external email flow and remembered-device restore preserve the requested page',async({page})=>{
 let live=false,remembered=false,resumes=0,verified=0;
 const operator={id:'20000000-0000-4000-8000-000000000001',tenantId:'10000000-0000-4000-8000-000000000001',displayName:'Synthetic Customer',tenantName:'Synthetic Tenant',roles:[],requestPortalOnly:true,readAuthorityMode:'SCOPED'};
 const path='/requests/70000000-0000-4000-8000-000000000001';
 await page.route('**/portal-mode',r=>r.fulfill({json:{external:true,admin:false}}));
 await page.route('**/api/session',r=>r.fulfill(live?{json:{ok:true,data:{operator,csrfToken:'synthetic'}}}:{status:401,json:{ok:false,error:{code:'UNAUTHENTICATED'}}}));
 await page.route('**/auth/portal/resume',r=>{
  resumes++;
  if(remembered){live=true;return r.fulfill({json:{ok:true,data:{}}});}
  return r.fulfill({status:401,json:{ok:false}});
 });
 await page.route('**/auth/portal/start',r=>{
  expect(r.request().postDataJSON()).toEqual({email:'customer@example.invalid'});
  return r.fulfill({status:202,json:{ok:true,data:{}}});
 });
 await page.route('**/auth/portal/verify',r=>{
  expect(r.request().postDataJSON()).toEqual({code:'123456'});
  verified++;live=true;remembered=true;return r.fulfill({json:{ok:true,data:{}}});
 });
 await page.route('**/api/request-contexts',r=>r.fulfill({json:{ok:true,data:[]}}));
 await page.route('**/auth/logout',r=>{live=false;remembered=false;return r.fulfill({json:{ok:true,data:{}}});});
 await page.goto(origin+path);
 await expect(page.getByRole('heading',{name:'メールでログイン'})).toBeVisible();
 await expect(page.getByText('Googleでログイン')).toHaveCount(0);
 await page.getByLabel('招待されたメールアドレス').fill('customer@example.invalid');
 await page.getByRole('button',{name:'確認コードを送信'}).click();
 await page.getByLabel('メールに届いた6桁の確認コード').fill('123456');
 await page.getByRole('button',{name:'ログイン',exact:true}).click();
 await expect(page.getByText('Synthetic Customer / Synthetic Tenant')).toBeVisible();
 expect(verified).toBe(1);expect(page.url()).toBe(origin+path);
 live=false;
 await page.reload();
 await expect(page.getByText('Synthetic Customer / Synthetic Tenant')).toBeVisible();
 expect(resumes).toBeGreaterThanOrEqual(2);expect(verified).toBe(1);expect(page.url()).toBe(origin+path);
 await page.getByRole('button',{name:'ログアウト'}).click();
 await expect(page.getByRole('heading',{name:'メールでログイン'})).toBeVisible();
 await page.reload();await expect(page.getByRole('heading',{name:'メールでログイン'})).toBeVisible();
});
// UI-only regression: keep the internal work screen usable without opening
// customer invitation management. DB authorization is covered by Golden.
test('internal owner sees compact collapsed invitation management only after authorized read',async({page})=>{
 const operator={id:'20000000-0000-4000-8000-000000000001',tenantId:'10000000-0000-4000-8000-000000000001',displayName:'Synthetic Owner',tenantName:'Synthetic Tenant',roles:['ADMIN'],requestPortalOnly:false,readAuthorityMode:'SCOPED'};
 const context={service_id:'30000000-0000-4000-8000-000000000001',contract_profile_id:'40000000-0000-4000-8000-000000000001',
  service_name:'Synthetic service',partner_name:'Synthetic partner'};
 const company='50000000-0000-4000-8000-000000000001';
 const externalPerson={identityId:'60000000-0000-4000-8000-000000000001',displayName:'Synthetic external',
  email:'synthetic@example.invalid',identityState:'ACTIVE'};
 let authorized=true,posts=0;
 await page.setViewportSize({width:1920,height:1000});
 await page.route('**/api/**',r=>{
  if(r.request().method()!=='GET')posts++;
  return r.fulfill({status:403,json:{ok:false,error:{code:'FORBIDDEN'}}});
 });
 await page.route('**/portal-mode',r=>r.fulfill({json:{external:false,admin:true}}));
 await page.route('**/api/session',r=>r.fulfill({json:{ok:true,data:{operator,csrfToken:'synthetic'}}}));
 await page.route('**/api/session/contexts',r=>r.fulfill({json:{ok:true,data:{contexts:[]}}}));
 await page.route('**/api/request-contexts',r=>r.fulfill({json:{ok:true,data:[]}}));
 await page.route('**/api/admin/portal-identities**',r=>authorized
  ?r.fulfill({json:{ok:true,data:{items:[],contexts:[context]}}})
  :r.fulfill({status:403,json:{ok:false,error:{code:'FORBIDDEN'}}}));
 await page.route('**/api/admin/operational-setup?*',r=>authorized
  ?r.fulfill({json:{ok:true,data:{approverId:operator.id,actors:[{id:operator.id,name:operator.displayName,email:'owner@atlib.jp',status:'ACTIVE',canStop:false}],
   organizations:[{id:company,name:context.partner_name}],services:[{id:context.service_id,name:context.service_name,organizationId:company,status:'ACTIVE'}],
   invitations:[],contracts:new URL(r.request().url()).searchParams.has('serviceId')?
    [{id:context.contract_profile_id,version:1,status:'ACTIVE',effective:true,effectiveFrom:'2026-01-01T00:00:00Z',effectiveTo:null}]:[],
   recipients:[],grants:[],channels:[],participants:[]}}})
  :r.fulfill({status:403,json:{ok:false,error:{code:'FORBIDDEN'}}}));
 await page.route('**/api/admin/portal-qualification-people?*',r=>r.fulfill({json:{ok:true,data:{items:[externalPerson],nextCursor:null}}}));
 await page.route('**/api/admin/portal-qualification-views?*',r=>{
  const mode=new URL(r.request().url()).searchParams.get('mode');
  const row={...externalPerson,serviceId:context.service_id,contractProfileId:context.contract_profile_id,
   serviceName:context.service_name,contractPartnerName:context.partner_name,contractVersion:1,
   recipientId:null,recipientName:null,assigned:{read:true,create:true,respond:false},
   effective:{read:true,create:false,respond:false},qualificationState:'EFFECTIVE',effectiveUntil:null};
  return r.fulfill({json:{ok:true,data:{items:mode==='person'?[{...row,role:'CONTRACT_PARTNER'},
   {...row,role:'RECIPIENT',recipientName:'Synthetic recipient',qualificationId:'q1'}]:[],nextCursor:null}}});
 });
 await page.goto(origin+'/');
 await expect(page.getByRole('heading',{name:'問い合わせ・対応状況'})).toBeVisible();
 await expect(page.getByRole('region',{name:'ポータル利用者・利用資格管理'})).toHaveCount(0);
 await expect(page.locator('details.policy-admin').filter({has:page.locator('summary',{hasText:'サービス・担当者・業務権限管理'})})).not.toBeVisible();
 await page.getByRole('button',{name:'管理メニュー',exact:true}).click();
 const setup=page.locator('details.policy-admin').filter({has:page.locator('summary',{hasText:'サービス・担当者・業務権限管理'})});
 await expect(setup).toBeVisible();
 await expect(setup).not.toHaveAttribute('open','');
 await setup.locator('summary').first().click();
 await setup.getByText('社内担当者登録・管理',{exact:true}).click();
 await expect(setup.getByText('（自分・全体管理者）',{exact:false})).toBeVisible();
 await setup.locator('summary').first().click();
 const management=page.getByRole('region',{name:'ポータル利用者・利用資格管理'});
 const toggle=management.getByRole('button',{name:'招待・管理を開く'});
 await expect(toggle).toHaveAttribute('aria-expanded','false');
 await expect(management.getByLabel('氏名',{exact:true})).toHaveCount(0);
 await expect(page.getByRole('heading',{name:'問い合わせ・対応状況'})).toBeVisible();
 const shell=await page.locator('main.internal-shell').boundingBox();
 expect(shell).not.toBeNull();
 expect(shell!.width).toBeLessThanOrEqual(1440);
 expect(shell!.x).toBeGreaterThan(0);
 await toggle.click();
 await expect(management.getByRole('button',{name:'閉じる'})).toHaveAttribute('aria-expanded','true');
 await expect(management.getByLabel('氏名',{exact:true})).toHaveCount(0);
 await expect(management.getByRole('button',{name:'新規招待',exact:true})).toBeDisabled();
 await setup.locator('summary').first().click();
 await setup.getByLabel('契約先企業',{exact:true}).selectOption(company);
 await setup.getByLabel('管理対象サービス').selectOption(context.service_id);
 await toggle.click();
 await expect(management.getByText('該当する利用資格はありません。')).toBeVisible();
 const view=management.getByRole('region',{name:'利用資格の一覧'});
 await view.getByRole('button',{name:'利用者別',exact:true}).click();
 await view.getByLabel('利用者の氏名・メール').fill('Synthetic');
 await view.getByRole('button',{name:'利用者を検索'}).click();
 await view.getByRole('button',{name:'Synthetic external（synthetic@example.invalid）'}).click();
 await expect(view.getByRole('row').filter({hasText:'Synthetic recipient'})).toBeVisible();
 await expect(view.getByRole('row').filter({hasText:'対象指定なし'})).toBeVisible();
 await view.getByRole('button',{name:'サービス・契約別',exact:true}).click();
 await expect(view.getByText('該当する利用資格はありません。')).toBeVisible();
 await management.getByRole('button',{name:'新規招待',exact:true}).click();
 await expect(management.getByLabel('氏名',{exact:true})).toBeVisible();
 await expect(management.getByLabel('招待する立場')).toHaveValue('CONTRACT_PARTNER');
 const form=await management.locator('form').filter({has:page.getByLabel('氏名',{exact:true})}).boundingBox();
 expect(form).not.toBeNull();
 expect(form!.width).toBeLessThanOrEqual(820);
 await page.setViewportSize({width:390,height:844});
 await expect(management.getByLabel('氏名',{exact:true})).toBeVisible();
 const mobileForm=await management.locator('form').filter({has:page.getByLabel('氏名',{exact:true})}).boundingBox();
 expect(mobileForm).not.toBeNull();
 expect(mobileForm!.width).toBeLessThanOrEqual(390);
 await management.getByRole('button',{name:'閉じる'}).click();
 await expect(management.getByLabel('氏名',{exact:true})).toHaveCount(0);
 authorized=false;
 const response=page.waitForResponse(r=>r.url().endsWith('/api/admin/portal-identities')&&r.status()===403);
 await page.reload();
 await response;
 await expect(page.getByRole('heading',{name:'問い合わせ・対応状況'})).toBeVisible();
 await expect(management).toHaveCount(0);
 await expect(setup).toHaveCount(0);
 await expect(page.getByRole('button',{name:'管理メニュー',exact:true})).toHaveCount(0);
 expect(posts).toBe(0);
});

// Existing API contract remains unchanged: ordinary creation supplies its
// audit reason automatically, and explicitly confirms the fixed contract profile.
test('operational setup registers without manual audit reasons for ordinary creation',async({page})=>{
 const operator={id:'20000000-0000-4000-8000-000000000001',tenantId:'10000000-0000-4000-8000-000000000001',displayName:'Synthetic Owner',tenantName:'Synthetic Tenant',roles:['ADMIN'],requestPortalOnly:false,readAuthorityMode:'SCOPED'};
 const writes:{path:string;body:Record<string,unknown>}[]=[];
 const services:{id:string;name:string;organizationId:string;status:string}[]=[];
 const dialogs:string[]=[];
 await page.route('**/api/**',r=>r.fulfill({status:403,json:{ok:false,error:{code:'FORBIDDEN'}}}));
 await page.route('**/portal-mode',r=>r.fulfill({json:{external:false,admin:true}}));
 await page.route('**/api/session',r=>r.fulfill({json:{ok:true,data:{operator,csrfToken:'synthetic'}}}));
 await page.route('**/api/session/contexts',r=>r.fulfill({json:{ok:true,data:{contexts:[]}}}));
 await page.route('**/api/request-contexts',r=>r.fulfill({json:{ok:true,data:[]}}));
 await page.route('**/api/admin/portal-identities',r=>r.fulfill({json:{ok:true,data:{items:[],contexts:[]}}}));
 await page.route('**/api/admin/operational-setup?*',r=>r.fulfill({json:{ok:true,data:{
  approverId:operator.id,actors:[{id:operator.id,name:operator.displayName,email:'owner@atlib.jp',status:'ACTIVE',canStop:false},
   {id:'20000000-0000-4000-8000-000000000002',name:'Synthetic Staff',email:'staff@atlib.jp',status:'ACTIVE',canStop:true}],
  organizations:[],services,invitations:[],contracts:[],recipients:[],grants:[],channels:[],participants:[]}}}));
 await page.route(/\/api\/admin\/operational-setup\/(party|service|invite)$/,r=>{
  const path=new URL(r.request().url()).pathname;
  const body=r.request().postDataJSON() as Record<string,unknown>;
  writes.push({path,body});
  if(path.endsWith('/service'))services.push({id:String(body.serviceId),name:String(body.name),
   organizationId:String(body.organizationId),status:'ACTIVE'});
  return r.fulfill({json:{ok:true,data:{id:body.serviceId??body.id}}});
 });
 page.on('dialog',d=>{dialogs.push(d.message());void d.accept();});
 await page.goto(origin+'/');
 await page.getByRole('button',{name:'管理メニュー',exact:true}).click();
 const setup=page.locator('details.policy-admin').filter({has:page.locator('summary',{hasText:'サービス・担当者・業務権限管理'})});
 await expect(setup).toBeVisible();
 await setup.locator('summary').first().click();
 await setup.getByText('サービス・契約登録',{exact:true}).click();
 const serviceForm=setup.locator('form').filter({has:page.getByLabel('サービス名',{exact:true})});
 await expect(serviceForm.locator('input[name="pcBasis"],input[name="reason"]')).toHaveCount(0);
 await serviceForm.getByLabel('サービス名',{exact:true}).fill('Synthetic Helpdesk');
 await serviceForm.getByLabel('新規契約企業名（既存企業がない場合のみ）').fill('Synthetic Company');
 await serviceForm.getByRole('button',{name:'サービス登録',exact:true}).click();
 await expect.poll(()=>writes.length).toBe(1);
 expect(writes[0]!.path).toBe('/api/admin/operational-setup/service');
 expect(writes[0]!.body).toEqual(expect.objectContaining({
  name:'Synthetic Helpdesk',newOrganization:'Synthetic Company',
  pcBasis:'ヘルプデスク初期契約プロファイル（会社PCの調達・割当業務は対象外）の登録時確認',
  reason:'新規サービス・ヘルプデスク初期契約の登録'}));
 expect(dialogs[0]).toContain('会社PCの調達・割当は対象外、自己レビュー不可');
 await setup.getByText('契約企業・提供企業のみ追加（サービス登録なし）',{exact:true}).click();
 const partyForm=setup.locator('form').filter({has:page.getByLabel('新規契約当事者（提供企業または契約企業）')});
 await expect(partyForm.locator('input[name="reason"]')).toHaveCount(0);
 await partyForm.getByLabel('新規契約当事者（提供企業または契約企業）').fill('Synthetic Provider');
 await partyForm.getByRole('button',{name:'契約当事者を登録',exact:true}).click();
 await expect.poll(()=>writes.length).toBe(2);
 expect(writes[1]!.path).toBe('/api/admin/operational-setup/party');
 expect(writes[1]!.body).toEqual(expect.objectContaining({name:'Synthetic Provider',reason:'契約企業・提供企業の新規登録'}));
 await setup.getByText('社内担当者登録・管理',{exact:true}).click();
 const inviteForm=setup.locator('form').filter({has:page.getByLabel('atLIBメール')});
 await expect(inviteForm.locator('input[name="reason"]')).toHaveCount(0);
 await inviteForm.getByLabel('氏名',{exact:true}).fill('Synthetic Invitee');
 await inviteForm.getByLabel('atLIBメール').fill('invitee@atlib.jp');
 await inviteForm.getByRole('button',{name:'招待登録',exact:true}).click();
 await expect.poll(()=>writes.length).toBe(3);
 expect(writes[2]!.path).toBe('/api/admin/operational-setup/invite');
 expect(writes[2]!.body).toEqual(expect.objectContaining({name:'Synthetic Invitee',email:'invitee@atlib.jp',reason:'社内担当者の新規招待'}));
 const stopForm=setup.locator('form').filter({has:page.getByRole('button',{name:'停止',exact:true})});
 await expect(stopForm.locator('input[name="reason"]')).toHaveCount(0);
});

test('operational setup selects current contract and issues explicitly chosen business permissions',async({page})=>{
 const operator={id:'20000000-0000-4000-8000-000000000001',tenantId:'10000000-0000-4000-8000-000000000001',displayName:'Synthetic Owner',tenantName:'Synthetic Tenant',roles:['ADMIN'],requestPortalOnly:false,readAuthorityMode:'SCOPED'};
 const service={id:'30000000-0000-4000-8000-000000000001',name:'Synthetic Helpdesk',organizationId:'40000000-0000-4000-8000-000000000001',status:'ACTIVE'};
 const contract={id:'50000000-0000-4000-8000-000000000001',version:1,status:'ACTIVE',effective:true,effectiveFrom:'2026-01-01T00:00:00Z',effectiveTo:null};
 const writes:Record<string,unknown>[]=[];const dialogs:string[]=[];
 let failAt=0,accept=true,multipleContracts=false;
 const activeGrant={id:'60000000-0000-4000-8000-000000000001',actorId:operator.id,contractId:contract.id,scope:'SERVICE',recipientId:null,workId:null,object:'SUPPORT',operations:['READ'],status:'ACTIVE',effectiveFrom:contract.effectiveFrom,effectiveUntil:null};
 const revokedGrant={...activeGrant,id:'60000000-0000-4000-8000-000000000002',object:'KNOWLEDGE',status:'REVOKED'};
 await page.route('**/api/**',r=>r.fulfill({status:403,json:{ok:false,error:{code:'FORBIDDEN'}}}));
 await page.route('**/portal-mode',r=>r.fulfill({json:{external:false,admin:true}}));
 await page.route('**/api/session',r=>r.fulfill({json:{ok:true,data:{operator,csrfToken:'synthetic'}}}));
 await page.route('**/api/session/contexts',r=>r.fulfill({json:{ok:true,data:{contexts:[]}}}));
 await page.route('**/api/request-contexts',r=>r.fulfill({json:{ok:true,data:[]}}));
 await page.route('**/api/admin/portal-identities',r=>r.fulfill({json:{ok:true,data:{items:[],contexts:[]}}}));
 await page.route('**/api/admin/operational-setup?*',r=>{
  const active=new URL(r.request().url()).searchParams.get('serviceId')===service.id;
  return r.fulfill({json:{ok:true,data:{approverId:operator.id,actors:[{id:operator.id,name:operator.displayName,email:'owner@atlib.jp',status:'ACTIVE',canStop:false}],
   organizations:[{id:service.organizationId,name:'Synthetic Company'}],services:[service],invitations:[],contracts:active?(multipleContracts?[contract,{...contract,id:'50000000-0000-4000-8000-000000000002',version:2}]:[contract]):[],recipients:[],grants:active?[activeGrant,revokedGrant]:[],channels:[],participants:[]}}});
 });
 await page.route('**/api/admin/scoped-grants',r=>{
  writes.push(r.request().postDataJSON());
  return r.fulfill(writes.length===failAt?{status:409,json:{ok:false,error:{code:'CONFLICT',message:'Synthetic conflict'}}}:{json:{ok:true,data:{}}});
 });
 page.on('dialog',d=>{dialogs.push(d.message());void(accept?d.accept():d.dismiss());});
 await page.goto(origin+'/');
 await page.getByRole('button',{name:'管理メニュー',exact:true}).click();
 const setup=page.locator('details.policy-admin').filter({has:page.locator('summary',{hasText:'サービス・担当者・業務権限管理'})});
 await setup.locator('summary').first().click();
 await setup.getByLabel('契約先企業',{exact:true}).selectOption(service.organizationId);
 await setup.getByLabel('管理対象サービス').selectOption(service.id);
 await setup.getByText('サービス対象・業務権限割当て',{exact:true}).click();
 await expect(setup.getByLabel('適用する契約')).toHaveCount(0);
 await expect(setup.locator('input[name="reason"]')).toHaveCount(0);
 await expect(setup.getByRole('button',{name:'業務権限一覧',exact:true})).toBeVisible();
 await expect(setup.getByText('取消済み',{exact:true})).toHaveCount(0);
 await setup.getByRole('button',{name:'業務権限一覧',exact:true}).click();
 const grantList=page.getByRole('dialog',{name:'業務権限一覧'});
 await expect(grantList.getByRole('button',{name:'Synthetic Ownerの問い合わせ・対応権限を取消'})).toBeVisible();
 await expect(grantList.getByRole('row').filter({hasText:'取消済み'})).not.toBeVisible();
 await grantList.getByText('取消済みなどの履歴',{exact:true}).click();
 await expect(grantList.getByRole('row').filter({hasText:'取消済み'})).toBeVisible();
 await grantList.getByRole('button',{name:'閉じる',exact:true}).click();
 await expect(grantList).toHaveCount(0);
 await expect(setup.getByRole('checkbox',{name:'問い合わせ・対応 参照',exact:true})).not.toBeChecked();
 await expect(setup.getByRole('checkbox',{name:'顧客情報 承認',exact:true})).not.toBeChecked();
 const form=setup.locator('form').filter({has:page.getByRole('button',{name:'業務権限を発行',exact:true})});
 async function select(){
  await form.getByLabel('担当者',{exact:true}).selectOption(operator.id);
  await form.getByLabel('対象範囲').selectOption('SERVICE');
  await form.getByRole('checkbox',{name:'問い合わせ・対応 参照',exact:true}).check();
  await form.getByRole('checkbox',{name:'問い合わせ・対応 登録',exact:true}).check();
  await form.getByRole('checkbox',{name:'顧客情報 参照',exact:true}).check();
 }
 await select();accept=false;
 await form.getByRole('button',{name:'業務権限を発行',exact:true}).click();
 expect(writes).toHaveLength(0);
 accept=true;
 await form.getByRole('button',{name:'業務権限を発行',exact:true}).click();
 await expect(setup.getByRole('status').filter({hasText:'業務権限の発行を完了'})).toBeVisible();
 expect(writes).toHaveLength(2);
 expect(writes[0]).toEqual(expect.objectContaining({actorOperatorId:operator.id,serviceId:service.id,contractProfileId:contract.id,scope:{kind:'SERVICE'},objectKind:'SUPPORT',operations:['READ','CREATE'],effectiveUntil:null,reason:'管理画面で明示選択した業務権限の発行'}));
 expect(writes[1]).toEqual(expect.objectContaining({actorOperatorId:operator.id,serviceId:service.id,contractProfileId:contract.id,scope:{kind:'SERVICE'},objectKind:'REGISTRY',operations:['READ'],effectiveFrom:writes[0]!.effectiveFrom}));
 expect(writes[0]!.requestId).not.toBe(writes[1]!.requestId);
 expect(dialogs[1]).toContain('Synthetic Helpdesk');
 expect(dialogs[1]).toContain('問い合わせ・対応：参照・登録');
 expect(dialogs[1]).toContain('顧客情報：参照');
 await select();
 await form.getByRole('checkbox',{name:'手順書 参照',exact:true}).check();
 failAt=4;
 await form.getByRole('button',{name:'業務権限を発行',exact:true}).click();
 await expect(setup.getByRole('alert')).toContainText('完了確認済み：問い合わせ・対応。未確定：顧客情報。未実行：手順書');
 expect(writes).toHaveLength(4);
 await setup.getByText('顧客からの対応依頼（受付・返信担当者）',{exact:true}).click();
 await expect(setup.getByText('社内の業務権限とは別の設定',{exact:false})).toBeVisible();
 await page.setViewportSize({width:390,height:844});
 await expect(form.getByRole('checkbox',{name:'問い合わせ・対応 参照',exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
 const contractWarning=setup.getByRole('status').filter({hasText:'現在有効な契約が一意に確定できません。'});
 // Wait for the previous read-back before testing a genuinely ambiguous contract.
 await expect(contractWarning).toHaveCount(0);
 multipleContracts=true;
 await setup.getByRole('button',{name:'管理一覧を更新',exact:true}).click();
 await expect(contractWarning).toBeVisible();
 await select();
 await expect(form.getByRole('button',{name:'業務権限を発行',exact:true})).toBeDisabled();
 expect(writes).toHaveLength(4);
});

// Layout-only receipt/detail fixture; existing PG Browser/Golden tests keep the
// real authority, idempotency, persistence, and independent review assertions.
test('internal operator workspace keeps response above fold and preserves draft while navigating',async({page})=>{
 const operator={id:'20000000-0000-4000-8000-000000000001',tenantId:'10000000-0000-4000-8000-000000000001',displayName:'Synthetic Operator',tenantName:'Synthetic Tenant',roles:[],requestPortalOnly:false,readAuthorityMode:'SCOPED'};
 const serviceId='40000000-0000-4000-8000-000000000001';
 const work={workId:'70000000-0000-4000-8000-000000000001',serviceId,contractProfileId:'50000000-0000-4000-8000-000000000001',serviceRecipientId:'60000000-0000-4000-8000-000000000001',title:'合成担当者さんからの問い合わせ',status:'OPEN',nextAction:'問い合わせ内容を確認する',waiting:false,followUpAt:null,updatedAt:'2026-12-24T01:00:00Z',lifecycleRevision:0,recordRevision:0,canUpdate:true,registryOrganizationId:null,canClose:false,canReopen:false};
 const entry={id:'80000000-0000-4000-8000-000000000001',revision:1,kind:'RESPONSE',occurredAt:work.updatedAt,responseText:'合成対応履歴',disposition:'INVESTIGATING',canCorrect:false};
 let writes=0;
 await page.setViewportSize({width:1440,height:900});
 await page.route('**/api/**',r=>{
  if(r.request().method()!=='GET')writes++;
  return r.fulfill({status:403,json:{ok:false,error:{code:'FORBIDDEN'}}});
 });
 await page.route('**/portal-mode',r=>r.fulfill({json:{external:false,admin:false}}));
 await page.route('**/api/session',r=>r.fulfill({json:{ok:true,data:{operator,csrfToken:'synthetic'}}}));
 await page.route('**/api/session/contexts',r=>r.fulfill({json:{ok:true,data:{contexts:[]}}}));
 await page.route('**/api/request-contexts',r=>r.fulfill({json:{ok:true,data:[]}}));
 await page.route('**/api/scoped/support-service-contexts?*',r=>r.fulfill({json:{ok:true,data:{items:[{id:serviceId,name:'合成ヘルプデスク',canReceive:true}],nextCursor:null}}}));
 await page.route('**/api/scoped/support-work?*',r=>r.fulfill({json:{ok:true,data:{items:[work],nextCursor:null}}}));
 await page.route('**/api/scoped/support-work/'+work.workId,r=>r.fulfill({json:{ok:true,data:work}}));
 await page.route('**/api/scoped/support-work/'+work.workId+'/history?*',r=>r.fulfill({json:{ok:true,data:{work,entries:[entry],nextCursor:null}}}));
 await page.route('**/api/scoped/support-work/'+work.workId+'/web-receipts',r=>r.fulfill({json:{ok:true,data:{items:[],nextCursor:null,canCorrect:false}}}));
 await page.route('**/api/scoped/support-work/'+work.workId+'/related-inquiries',r=>r.fulfill({json:{ok:true,data:{items:[],canEdit:false,eventId:'90000000-0000-4000-8000-000000000001'}}}));
 await page.goto(origin+'/');
 const nav=page.getByRole('navigation',{name:'許可された対応'});
 await expect(nav.getByRole('button',{name:'対応一覧',exact:true})).toHaveAttribute('aria-current','page');
 await expect(nav.getByRole('button',{name:'管理メニュー',exact:true})).toHaveCount(0);
 await expect(page.getByRole('region',{name:'問い合わせ受付'})).toHaveCount(0);
 await expect(page.getByRole('region',{name:'顧客企業の連絡先管理'})).toHaveCount(0);
 await page.getByRole('button',{name:/合成担当者さんからの問い合わせ/}).click();
 const detail=page.getByRole('region',{name:'選択した対応の詳細'});
 const form=detail.getByRole('region',{name:'対応の記録'});
 await expect(form.getByLabel('対応内容')).toBeVisible();
 await expect(detail.getByRole('region',{name:'Web受付原文'})).toHaveCount(0);
 await expect(detail.getByRole('region',{name:'関連問い合わせ'})).toHaveCount(0);
 await expect(form.getByRole('button',{name:'対応を記録'})).toBeInViewport({ratio:1});
 await form.getByLabel('対応内容').fill('未保存の合成入力');
 await form.getByLabel('次回確認予定').fill('2026-12-25T14:00');
 await detail.getByText('関連問い合わせを確認',{exact:true}).click();
 await expect(detail.getByRole('region',{name:'関連問い合わせ'})).toBeVisible();
 await detail.getByText('関連問い合わせを確認',{exact:true}).click();
 await expect(form.getByLabel('対応内容')).toHaveValue('未保存の合成入力');
 await nav.getByRole('button',{name:'受付・保留',exact:true}).click();
 await expect(page.getByRole('region',{name:'問い合わせ受付',exact:true})).toBeVisible();
 await expect(form).toHaveCount(0);
 await nav.getByRole('button',{name:'対応一覧',exact:true}).click();
 await expect(form.getByLabel('対応内容')).toHaveValue('未保存の合成入力');
 await expect(form.getByLabel('次回確認予定')).toHaveValue('2026-12-25T14:00');
 await expect(detail.getByRole('region',{name:'対応履歴'})).toContainText('合成対応履歴');
 await page.setViewportSize({width:390,height:844});
 await expect(form.getByLabel('対応内容')).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 expect(writes).toBe(0);
});
