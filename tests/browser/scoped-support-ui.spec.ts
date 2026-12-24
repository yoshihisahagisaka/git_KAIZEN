import {test,expect,type Page} from '@playwright/test';
import type {Server} from 'node:http';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {inflateRawSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {tokenHash} from '../../apps/web/src/server/auth/pkce.js';
import {PgPublicSupportReceiptStore} from '../../apps/web/src/server/persistence/public-support-receipt.js';
import pino from 'pino';
import {ids,testDatabase,freePort} from '../fixtures/database.js';
import {withTenant} from '../../apps/web/src/server/persistence/database.js';
import {PgJoinRepository,PgJoinUnitOfWork} from '../../apps/web/src/server/persistence/join-repository.js';
import {JoinCommands} from '../../packages/application/src/join-commands.js';
import {JoinQueries} from '../../packages/application/src/join-queries.js';
import {PgExploreSearchUnitOfWork} from '../../apps/web/src/server/persistence/explore-repository.js';
import {ExploreQueries} from '../../packages/application/src/explore-queries.js';
import {PgScopedGrantManager} from '../../apps/web/src/server/persistence/scoped-grant-manager.js';
import {PgIdentityStore} from '../../apps/web/src/server/persistence/identity-store.js';
import {PgScopedAccessReader} from '../../apps/web/src/server/persistence/scoped-access-reader.js';
import {PgRegistryEditStore} from '../../apps/web/src/server/persistence/registry-edit-store.js';
import {PgRegistryReviewReader} from '../../apps/web/src/server/persistence/registry-review-reader.js';
import {RegistryEditCommands} from '../../packages/application/src/registry-edit-commands.js';
import {PgSupportUnitOfWork} from '../../apps/web/src/server/persistence/support-repository.js';
import {SupportCommands} from '../../packages/application/src/support-commands.js';
import {SupportQueries} from '../../packages/application/src/support-queries.js';
import {createApp} from '../../apps/web/src/server/app.js';
import type {Config} from '../../apps/web/src/server/config.js';
import type {Operator} from '../../packages/domain/src/operator.js';

const scopedActor='20000000-0000-4000-8000-000000000095';
const companyB='30000000-0000-4000-8000-000000000095';
const tenantB='10000000-0000-4000-8000-000000000095';
const actorB='20000000-0000-4000-8000-000000000096';
const now='2026-11-09T00:00:00.000Z';
const internal:Operator={id:ids.operator,tenantId:ids.tenant,displayName:'Internal',tenantName:'Development',roles:['ADMIN','OPERATOR','REVIEWER']};
let db:Awaited<ReturnType<typeof testDatabase>>,server:Server|undefined,origin:string;
let closeDatabase:(()=>Promise<void>)|undefined;
let commands:SupportCommands,workA:string,workB:string,grantId:string;

test.use({timezoneId:'Asia/Tokyo'});
// Each test owns the existing disposable database and HTTP server. Unfinished
// reads from an earlier page must not race TRUNCATE on a shared fixture.
test.beforeEach(async()=>{
  db=await testDatabase();closeDatabase=db.close;
  const port=await freePort();origin=`http://127.0.0.1:${port}`;
  const config:Config={nodeEnv:'test',port,origin,databaseUrl:'postgresql://test-only',
    oidcSessionDatabaseUrl:'postgresql://test-oidc',databaseSsl:false,
    issuer:'https://accounts.google.com',clientId:'test-only',clientSecret:'test-only',redirectUri:`${origin}/auth/callback`};
  const uow=new PgSupportUnitOfWork(db.runtime);
  const joinUow=new PgJoinUnitOfWork(db.runtime);
  const exploreUow=new PgExploreSearchUnitOfWork(db.runtime);
  commands=new SupportCommands(uow,{now:()=>now,id:randomUUID});
  const reader=new PgScopedAccessReader(db.runtime,{now:()=>now});
  const app=createApp(config,new PgIdentityStore(db.runtime,db.oidc),{
    authorizationUrl:(login:{state:string})=>`${origin}/auth/callback?code=test-code&state=${login.state}`,
    verifyCallback:async(url:URL,login:{state:string})=>{
      if(url.searchParams.get('code')!=='test-code'||url.searchParams.get('state')!==login.state)throw Error('Test OIDC rejected');
      return {issuer:'https://seed.example.invalid',subject:'external-scoped-ui-actor'};
    },
  },pino({level:'silent'}),
    {commands:new JoinCommands(joinUow,{now:()=>now,id:randomUUID}),queries:new JoinQueries(joinUow)},
    {commands:new SupportCommands(uow,{now:()=>now,id:randomUUID},reader),queries:new SupportQueries(uow)},
    {queries:new ExploreQueries(exploreUow)},reader,new PgScopedGrantManager(db.runtime),reader,
    new RegistryEditCommands(new PgRegistryEditStore(db.runtime)),
    new PgRegistryReviewReader(db.runtime));
  server=await new Promise<Server>(resolve=>{const s=app.listen(port,'127.0.0.1',()=>resolve(s));});
});
test.afterEach(async()=>{
  const currentServer=server,close=closeDatabase;
  server=undefined;closeDatabase=undefined;
  try{
    if(currentServer)await new Promise<void>((resolve,reject)=>currentServer.close(error=>error?reject(error):resolve()));
  }finally{await close?.();}
});
test.beforeEach(async()=>{
  await db.admin.query("insert into factact.organizations(id,tenant_id,name,status) values($1,$2,'Customer B confidential','ACTIVE')",[companyB,ids.tenant]);
  await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status) values($1,$2,'external-ui@example.invalid','External reader','ACTIVE')",[scopedActor,ids.tenant]);
  // Even all three legacy Roles do not turn the SCOPED Actor into INTERNAL_V1.
  for(const role of ['ADMIN','OPERATOR','REVIEWER'])await db.admin.query(
    'insert into factact.operator_roles values($1,$2,$3)',[ids.tenant,scopedActor,role]);
  await db.admin.query(`insert into factact_private.operator_identities
    (issuer,subject,tenant_id,operator_id,is_login_default) values($1,$2,$3,$4,true)`,
    ['https://seed.example.invalid','external-scoped-ui-actor',ids.tenant,scopedActor]);
  const recipientA=await withTenant(db.runtime,ids.tenant,async client=>{
    const repo=new PgJoinRepository(client,ids.tenant);
    return repo.ensureOrganizationRecipient(randomUUID(),ids.service,ids.organization);
  });
  for(const [title,organizationId] of [['Customer A authorized',ids.organization],['Customer B confidential',companyB]] as [string,string][]){
    const event=await commands.createEvent(internal,{requestId:randomUUID(),personId:ids.person,serviceId:ids.service,symptom:title});
    const evaluation=await commands.evaluate(internal,event.id,'REQUIRED','問い合わせ対応');
    if(!evaluation.work)throw Error('Missing SUPPORT Work');
    await commands.recordBeneficiary(internal,event.id,{kind:'CONFIRMED',requestId:randomUUID(),expectedRevision:0,organizationId,reason:'受益企業を確認'});
    if(organizationId===ids.organization)workA=evaluation.work.id;
    else workB=evaluation.work.id;
  }
  grantId=randomUUID();
  await db.admin.query(`insert into factact.scoped_actor_grants
    (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,
     service_recipient_id,object_kind,operations,effective_from,issued_by_operator_id)
    values($1,$2,$3,$4,$5,'SERVICE_RECIPIENT',$6,'SUPPORT',$7,$8,$9)`,
    [grantId,ids.tenant,scopedActor,ids.service,ids.contract,recipientA,['READ'],'2026-11-01T00:00:00.000Z',ids.operator]);
});

async function login(page:Page){
  await page.goto(origin);
  await page.getByRole('link',{name:'Googleでログイン'}).click();
  await expect(page.getByRole('heading',{name:'問い合わせ・対応状況'})).toBeVisible();
}
async function grantRegistryA(operations:string[]=['READ'],actor:string=scopedActor){
  const {rows}=await db.admin.query<{id:string}>(`
    select id from factact.service_recipients
    where tenant_id=$1 and service_id=$2 and recipient_organization_id=$3
      and recipient_type='ORGANIZATION' and status='ACTIVE'`,[ids.tenant,ids.service,ids.organization]);
  if(!rows[0])throw Error('Missing A Organization recipient');
  const id=randomUUID();
  await db.admin.query(`insert into factact.scoped_actor_grants
    (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,
     service_recipient_id,object_kind,operations,effective_from,issued_by_operator_id)
    values($1,$2,$3,$4,$5,'SERVICE_RECIPIENT',$6,'REGISTRY',$7,$8,$9)`,
    [id,ids.tenant,actor,ids.service,ids.contract,rows[0].id,operations,'2026-11-01T00:00:00.000Z',ids.operator]);
  return id;
}

async function pendingRegistryChange(){
  await grantRegistryA(['UPDATE'],ids.operator);
  return new RegistryEditCommands(new PgRegistryEditStore(db.runtime)).proposeDisplayName(
    {tenantId:ids.tenant,actorOperatorId:ids.operator},{serviceId:ids.service,personId:ids.person,
      requestId:randomUUID(),requestKey:randomUUID(),proposedDisplayName:'田中 太郎',
      reason:'利用者による登録表記の訂正申告',expectedRegistryRevision:0});
}

test('scoped read UI shows A only, detail and allowed history; never calls internal broad APIs',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await commands.recordSupportResponse(internal,workA,{requestId:randomUUID(),expectedLifecycleRevision:0,
    expectedRecordRevision:0,responseText:'Customer A response only',disposition:'MONITORING',followUpAt:'2026-11-10T01:00:00.000Z'});
  const requested:string[]=[];
  page.on('request',request=>requested.push(new URL(request.url()).pathname));
  await login(page);
  const list=page.getByRole('region',{name:'許可された対応一覧'});
  // The Work title is intentionally generic (Caller + 問い合わせ); the
  // inquiry symptom is NOT included in the scoped list/read projection.
  await expect(list.locator('.scoped-work-button')).toHaveCount(1);
  await expect(list.getByRole('button',{name:/田中 一郎さんからの問い合わせ/})).toBeVisible();
  await expect(page.getByText('Customer B confidential')).toHaveCount(0);
  await list.locator('.scoped-work-button').click();
  await expect(page.getByRole('region',{name:'選択した対応の詳細'})).toContainText('Customer A response only');
  expect(requested.some(path=>path.startsWith('/api/support')||path.startsWith('/api/home')||path.startsWith('/api/explore'))).toBe(false);
  expect(requested).toContain('/api/scoped/support-work');
  expect(requested).toContain(`/api/scoped/support-work/${workA}/history`);
  const secret=await page.request.get(`${origin}/api/scoped/support-work/${workB}`);
  expect(secret.status()).toBe(404);
});

test('SUPPORT-only actor sees no directory context and never requests REGISTRY API',async({page})=>{
  const requested:string[]=[];
  page.on('request',request=>requested.push(new URL(request.url()).pathname));
  await login(page);
  await page.locator('.scoped-work-button').click();
  await expect(page.getByRole('region',{name:'選択した対応の詳細'})).toContainText('田中 一郎');
  await expect(page.locator('section[aria-label="受益企業の登録情報"]')).toHaveCount(0);
  expect(requested.filter(path=>path.startsWith('/api/scoped/registry/'))).toEqual([]);
});

test('separate REGISTRY READ reveals only confirmed beneficiary A people, with no email or B details',async({page})=>{
  await db.admin.query(`insert into factact.people
    (id,tenant_id,organization_id,display_name,email,lifecycle_status)
    values($1,$2,$3,'B secret person','b-private@example.invalid','ACTIVE')`,
    [randomUUID(),ids.tenant,companyB]);
  await grantRegistryA();
  await login(page);
  await page.locator('.scoped-work-button').click();
  await page.getByText('顧客情報・連絡先',{exact:true}).click();
  const directory=page.getByRole('region',{name:'受益企業の登録情報'});
  await expect(directory).toBeVisible();
  await expect(directory).toContainText('田中 一郎');
  await expect(directory).toContainText('登録手続き中');
  await expect(directory).not.toContainText('B secret person');
  await expect(directory).not.toContainText('b-private@example.invalid');
  await expect(directory.locator('input,textarea')).toHaveCount(0);
  await expect(directory.getByRole('button',{name:'編集'})).toHaveCount(0);
  expect((await page.request.get(`${origin}/api/scoped/registry/organizations/${companyB}/people?serviceId=${ids.service}`)).status()).toBe(404);
});

test('one Registry 保存 creates pending Change without mutating Person or opening customer B',async({page})=>{
  await grantRegistryA(['READ','UPDATE']);
  const requested:string[]=[];
  page.on('request',req=>requested.push(new URL(req.url()).pathname));
  await login(page);
  await page.locator('.scoped-work-button').click();
  await page.getByText('顧客情報・連絡先',{exact:true}).click();
  const directory=page.getByRole('region',{name:'受益企業の登録情報'});
  await expect(directory).toContainText('田中 一郎');
  await directory.getByRole('button',{name:'編集'}).click();
  const form=directory.getByRole('form',{name:'表示名の変更依頼'});
  await form.getByLabel('訂正後の表示名').fill('田中 太郎');
  await form.getByLabel('訂正理由').fill('顧客から登録表記の訂正依頼');
  await form.getByRole('button',{name:'保存'}).click();
  await expect(directory.getByRole('status')).toContainText('確認待ち');
  await expect(directory).toContainText('田中 一郎');
  await expect(directory).not.toContainText('田中 太郎');
  await expect(form).toHaveCount(0);
  expect(requested.filter(path=>path.endsWith('/display-name-proposals'))).toEqual([
    `/api/scoped/registry/people/${ids.person}/display-name-proposals`,
  ]);
  const {rows}=await db.admin.query(`select c.status,c.work_id,c.action_id,r.reason,
    p.display_name from factact.changes c join factact.registry_edit_requests r
    on r.tenant_id=c.tenant_id and r.id=c.registry_edit_request_id
    join factact.people p on p.id=r.target_person_id`);
  expect(rows).toEqual([expect.objectContaining({status:'PROPOSED',work_id:null,
    action_id:null,reason:'顧客から登録表記の訂正依頼',display_name:'田中 一郎'})]);
  expect((await page.request.get(`${origin}/api/scoped/registry/organizations/${companyB}/people?serviceId=${ids.service}`)).status()).toBe(404);
});

test('revocation after opening the Registry edit form fails closed at 保存',async({page})=>{
  const registryGrant=await grantRegistryA(['READ','UPDATE']);
  await login(page);
  await page.locator('.scoped-work-button').click();
  await page.getByText('顧客情報・連絡先',{exact:true}).click();
  const directory=page.getByRole('region',{name:'受益企業の登録情報'});
  await directory.getByRole('button',{name:'編集'}).click();
  const form=directory.getByRole('form',{name:'表示名の変更依頼'});
  await db.admin.query(`update factact.scoped_actor_grants set status='REVOKED',
    revoked_at=now(),revoked_by_operator_id=$1,revocation_reason='Registry edit browser revoke'
    where id=$2`,[ids.operator,registryGrant]);
  await form.getByLabel('訂正後の表示名').fill('変更できない表記');
  await form.getByLabel('訂正理由').fill('取消後の試行');
  await form.getByRole('button',{name:'保存'}).click();
  await expect(directory.getByRole('alert')).toContainText('登録情報を取得できませんでした');
  await expect(directory).not.toContainText('田中 一郎');
  expect((await db.admin.query('select count(*)::integer as n from factact.registry_edit_requests')).rows[0].n).toBe(0);
});

test('revoking REGISTRY READ removes previously visible directory while keeping SUPPORT Work',async({page})=>{
  const registryGrant=await grantRegistryA();
  await login(page);
  await page.locator('.scoped-work-button').click();
  await page.getByText('顧客情報・連絡先',{exact:true}).click();
  await expect(page.getByRole('region',{name:'受益企業の登録情報'})).toContainText('田中 一郎');
  await db.admin.query(`update factact.scoped_actor_grants set status='REVOKED',
    revoked_at=$2,revoked_by_operator_id=$3,revocation_reason='Browser registry revoke'
    where id=$1`,[registryGrant,now,ids.operator]);
  await page.getByRole('button',{name:'一覧を更新'}).click();
  await expect(page.locator('.scoped-work-button')).toHaveCount(1);
  await page.locator('.scoped-work-button').click();
  await expect(page.getByRole('region',{name:'選択した対応の詳細'})).toContainText('田中 一郎');
  await expect(page.locator('section[aria-label="受益企業の登録情報"]')).toHaveCount(0);
  expect((await page.request.get(`${origin}/api/scoped/registry/organizations/${ids.organization}/people?serviceId=${ids.service}`)).status()).toBe(404);
});

test('legacy ADMIN/OPERATOR/REVIEWER Roles cannot bypass internal APIs under the same scoped browser session',async({page})=>{
  await login(page);
  const paths=['/api/home','/api/work','/api/devices','/api/support',
    '/api/support-responsibility','/api/explore/search?q=Customer'];
  for(const path of paths){
    const response=await page.request.get(`${origin}${path}`);
    expect(response.status(),path).toBe(403);
    expect(await response.text()).not.toContain('Customer B confidential');
  }
  const session=await page.request.get(`${origin}/api/session`);
  expect((await session.json()).data.operator).toMatchObject({readAuthorityMode:'SCOPED',roles:[]});
  await expect(page.locator('.scoped-work-button')).toHaveCount(1);
  await page.locator('.scoped-work-button').click();
  await expect(page.getByRole('region',{name:'選択した対応の詳細'})).toContainText('田中 一郎');
});

test('READ-only actor cannot see response or correction controls',async({page})=>{
  await commands.recordSupportResponse(internal,workA,{requestId:randomUUID(),expectedLifecycleRevision:0,
    expectedRecordRevision:0,responseText:'Internal author only',disposition:'MONITORING',followUpAt:'2026-11-10T01:00:00.000Z'});
  await login(page);
  await page.locator('.scoped-work-button').click();
  await expect(page.getByRole('region',{name:'対応履歴'})).toContainText('Internal author only');
  await expect(page.getByRole('region',{name:'対応の記録'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'この記録を訂正'})).toHaveCount(0);
});

test('UPDATE actor records response and appends own text correction; B remains invisible',async({page})=>{
  await db.admin.query('update factact.scoped_actor_grants set operations=$2 where id=$1',
    [grantId,['READ','UPDATE']]);
  await login(page);
  await expect(page.locator('.scoped-work-button')).toHaveCount(1);
  await page.locator('.scoped-work-button').click();
  const form=page.getByRole('region',{name:'対応の記録'});
  await expect(form).toBeVisible();
  await form.getByLabel('対応内容').fill('External A response');
  await form.getByLabel('対応後の状態').selectOption('MONITORING');
  await form.getByLabel('次回確認予定').fill('2026-11-12T15:00');
  await form.getByRole('button',{name:'対応を記録'}).click();
  await expect(page.getByRole('region',{name:'対応履歴'})).toContainText('External A response');
  await page.getByRole('button',{name:'この記録を訂正'}).click();
  const correction=page.getByRole('region',{name:'対応内容の訂正'});
  await correction.getByLabel('訂正後の対応内容').fill('External A corrected text');
  await correction.getByLabel('訂正理由').fill('表現の誤り');
  await correction.getByRole('button',{name:'訂正を追記'}).click();
  const history=page.getByRole('region',{name:'対応履歴'});
  await expect(history).toContainText('External A corrected text');
  await expect(history).toContainText('External A response');
  await expect(history.getByRole('button',{name:'この記録を訂正'})).toHaveCount(1);
  expect((await page.request.get(`${origin}/api/scoped/support-work/${workB}`)).status()).toBe(404);
  await expect(page.getByText('Customer B confidential')).toHaveCount(0);
});

test('revoked UPDATE/READ grant denies an open form and removes the Work after revalidation',async({page})=>{
  await db.admin.query('update factact.scoped_actor_grants set operations=$2 where id=$1',
    [grantId,['READ','UPDATE']]);
  await login(page);
  await page.locator('.scoped-work-button').click();
  const form=page.getByRole('region',{name:'対応の記録'});
  await expect(form).toBeVisible();
  await db.admin.query(`update factact.scoped_actor_grants set status='REVOKED',
    revoked_at=$2,revoked_by_operator_id=$3,revocation_reason='Write revocation browser regression'
    where id=$1`,[grantId,now,ids.operator]);
  await form.getByLabel('対応内容').fill('Should not be persisted');
  await form.getByLabel('次回確認予定').fill('2026-11-12T15:00');
  await form.getByRole('button',{name:'対応を記録'}).click();
  const writeError=page.getByRole('region',{name:'選択した対応の詳細'})
    .getByRole('alert').filter({hasText:'記録できませんでした'});
  await expect(writeError).toBeVisible();
  await writeError.getByRole('button',{name:'最新情報を確認'}).click();
  await expect(page.getByText('現在、閲覧できる対応はありません。')).toBeVisible();
  await expect(form).toHaveCount(0);
  expect((await page.request.get(`${origin}/api/scoped/support-work/${workA}`)).status()).toBe(404);
});

test('revocation removes previously visible Work on revalidation without disclosing B',async({page})=>{
  await login(page);
  await expect(page.locator('.scoped-work-button')).toHaveCount(1);
  await db.admin.query(`update factact.scoped_actor_grants set status='REVOKED',
    revoked_at=$2,revoked_by_operator_id=$3,revocation_reason='Browser regression'
    where id=$1`,[grantId,now,ids.operator]);
  await page.getByRole('button',{name:'一覧を更新'}).click();
  await expect(page.getByText('現在、閲覧できる対応はありません。')).toBeVisible();
  await expect(page.locator('.scoped-work-button')).toHaveCount(0);
  await expect(page.getByText('Customer B confidential')).toHaveCount(0);
  expect((await page.request.get(`${origin}/api/scoped/support-work/${workA}`)).status()).toBe(404);
});

test('switching authorized Tenant discards A data and selects scoped-only empty context',async({page})=>{
  await db.admin.query("insert into factact.tenants(id,name,status) values($1,'External Other Tenant','ACTIVE')",[tenantB]);
  await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status) values($1,$2,'external-other@example.invalid','External alternate','ACTIVE')",[actorB,tenantB]);
  await db.admin.query(`insert into factact_private.operator_identities
    (issuer,subject,tenant_id,operator_id,is_login_default) values($1,$2,$3,$4,false)`,
    ['https://seed.example.invalid','external-scoped-ui-actor',tenantB,actorB]);
  await login(page);
  await expect(page.locator('.scoped-work-button')).toHaveCount(1);
  await page.getByLabel('利用する所属先').selectOption(tenantB);
  await expect(page.getByText('External alternate / External Other Tenant')).toBeVisible();
  await expect(page.getByText('現在、閲覧できる対応はありません。')).toBeVisible();
  await expect(page.locator('.scoped-work-button')).toHaveCount(0);
  await expect(page.getByText('Customer B confidential')).toHaveCount(0);
  expect((await page.request.get(`${origin}/api/scoped/support-work/${workA}`)).status()).toBe(404);
});

test('independent Registry reviewer confirms Person correction in one click without SUPPORT access',async({page})=>{
  const {changeId}=await pendingRegistryChange();
  await grantRegistryA(['REVIEW','APPROVE']);
  await db.admin.query(`update factact.scoped_actor_grants set status='REVOKED',
    revoked_at=now(),revoked_by_operator_id=$1,revocation_reason='Reviewer has no SUPPORT READ'
    where id=$2`,[ids.operator,grantId]);
  await login(page);
  await expect(page.locator('.scoped-work-button')).toHaveCount(0);
  await page.getByRole('button',{name:'顧客情報の変更申請',exact:true}).click();
  const review=page.getByRole('region',{name:'顧客情報の変更申請'});
  await review.getByRole('button',{name:'確認する'}).click();
  await expect(review).toContainText('田中 一郎');
  await expect(review).toContainText('田中 太郎');
  await expect(review).toContainText('利用者による登録表記の訂正申告');
  await expect(review).not.toContainText('Customer B confidential');
  await review.getByRole('button',{name:'確認して確定'}).click();
  await expect(review.locator('.scoped-write-notice')).toContainText('変更を確定しました');
  await expect(review).toContainText('現在確認できる変更依頼はありません。');
  const result=await db.admin.query(`select c.status,c.verified_by_operator_id,
    c.committed_by_operator_id,p.display_name,p.registry_revision
    from factact.changes c join factact.registry_edit_requests r
      on r.tenant_id=c.tenant_id and r.id=c.registry_edit_request_id
    join factact.people p on p.id=r.target_person_id where c.id=$1`,[changeId]);
  expect(result.rows).toEqual([expect.objectContaining({status:'COMMITTED',
    verified_by_operator_id:scopedActor,committed_by_operator_id:scopedActor,
    display_name:'田中 太郎',registry_revision:'1'})]);
});

test('revoked reviewer cannot confirm an already displayed proposal and sees refresh failure',async({page})=>{
  const {changeId}=await pendingRegistryChange();
  const reviewGrant=await grantRegistryA(['REVIEW','APPROVE']);
  await login(page);
  await page.getByRole('button',{name:'顧客情報の変更申請',exact:true}).click();
  const review=page.getByRole('region',{name:'顧客情報の変更申請'});
  await review.getByRole('button',{name:'確認する'}).click();
  await expect(review).toContainText('田中 太郎');
  await db.admin.query(`update factact.scoped_actor_grants set status='REVOKED',
    revoked_at=now(),revoked_by_operator_id=$1,revocation_reason='Revoked after read'
    where id=$2`,[ids.operator,reviewGrant]);
  await review.getByRole('button',{name:'確認して確定'}).click();
  await expect(review.getByRole('alert')).toContainText('確定できなかったか');
  await expect(review).toContainText('現在確認できる変更依頼はありません。');
  expect((await db.admin.query('select status from factact.changes where id=$1',[changeId]))
    .rows[0].status).toBe('PROPOSED');
});

test('REVIEW-only user can return with a real reason and does not update Person',async({page})=>{
  const {changeId}=await pendingRegistryChange();
  await grantRegistryA(['REVIEW']);
  await login(page);
  await page.getByRole('button',{name:'顧客情報の変更申請',exact:true}).click();
  const review=page.getByRole('region',{name:'顧客情報の変更申請'});
  await review.getByRole('button',{name:'確認する'}).click();
  await expect(review).toContainText('田中 太郎');
  await expect(review.getByRole('button',{name:'確認して確定'})).toHaveCount(0);
  await review.getByRole('button',{name:'差し戻し'}).click();
  const form=review.getByRole('form',{name:'変更依頼の差し戻し'});
  await expect(form.getByRole('button',{name:'差し戻す'})).toBeDisabled();
  await form.getByLabel('差し戻し理由（必須）').fill('登録名の表記を確認して再申請してください');
  await form.getByRole('button',{name:'差し戻す'}).click();
  await expect(review.locator('.scoped-write-notice')).toContainText('差し戻しました');
  await expect(review).toContainText('現在確認できる変更依頼はありません。');
  const result=await db.admin.query(`select c.status,c.rejection_reason,
    p.display_name,p.registry_revision from factact.changes c
    join factact.registry_edit_requests r on r.tenant_id=c.tenant_id
      and r.id=c.registry_edit_request_id
    join factact.people p on p.id=r.target_person_id where c.id=$1`,[changeId]);
  expect(result.rows).toEqual([{status:'REJECTED',
    rejection_reason:'登録名の表記を確認して再申請してください',
    display_name:'田中 一郎',registry_revision:'0'}]);
});

test('proposer sees own returned reason and can submit a fresh correction without changing old history',async({page})=>{
  await grantRegistryA(['READ','UPDATE']);
  await grantRegistryA(['REVIEW'],ids.operator);
  const registry=new RegistryEditCommands(new PgRegistryEditStore(db.runtime));
  const initial=await registry.proposeDisplayName({tenantId:ids.tenant,actorOperatorId:scopedActor},
    {serviceId:ids.service,personId:ids.person,requestId:randomUUID(),requestKey:randomUUID(),
      proposedDisplayName:'田中 太郎',reason:'登録名の訂正',expectedRegistryRevision:0});
  await registry.returnDisplayName({tenantId:ids.tenant,actorOperatorId:ids.operator},
    initial.changeId,'旧表記と新表記を確認してください');
  await login(page);
  await page.locator('.scoped-work-button').first().click();
  await page.getByText('顧客情報・連絡先',{exact:true}).click();
  const directory=page.getByRole('region',{name:'受益企業の登録情報'});
  await expect(directory).toContainText('前回の変更依頼：差し戻し');
  await expect(directory).toContainText('旧表記と新表記を確認してください');
  await expect(directory).toContainText('田中 一郎');
  await directory.getByRole('button',{name:'編集'}).click();
  const form=directory.getByRole('form',{name:'表示名の変更依頼'});
  await form.getByLabel('訂正後の表示名').fill('田中 次郎');
  await form.getByLabel('訂正理由').fill('再確認して正式な表示名を申告');
  await form.getByRole('button',{name:'保存'}).click();
  await expect(directory.getByRole('status')).toContainText('確認待ち');
  const {rows}=await db.admin.query(`select c.status,r.proposed_display_name
    from factact.changes c join factact.registry_edit_requests r
    on r.tenant_id=c.tenant_id and r.id=c.registry_edit_request_id
    where r.actor_operator_id=$1 order by c.created_at,c.id`,[scopedActor]);
  expect(rows).toEqual(expect.arrayContaining([
    {status:'REJECTED',proposed_display_name:'田中 太郎'},
    {status:'PROPOSED',proposed_display_name:'田中 次郎'},
  ]));
  expect(rows).toHaveLength(2);
});

test('SONIX P0-A3: SCOPED operator can explicitly receive a new, unlisted caller without cross-customer read',async({page})=>{
 await db.admin.query(`insert into factact.scoped_actor_grants
   (id,tenant_id,actor_operator_id,service_id,contract_profile_id,
    scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
   values($1,$2,$3,$4,$5,'SERVICE','SUPPORT',array['CREATE'],$6,$7)`,[
   randomUUID(),ids.tenant,scopedActor,ids.service,ids.contract,
   '2026-11-01T00:00:00.000Z',ids.operator,
 ]);
 await login(page);
 await page.getByRole('button',{name:'受付・保留',exact:true}).click();
 const form=page.getByRole('region',{name:'問い合わせ受付'});
 await expect(page.getByRole('region',{name:'受付サービスコンテキスト'})).toBeVisible();
 await form.getByRole('button',{name:'問い合わせを受付'}).click();
 await expect(form.getByLabel('サービス',{exact:true})).toHaveCount(0);
 await form.getByLabel('新しい所属・企業名').fill('新規受付の所属先');
 await form.getByLabel('問い合わせ者名').fill('新規受付 担当者');
 await form.getByLabel('問い合わせ内容').fill('初めての問い合わせ');

 await expect(form.getByLabel('判断理由',{exact:true})).toHaveCount(0);
 await form.getByRole('button',{name:'受付して対応を開始'}).click();
 await expect(form.getByRole('status')).toContainText('受付記録を作成しました。');
 const audit=await db.admin.query(`select count(*)::int n from factact.audit_events
   where actor_operator_id=$1 and event_type='SUPPORT_RECEIVED'`,[scopedActor]);
 expect(audit.rows).toEqual([{n:1}]);
 const org=await db.admin.query('select count(*)::int n from factact.organizations where name=$1',
   ['新規受付の所属先']);
 expect(org.rows).toEqual([{n:1}]);
 const observations=await db.admin.query(`select reliability from factact.recipient_observations
   where recorded_by_operator_id=$1`,[scopedActor]);
 expect(observations.rows).toEqual([{reliability:'UNVERIFIED'}]);
 const decisions=await db.admin.query(`select count(*)::int n from factact.support_event_beneficiary_decisions
   where recorded_by_operator_id=$1`,[scopedActor]);
 expect(decisions.rows).toEqual([{n:0}]);
});


test('SONIX P0-A4: human selects beneficiary; Work stays unreadable until independent SUPPORT READ',async({page})=>{
 await db.admin.query(`insert into factact.scoped_actor_grants
  (id,tenant_id,actor_operator_id,service_id,contract_profile_id,
   scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
  values($1,$2,$3,$4,$5,'SERVICE','SUPPORT',$6,$7,$8)`,[
  randomUUID(),ids.tenant,scopedActor,ids.service,ids.contract,
  ['CREATE','UPDATE'],'2026-11-01T00:00:00.000Z',ids.operator,
 ]);
 await login(page);
 await page.getByRole('button',{name:'受付・保留',exact:true}).click();
 const intake=page.getByRole('region',{name:'問い合わせ受付'});
 await expect(page.getByRole('region',{name:'受付サービスコンテキスト'})).toBeVisible();
 await intake.getByRole('button',{name:'問い合わせを受付'}).click();
 await expect(intake.getByLabel('サービス',{exact:true})).toHaveCount(0);
 await intake.getByLabel('新しい所属・企業名').fill('P0-A4顧客候補');
 await intake.getByLabel('問い合わせ者名').fill('P0-A4受付者');
 await intake.getByLabel('問い合わせ内容').fill('接続の相談');

 await expect(intake.getByLabel('判断理由',{exact:true})).toHaveCount(0);
 await intake.getByRole('button',{name:'受付して対応を開始'}).click();
 await expect(intake.getByRole('status')).toContainText('受付記録を作成しました。');
 const target=intake.getByRole('region',{name:'支援対象企業を確認'});
 await expect(target).toContainText('P0-A4顧客候補');
 expect((await db.admin.query(`select count(*)::int n from factact.support_event_beneficiary_decisions
  where recorded_by_operator_id=$1`,[scopedActor])).rows).toEqual([{n:0}]);
 await target.getByLabel('実際の支援対象企業').selectOption({index:1});
 await target.getByLabel('確認した内容・理由').fill('窓口で聞き取った支援先を担当者が再確認');
 await target.getByRole('checkbox',{
  name:'上記の企業が今回の支援対象であると確認しました（会員資格の確認ではありません）',
 }).check();
 await target.getByRole('button',{name:'支援対象の確認を記録'}).click();
 await expect(target.getByRole('status')).toContainText('支援対象企業の確認記録を保存しました。');
 const decisions=(await db.admin.query(`select kind,revision from factact.support_event_beneficiary_decisions
  where recorded_by_operator_id=$1 order by revision`,[scopedActor])).rows;
 expect(decisions).toEqual([{kind:'CONFIRMED',revision:1}]);
 const results=(await db.admin.query(`select reliability from factact.recipient_observations
  where recorded_by_operator_id=$1`,[scopedActor])).rows;
 expect(results).toEqual([{reliability:'UNVERIFIED'}]);
 // The same Actor is still not authorized to see the Work: CREATE+UPDATE
 // does not imply READ on any customer.
 await page.getByRole('button',{name:'対応一覧',exact:true}).click();
 await expect(page.getByRole('region',{name:'許可された対応一覧'})).not.toContainText('P0-A4受付者');
 await db.admin.query(`insert into factact.scoped_actor_grants
  (id,tenant_id,actor_operator_id,service_id,contract_profile_id,
   scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
  values($1,$2,$3,$4,$5,'SERVICE','SUPPORT',array['READ'],$6,$7)`,[
  randomUUID(),ids.tenant,scopedActor,ids.service,ids.contract,
  '2026-11-01T00:00:00.000Z',ids.operator,
 ]);
 await page.getByRole('button',{name:'一覧を更新'}).click();
 const authorized=page.getByRole('region',{name:'許可された対応一覧'});
 await expect(authorized).toContainText('P0-A4受付者');
 await authorized.getByRole('button',{name:/P0-A4受付者/}).click();
 await expect(page.getByRole('heading',{name:'対応の詳細'})).toBeVisible();
});


test('SONIX P0-A5: service-first existing company and Person intake reuses Registry Person',async({page})=>{
 for(const [kind,operations] of [
  ['SUPPORT',['CREATE']],['REGISTRY',['READ']],
 ] as const){
  await db.admin.query(`insert into factact.scoped_actor_grants
   (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,
    object_kind,operations,effective_from,issued_by_operator_id)
   values($1,$2,$3,$4,$5,'SERVICE',$6,$7,$8,$9)`,[
   randomUUID(),ids.tenant,scopedActor,ids.service,ids.contract,kind,operations,
   '2026-11-01T00:00:00.000Z',ids.operator,
  ]);
 }
 const before=(await db.admin.query('select count(*)::int n from factact.people')).rows[0].n;
 await login(page);
 await page.getByRole('button',{name:'受付・保留',exact:true}).click();
 const intake=page.getByRole('region',{name:'問い合わせ受付'});
 await expect(page.getByRole('region',{name:'受付サービスコンテキスト'})).toBeVisible();
 await intake.getByRole('button',{name:'問い合わせを受付'}).click();
 await expect(intake.getByLabel('サービス',{exact:true})).toHaveCount(0);
 await intake.getByLabel('問い合わせ者の登録状況').selectOption('EXISTING');
 const existing=intake.getByRole('region',{name:'登録済み問い合わせ者の受付'});
 await existing.getByLabel('企業名で検索').fill('Example');
 await existing.getByRole('button',{name:'企業を探す'}).click();
 await existing.getByLabel('所属・企業').selectOption(ids.organization);
 await expect(existing.getByLabel('問い合わせ者')).toContainText('田中 一郎');
 await existing.getByLabel('問い合わせ者').selectOption(ids.person);
 await existing.getByLabel('問い合わせ内容').fill('登録済み担当者からの相談');

 await expect(existing.getByLabel('判断理由',{exact:true})).toHaveCount(0);
 await existing.getByRole('button',{name:'受付して対応を開始'}).click();
 await expect(intake.getByRole('status')).toContainText('受付記録を作成しました。');
 const events=(await db.admin.query(`select caller_input_snapshot from factact.support_events
  where created_by_operator_id=$1`,[scopedActor])).rows;
 expect(events).toHaveLength(1);
 expect(events[0].caller_input_snapshot).toMatchObject({kind:'EXISTING',personId:ids.person});
 expect((await db.admin.query('select count(*)::int n from factact.people')).rows[0].n).toBe(before);
 expect((await db.admin.query(`select count(*)::int n from factact.support_event_beneficiary_decisions
  where recorded_by_operator_id=$1`,[scopedActor])).rows).toEqual([{n:0}]);
 await expect(intake.getByRole('region',{name:'支援対象企業を確認'}))
  .toContainText('Example株式会社');
});


test('service reception context filters Work list; READ alone still works',async({page})=>{
 const seen:string[]=[];
 page.on('request',r=>{const url=new URL(r.url());if(url.pathname==='/api/scoped/support-work')seen.push(url.searchParams.get('serviceId')??'');});
 await db.admin.query(`insert into factact.scoped_actor_grants
  (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
  values($1,$2,$3,$4,$5,'SERVICE','SUPPORT',array['CREATE'],$6,$7)`,
  [randomUUID(),ids.tenant,scopedActor,ids.service,ids.contract,'2026-11-01T00:00:00Z',ids.operator]);
 await login(page);
 await expect.poll(()=>seen.includes(ids.service)).toBe(true);
 await expect(page.locator('.scoped-work-button')).toHaveCount(1);
});


test('READ-only service context does not show new reception',async({page})=>{
 const seen:string[]=[];
 page.on('request',r=>{const url=new URL(r.url());if(url.pathname==='/api/scoped/support-work')seen.push(url.searchParams.get('serviceId')??'');});
 await login(page);
 await expect.poll(()=>seen.includes(ids.service)).toBe(true);
 await expect(page.getByRole('region',{name:'受付サービスコンテキスト'})).toContainText('情シスKAIZEN');
 await page.getByRole('button',{name:'受付・保留',exact:true}).click();
 await expect(page.getByRole('button',{name:'問い合わせを受付'})).toHaveCount(0);
 await expect(page.locator('.scoped-work-button')).toHaveCount(1);
});


test('SONIX P0-A6: new Person in existing company uses common reception',async({page})=>{
 for(const [kind,operations] of [
  ['SUPPORT',['CREATE']],['REGISTRY',['READ']],
 ] as const){
  await db.admin.query(`insert into factact.scoped_actor_grants
   (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,
    object_kind,operations,effective_from,issued_by_operator_id)
   values($1,$2,$3,$4,$5,'SERVICE',$6,$7,$8,$9)`,[
   randomUUID(),ids.tenant,scopedActor,ids.service,ids.contract,kind,operations,
   '2026-11-01T00:00:00.000Z',ids.operator,
  ]);
 }
 const before=(await db.admin.query('select count(*)::int n from factact.people')).rows[0].n;
 await login(page);
 await page.getByRole('button',{name:'受付・保留',exact:true}).click();
 const intake=page.getByRole('region',{name:'問い合わせ受付'});
 await expect(page.getByRole('region',{name:'受付サービスコンテキスト'})).toBeVisible();
 await intake.getByRole('button',{name:'問い合わせを受付'}).click();
 await expect(intake.getByLabel('サービス',{exact:true})).toHaveCount(0);
 await intake.getByLabel('問い合わせ者の登録状況').selectOption('EXISTING');
 const existing=intake.getByRole('region',{name:'登録済み問い合わせ者の受付'});
 await existing.getByLabel('企業名で検索').fill('Example');
 await existing.getByRole('button',{name:'企業を探す'}).click();
 await existing.getByLabel('所属・企業').selectOption(ids.organization);
 await expect(existing.getByLabel('問い合わせ者')).toContainText('田中 一郎');
 await existing.getByLabel('問い合わせ者',{exact:true}).selectOption('NEW');
 await existing.getByLabel('新しい問い合わせ者のお名前').fill('P0-A6新規担当者');
 await existing.getByLabel('問い合わせ内容').fill('登録済み担当者からの相談');

 await expect(existing.getByLabel('判断理由',{exact:true})).toHaveCount(0);
 await existing.getByRole('button',{name:'受付して対応を開始'}).click();
 await expect(intake.getByRole('status')).toContainText('受付記録を作成しました。');
 const events=(await db.admin.query(`select caller_input_snapshot from factact.support_events
  where created_by_operator_id=$1`,[scopedActor])).rows;
 expect(events).toHaveLength(1);
 expect(events[0].caller_input_snapshot).toMatchObject({kind:'NEW',organizationId:ids.organization,displayName:'P0-A6新規担当者'});
 expect((await db.admin.query('select count(*)::int n from factact.people')).rows[0].n).toBe(before+1);
 expect((await db.admin.query('select count(*)::int n from factact.people where organization_id=$1 and display_name=$2',[ids.organization,'P0-A6新規担当者'])).rows).toEqual([{n:1}]);
});


test('SONIX pending reception survives reload and starts same Event',async({page})=>{
 await db.admin.query(`insert into factact.scoped_actor_grants
   (id,tenant_id,actor_operator_id,service_id,contract_profile_id,
    scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
   values($1,$2,$3,$4,$5,'SERVICE','SUPPORT',array['CREATE','UPDATE'],$6,$7)`,[
   randomUUID(),ids.tenant,scopedActor,ids.service,ids.contract,
   '2026-11-01T00:00:00.000Z',ids.operator,
 ]);
 await login(page);
 await page.getByRole('button',{name:'受付・保留',exact:true}).click();
 const form=page.getByRole('region',{name:'問い合わせ受付'});
 await form.getByRole('button',{name:'問い合わせを受付'}).click();
 await form.getByLabel('新しい所属・企業名').fill('保留企業');
 await form.getByLabel('問い合わせ者名').fill('保留担当者');
 await form.getByLabel('問い合わせ内容').fill('折り返しの相談');
 await form.getByLabel('担当者による必要性判断').selectOption('DEFERRED');
 await form.getByRole('button',{name:'受付のみ',exact:true}).click();
 await expect(form.getByRole('status')).toContainText('受付記録を作成しました。');
 const events=(await db.admin.query('select id from factact.support_events where created_by_operator_id=$1',[scopedActor])).rows;
 expect(events).toHaveLength(1);
 const eventId=events[0].id;
 expect((await db.admin.query('select count(*)::int n from factact.work where support_event_id=$1',[eventId])).rows).toEqual([{n:0}]);
 await page.reload();
 await page.getByRole('button',{name:'受付・保留',exact:true}).click();
 const held=page.getByRole('region',{name:'保留中の受付'});
 await expect(held).toContainText('保留担当者');
 await expect(held).toContainText('折り返しの相談');
 await held.getByRole('button',{name:'対応を開始',exact:true}).click();
 await expect(form.getByRole('status')).toContainText('Workが作成されました。');
 expect((await db.admin.query('select count(*)::int n from factact.work where support_event_id=$1',[eventId])).rows).toEqual([{n:1}]);
 expect((await db.admin.query('select count(*)::int n from factact.support_events where created_by_operator_id=$1',[scopedActor])).rows).toEqual([{n:1}]);
});


test('scoped approved operator can close and reopen the same Work from the detail',async({page})=>{
 await db.admin.query('update factact.scoped_actor_grants set operations=$2 where id=$1',[grantId,['READ','UPDATE','APPROVE']]);
 await login(page);
 await page.locator('.scoped-work-button').click();
 const detail=page.getByRole('region',{name:'選択した対応の詳細'});
 await detail.getByLabel('対応内容',{exact:true}).fill('案内後に正常動作を確認しました');
 await detail.getByRole('button',{name:'対応を完了',exact:true}).click();
 const close=detail.getByRole('region',{name:'対応完了の確認'});
 await close.getByLabel('終了理由').fill('対応責任が終了した');
 await close.getByLabel('残る対応責任が終了したことを確認しました').check();
 await close.getByRole('button',{name:'完了を記録'}).click();
 await expect(detail.getByRole('button',{name:'対応を再開',exact:true})).toBeVisible();
 await detail.getByRole('button',{name:'対応を再開',exact:true}).click();
 const reopen=detail.getByRole('region',{name:'対応再開の確認'});
 await reopen.getByLabel('再開理由').fill('再問い合わせ');
 await reopen.getByLabel('再開後の次回確認予定').fill('2026-11-10T10:00');
 await reopen.getByRole('button',{name:'再開を記録'}).click();
 await expect(detail.getByRole('button',{name:'対応を完了',exact:true})).toBeVisible();
 expect((await db.admin.query('select status from factact.work where id=$1',[workA])).rows).toEqual([{status:'IN_PROGRESS'}]);
 expect((await db.admin.query('select count(*)::int n from factact.support_work_close_decisions where work_id=$1',[workA])).rows).toEqual([{n:1}]);
});

test('initial import select all applies only to the current review page, supports mixed state and clears on navigation',async({page})=>{
 // UI-only synthetic queue: live Authority and writes are covered separately
 // by initial-organization-import-http.test.ts.
 const first=[randomUUID(),randomUUID()],second=[randomUUID()];
 const item=(id:string,index:number)=>({changeId:id,status:'PROPOSED',sourceLabel:'synthetic.csv',
  row:index+2,name:'ダミー企業 '+index,phone:null,decision:'NEW',existingName:null,rejectionReason:null,
  addPhone:false,enrollNew:true,reason:'合成資料',createdAt:'2026-11-29T00:00:00Z',organizationId:null});
 await page.route('**/api/scoped/support-service-contexts?*',route=>route.fulfill({json:{ok:true,data:{
  items:[{id:ids.service,name:'合成サービス',canReceive:false}],nextCursor:null}}}));
 await page.route('**/api/scoped/initial-import/services/*/queue?*',route=>{
  const q=new URL(route.request().url()).searchParams;
  const more=q.has('cursor');
  const list=q.get('mode')==='REVIEW'?(more?second:first):[];
  return route.fulfill({json:{ok:true,data:{canPropose:false,canReview:true,
   items:list.map(item),nextCursor:q.get('mode')==='REVIEW'&&!more?first[1]:null}}});
 });
 await login(page);
 await page.getByRole('button',{name:'顧客情報',exact:true}).click();
 const queue=page.getByRole('region',{name:'初期情報の確認待ち'});
 await queue.getByRole('button',{name:'確認する',exact:true}).click();
 const all=queue.getByRole('checkbox',{name:'すべて選択（表示中の確認待ち）'});
 const rows=queue.getByRole('checkbox',{name:'内容を確認して一括確定の対象にする'});
 await expect(rows).toHaveCount(2);
 await expect(all).not.toBeChecked();
 await all.check();
 await expect(rows.nth(0)).toBeChecked();await expect(rows.nth(1)).toBeChecked();
 await expect(queue.getByRole('button',{name:'選択した 2 件を一括確定'})).toBeDisabled();
 await rows.nth(0).uncheck();
 await expect(all).not.toBeChecked();
 expect(await all.evaluate(el=>(el as HTMLInputElement).indeterminate)).toBe(true);
 await all.check();
 await all.uncheck();
 await expect(rows.nth(0)).not.toBeChecked();await expect(rows.nth(1)).not.toBeChecked();
 await all.check();
 await queue.getByRole('button',{name:'次へ',exact:true}).click();
 await expect(rows).toHaveCount(1);
 await expect(all).not.toBeChecked();await expect(rows.first()).not.toBeChecked();
});

test('individual company registration uses existing independent confirmation and selected service',async({page,browser})=>{
 const reviewer=randomUUID(),reviewToken='synthetic-manual-'+randomUUID();
 await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status) values($1,$2,'manual-reviewer@example.invalid','Manual reviewer','ACTIVE')",[reviewer,ids.tenant]);
 const issuer='https://seed.example.invalid',subject='manual-reviewer-'+reviewer;
 await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,is_login_default)
  values($1,$2,$3,$4,true)`,[issuer,subject,ids.tenant,reviewer]);
 await new PgIdentityStore(db.runtime,db.oidc).createVerifiedSession(tokenHash(reviewToken),
  {tenantId:ids.tenant,operatorId:reviewer},'synthetic-manual-csrf',{issuer,subject});
 for(const [actor,kind,ops] of [
  [scopedActor,'SUPPORT',['CREATE','READ','UPDATE']],
  [scopedActor,'REGISTRY',['READ','CREATE']],
  [reviewer,'SUPPORT',['READ']],
  [reviewer,'REGISTRY',['READ','REVIEW','APPROVE']],
 ] as const){
  await db.admin.query(`insert into factact.scoped_actor_grants
   (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
   values($1,$2,$3,$4,$5,'SERVICE',$6,$7,'2026-11-01T00:00:00Z',$8)`,[randomUUID(),ids.tenant,actor,ids.service,ids.contract,kind,ops,ids.operator]);
 }
 const company='合成企業 "A", 個別登録';
 page.on('dialog',d=>void d.accept());
 await login(page);
 await page.getByRole('button',{name:'顧客情報',exact:true}).click();
 const entry=page.getByRole('region',{name:'初期情報インポート'});
 await entry.getByRole('button',{name:'会員企業登録・CSV取込',exact:true}).click();
 await entry.getByLabel('企業名',{exact:true}).fill(company);
 await entry.getByLabel('電話番号（任意）',{exact:true}).fill('03-0000-0001');
 await entry.getByRole('button',{name:'入力した企業を照合'}).click();
 await expect(entry.getByText('確認対象 1 行 / 入力エラー 0 行')).toBeVisible();
 await expect(entry.getByText(company,{exact:true})).toBeVisible();
 await entry.getByLabel('2 行の確認').selectOption('NEW');
 await entry.getByLabel('新規と判断する理由').fill('合成会員資料と照合');
 await entry.getByLabel('電話番号も未確認情報として追加').check();
 await entry.getByLabel('取込元資料名').fill('合成個別登録用資料');
 await entry.getByRole('button',{name:'表示中の 1 件を登録申請'}).click();
 await expect(entry.getByText('申請を受け付けました。申請履歴で状態を確認してください。')).toBeVisible();
 expect((await db.admin.query('select id from factact.organizations where name=$1',[company])).rows).toEqual([]);
 const reviewContext=await browser.newContext();
 try{
  await reviewContext.addCookies([{name:'factact_session',value:reviewToken,url:origin,httpOnly:true}]);
  const review=await reviewContext.newPage();review.on('dialog',d=>void d.accept());await review.goto(origin);
  await review.getByRole('button',{name:'顧客情報',exact:true}).click();
  const queue=review.getByRole('region',{name:'初期情報の確認待ち'});
  await queue.getByRole('button',{name:'確認する',exact:true}).click();
  await queue.getByRole('checkbox',{name:'すべて選択（表示中の確認待ち）'}).check();
  await queue.getByLabel('選択した全件の採用・提供先確認の根拠').fill('合成資料により独立確認');
  await queue.getByRole('button',{name:'選択した 1 件を一括確定'}).click();
  await expect(queue.getByText('1 件を確定しました。')).toBeVisible();
 }finally{await reviewContext.close();}
 const recipients=(await db.admin.query(`select r.service_id,r.recipient_type from factact.service_recipients r
  join factact.organizations o on o.tenant_id=r.tenant_id and o.id=r.recipient_organization_id where o.name=$1`,[company])).rows;
 expect(recipients).toEqual([{service_id:ids.service,recipient_type:'ORGANIZATION'}]);
 await page.reload();
 await page.getByRole('button',{name:'受付・保留',exact:true}).click();
 const lookup=page.getByRole('region',{name:'顧客検索と問い合わせ履歴'});
 await lookup.getByLabel('企業名（あいまい検索）').fill(company);
 await lookup.getByRole('button',{name:'顧客検索',exact:true}).click();
 await expect(lookup.getByRole('button',{name:company+' — 企業名一致'})).toBeVisible();
});

test('own received Work without beneficiary survives reload and is resumed without duplicate evaluation',async({page})=>{
 for(const [kind,ops] of [['SUPPORT',['CREATE','READ','UPDATE']],['REGISTRY',['READ']]] as const){
  await db.admin.query(`insert into factact.scoped_actor_grants
   (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
   values($1,$2,$3,$4,$5,'SERVICE',$6,$7,'2026-11-01T00:00:00Z',$8)`,[randomUUID(),ids.tenant,scopedActor,ids.service,ids.contract,kind,ops,ids.operator]);
 }
 await login(page);
 await page.getByRole('button',{name:'受付・保留',exact:true}).click();
 const form=page.getByRole('region',{name:'問い合わせ受付'});
 await form.getByRole('button',{name:'問い合わせを受付'}).click();
 await form.getByLabel('新しい所属・企業名').fill('合成再開企業');
 await form.getByLabel('問い合わせ者名').fill('再開担当者');
 await form.getByLabel('問い合わせ内容').fill('VPN接続を確認');
 await form.getByRole('button',{name:'受付して対応を開始'}).click();
 await expect(form.getByRole('status')).toContainText('受付記録を作成しました。');
 const events=(await db.admin.query('select id from factact.support_events where created_by_operator_id=$1',[scopedActor])).rows;
 expect(events).toHaveLength(1);const eventId=events[0].id;
 const works=(await db.admin.query('select id from factact.work where support_event_id=$1',[eventId])).rows;
 expect(works).toHaveLength(1);
 const originalEval=(await db.admin.query('select id from factact.requirement_evaluations where support_event_id=$1',[eventId])).rows;
 expect(originalEval).toHaveLength(1);
 const reader=new PgScopedAccessReader(db.runtime,{now:()=>now});
 const other=randomUUID();
 await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status,read_authority_mode) values($1,$2,'other-reception@example.invalid','Other reception','ACTIVE','SCOPED')",[other,ids.tenant]);
 await db.admin.query(`insert into factact.scoped_actor_grants
  (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
  values($1,$2,$3,$4,$5,'SERVICE','SUPPORT',array['CREATE','UPDATE'],'2026-11-01T00:00:00Z',$6)`,[randomUUID(),ids.tenant,other,ids.service,ids.contract,ids.operator]);
 expect((await reader.scopedPendingReceipts(ids.tenant,other,ids.service,20,null)).items).toEqual([]);
 const own=(await reader.scopedPendingReceipts(ids.tenant,scopedActor,ids.service,20,null)).items;
 expect(own).toEqual([expect.objectContaining({eventId,workId:works[0].id,canStart:true})]);
 await page.reload();
 await page.getByRole('button',{name:'受付・保留',exact:true}).click();
 const held=page.getByRole('region',{name:'保留中の受付'});
 await expect(held).toContainText('合成再開企業');
 await expect(held.getByRole('button',{name:'支援対象を確認',exact:true})).toHaveCount(1);
 await held.getByRole('button',{name:'支援対象を確認',exact:true}).click();
 const target=form.getByRole('region',{name:'支援対象企業を確認'});
 await target.getByLabel('実際の支援対象企業').selectOption({index:1});
 await target.getByLabel('確認した内容・理由').fill('合成動作確認用の支援対象と確認');
 await target.getByLabel('上記の企業が今回の支援対象であると確認しました（会員資格の確認ではありません）').check();
 await target.getByRole('button',{name:'支援対象の確認を記録'}).click();
 await expect(target.getByText(/支援対象企業の確認記録を保存しました/)).toBeVisible();
 await form.getByRole('button',{name:'対応を開く',exact:true}).click();
 const detail=page.getByRole('region',{name:'選択した対応の詳細'});
 await expect(detail.getByRole('heading',{name:'再開担当者さんからの問い合わせ',exact:true})).toBeVisible();
 await detail.getByRole('button',{name:'問い合わせ履歴に戻る'}).click();
 await expect(held.getByText('保留・支援対象未確認の受付はありません。')).toBeVisible();
 await expect(held.getByRole('button',{name:'支援対象を確認',exact:true})).toHaveCount(0);
 expect((await db.admin.query('select id from factact.support_events where created_by_operator_id=$1',[scopedActor])).rows).toEqual(events);
 expect((await db.admin.query('select id from factact.work where support_event_id=$1',[eventId])).rows).toEqual(works);
 expect((await db.admin.query('select id from factact.requirement_evaluations where support_event_id=$1',[eventId])).rows).toEqual(originalEval);
 await page.getByRole('button',{name:'受付・保留',exact:true}).click();
 const lookup=page.getByRole('region',{name:'顧客検索と問い合わせ履歴'});
 await lookup.getByLabel('企業名（あいまい検索）').fill('合成再開企業');
 await lookup.getByRole('button',{name:'顧客検索',exact:true}).click();
 await lookup.getByRole('button',{name:/合成再開企業.*企業名一致/}).click();
 await expect(lookup.getByRole('button',{name:/再開担当者さんからの問い合わせ/})).toBeVisible();
});

test('A4 real synthetic CSV to independent registration, CTI lookup, support history and Web receipt',async({page,browser})=>{
 test.setTimeout(90_000);
 const reviewer=randomUUID(),reviewToken='synthetic-a4-'+randomUUID();
 await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status) values($1,$2,'a4-reviewer@example.invalid','A4 reviewer','ACTIVE')",[reviewer,ids.tenant]);
 const issuer='https://seed.example.invalid',subject='a4-reviewer-'+reviewer;
 await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,is_login_default)
  values($1,$2,$3,$4,true)`,[issuer,subject,ids.tenant,reviewer]);
 await new PgIdentityStore(db.runtime,db.oidc).createVerifiedSession(tokenHash(reviewToken),
  {tenantId:ids.tenant,operatorId:reviewer},'synthetic-a4-csrf',{issuer,subject});
 for(const [actor,kind,ops] of [
  [scopedActor,'SUPPORT',['CREATE','READ','UPDATE']],
  [scopedActor,'REGISTRY',['READ','CREATE']],
  [reviewer,'SUPPORT',['READ']],
  [reviewer,'REGISTRY',['READ','REVIEW','APPROVE']],
 ] as const){
  await db.admin.query(`insert into factact.scoped_actor_grants
   (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
   values($1,$2,$3,$4,$5,'SERVICE',$6,$7,'2026-11-01T00:00:00Z',$8)`,
   [randomUUID(),ids.tenant,actor,ids.service,ids.contract,kind,ops,ids.operator]);
 }
 const baseline=await db.admin.query('select id,status from factact.work order by id');
 page.on('dialog',d=>void d.accept());
 await login(page);
 await page.getByRole('button',{name:'顧客情報',exact:true}).click();
 const entry=page.getByRole('region',{name:'初期情報インポート'});
 await entry.getByRole('button',{name:'会員企業登録・CSV取込',exact:true}).click();
 await entry.getByLabel('取込ファイル').setInputFiles(fileURLToPath(new URL('../fixtures/initial-import/organizations.csv',import.meta.url)));
 await expect(entry.getByText('確認対象 4 行 / 入力エラー 0 行')).toBeVisible();
 await entry.getByRole('button',{name:'表示中の企業を既存顧客と照合'}).click();
 const rowA=entry.locator('tbody > tr').nth(0);
 const rowC=entry.locator('tbody > tr').nth(3);
 await entry.getByLabel('2 行の確認').selectOption('NEW');
 await expect(rowA.locator('td').first()).toHaveText('2');
 await expect(rowA.locator('input[maxlength="1000"]')).toBeVisible();
 await rowA.locator('input[maxlength="1000"]').fill('合成会員一覧で企業を確認');
 await rowA.getByLabel('電話番号も未確認情報として追加').check();
 await entry.getByLabel('3 行の確認').selectOption('HOLD');
 await entry.getByLabel('4 行の確認').selectOption('HOLD');
 await entry.getByLabel('5 行の確認').selectOption('NEW');
 await expect(rowC.locator('td').first()).toHaveText('5');
 await rowC.locator('input[maxlength="1000"]').fill('合成会員一覧で企業を確認');
 await entry.getByLabel('取込元資料名').fill('synthetic organizations.csv');
 await entry.getByRole('button',{name:'表示中の 2 件を登録申請'}).click();
 await expect(entry.getByText('申請を受け付けました。申請履歴で状態を確認してください。')).toBeVisible();
 expect((await db.admin.query("select count(*)::int n from factact.organizations where name in ('株式会社ダミーA','株式会社ダミーC')")).rows[0].n).toBe(0);
 const reviewContext=await browser.newContext();
 try{
  await reviewContext.addCookies([{name:'factact_session',value:reviewToken,url:origin,httpOnly:true}]);
  const review=await reviewContext.newPage();
  review.on('dialog',d=>void d.accept());
  await review.goto(origin);
  await review.getByRole('button',{name:'顧客情報',exact:true}).click();
  const queue=review.getByRole('region',{name:'初期情報の確認待ち'});
  await queue.getByRole('button',{name:'確認する',exact:true}).click();
  await expect(queue.getByRole('checkbox',{name:'内容を確認して一括確定の対象にする'})).toHaveCount(2);
  await queue.getByRole('checkbox',{name:'すべて選択（表示中の確認待ち）'}).check();
  await queue.getByLabel('選択した全件の採用・提供先確認の根拠').fill('合成資料の二社を独立確認');
  await queue.getByRole('button',{name:'選択した 2 件を一括確定'}).click();
  await expect(queue.getByText('2 件を確定しました。')).toBeVisible();
 }finally{await reviewContext.close();}
 const org=(await db.admin.query<{id:string}>("select id from factact.organizations where name='株式会社ダミーA'")).rows[0]!;
 expect(org.id).toBeTruthy();
 expect((await db.admin.query("select count(*)::int n from factact.organizations where name='株式会社ダミーB'")).rows[0].n).toBe(0);
 expect((await db.admin.query('select normalized_phone,verification_state from factact.contact_points where organization_id=$1',[org.id])).rows)
  .toEqual([{normalized_phone:'0300000000',verification_state:'UNVERIFIED'}]);
 expect((await db.admin.query('select id,status from factact.work order by id')).rows).toEqual(baseline.rows);
 // Same browser session, simulated MOT/TEL URL expansion. Opening is read-only.
 await page.goto(origin+'/support/cti?tel=03-0000-0000');
 await page.getByRole('button',{name:'受付・保留',exact:true}).click();
 const lookup=page.getByRole('region',{name:'顧客検索と問い合わせ履歴'});
 await expect(page.getByRole('region',{name:'電話着信'})).toContainText('0300000000');
 await expect(page).toHaveURL(origin+'/support/cti');
 await lookup.getByRole('button',{name:/株式会社ダミーA.*電話番号一致/}).click();
 await expect(lookup.getByText('閲覧できる直近の対応はありません。')).toBeVisible();
 expect((await db.admin.query('select id,status from factact.work order by id')).rows).toEqual(baseline.rows);
 await expect(page.locator('section[aria-label="Web問い合わせ受付"]')).toHaveCount(1);
 await expect(page.locator('section[aria-label="問い合わせ受付"]')).toHaveCount(1);
 await lookup.getByRole('button',{name:'新規対応',exact:true}).click();
 await expect(page.locator('section[aria-label="Web問い合わせ受付"]')).toHaveCount(0);
 await expect(page.locator('section[aria-label="問い合わせ受付"]')).toHaveCount(1);
 await page.getByRole('button',{name:'受付・保留',exact:true}).click();
 const intake=page.getByRole('region',{name:'問い合わせ受付'});
 const existing=intake.getByRole('region',{name:'登録済み問い合わせ者の受付'});
 await expect(existing.getByLabel('所属・企業')).toHaveValue(org.id);
 await existing.getByLabel('問い合わせ者',{exact:true}).selectOption('NEW');
 await existing.getByLabel('新しい問い合わせ者のお名前').fill('A4合成担当者');
 await existing.getByLabel('問い合わせ内容').fill('A4着信の合成相談');
 await existing.getByRole('button',{name:'受付して対応を開始'}).click();
 await expect(intake.getByText(/受付記録を作成しました。/)).toBeVisible();
 const target=intake.getByRole('region',{name:'支援対象企業を確認'});
 await target.getByLabel('実際の支援対象企業').selectOption(org.id);
 await target.getByLabel('確認した内容・理由').fill('合成相談の支援対象を確認');
 await target.getByLabel('上記の企業が今回の支援対象であると確認しました（会員資格の確認ではありません）').check();
 await target.getByRole('button',{name:'支援対象の確認を記録'}).click();
 await expect(target.getByText(/支援対象企業の確認記録を保存しました/)).toBeVisible();
 await intake.getByRole('button',{name:'受付画面を閉じる',exact:true}).click();
 await expect(page.locator('section[aria-label="Web問い合わせ受付"]')).toHaveCount(1);
 await expect(page.locator('section[aria-label="問い合わせ受付"]')).toHaveCount(1);
 const received=(await db.admin.query<{id:string}>('select id from factact.support_events where created_by_operator_id=$1',[scopedActor])).rows;
 expect(received).toHaveLength(1);
 const receivedId=received[0]!.id;
 expect((await db.admin.query('select count(*)::int n from factact.organizations where id=$1',[org.id])).rows[0].n).toBe(1);
 // Persist a synthetic public source using the existing store (not live Turnstile).
 const publicStore=new PgPublicSupportReceiptStore(db.runtime);
 const submissionId=randomUUID();
 await publicStore.receive({tenantId:ids.tenant,serviceId:ids.service,privacyNoticeVersion:'synthetic-v1'},
  {submissionId,company:'ダミーA株式会社',department:'合成',name:'A4合成担当者',email:'a4@example.invalid',
   phone:'03-0000-0000',category:'PC',description:'A4 Web合成相談',privacyConsent:true});
 // Reopen in a new browser context with the same synthetic authenticated
 // session, avoiding any pending component transition from the previous intake.
 const webContext=await browser.newContext({storageState:await page.context().storageState()});
 try{
  const webPage=await webContext.newPage();
  await webPage.goto(origin);
  await webPage.getByRole('button',{name:'受付・保留',exact:true}).click();
  const web=webPage.locator('section[aria-label="Web問い合わせ受付"]');
  try{await expect(web).toHaveCount(1);}catch(error){
   // Structural diagnostics only; no caller data, cookies, or raw source text.
   const structure=await webPage.evaluate(()=>{
    const ancestry=(node:Element)=>{const path:string[]=[];let current:Element|null=node;
     while(current&&path.length<10){path.push(current.tagName+'#'+current.id+'.'+Array.from(current.classList).join('.')+
      (current.hasAttribute('aria-label')?'[aria-label]':''));current=current.parentElement;}return path;};
    return {rootCount:document.querySelectorAll('#root').length,
     supportCount:document.querySelectorAll('.scoped-support-layout').length,
     receiptSections:Array.from(document.querySelectorAll('section[aria-label="Web問い合わせ受付"]')).slice(0,20)
      .map(el=>({ancestry:ancestry(el),buttonCount:el.querySelectorAll('button').length,
       disabledButtons:el.querySelectorAll('button:disabled').length,
       visible:el.getClientRects().length>0})),
     scriptPaths:Array.from(document.querySelectorAll('script[src]')).map(el=>new URL((el as HTMLScriptElement).src).pathname)};
   });
   console.error('A4_WEB_RECEIPT_DOM_STRUCTURE='+JSON.stringify(structure));
   throw error;
  }
  const receiptRow=web.locator('li').filter({hasText:'A4 Web合成相談'});
  await expect(receiptRow).toHaveCount(1);
  const matchButton=receiptRow.getByRole('button',{name:'顧客照合へ',exact:true});
  await expect(matchButton).toBeEnabled();
  await matchButton.click();
  await expect(webPage.locator('section[aria-label="選択したWeb受付"]')).toContainText('A4 Web合成相談');
  const webLookup=webPage.locator('section[aria-label="顧客検索と問い合わせ履歴"]');
  await expect(webLookup).toHaveCount(1);
  await webLookup.getByRole('button',{name:/株式会社ダミーA.*企業名一致.*電話番号一致/}).click();
  await expect(webLookup.getByRole('button',{name:/A4合成担当者さんからの問い合わせ/})).toBeVisible();
 }finally{await webContext.close();}
 expect((await db.admin.query('select count(*)::int n from factact.support_events where id=$1',[receivedId])).rows[0].n).toBe(1);
 expect((await db.admin.query('select count(*)::int n from factact.public_support_receipt_links l join factact.public_support_receipts r on r.tenant_id=l.tenant_id and r.id=l.receipt_id where r.submission_id=$1',[submissionId])).rows[0].n).toBe(0);
 expect((await db.admin.query('select id,status from factact.work where id=any($1::uuid[]) order by id',[baseline.rows.map(r=>r.id)])).rows).toEqual(baseline.rows);
});

test('B2b-2 standalone Contact Point management adds two numbers without a Work and independently reviews them',async({page,browser})=>{
 test.setTimeout(90_000);
 const person=randomUUID(),reviewer=randomUUID(),token='contact-review-'+randomUUID();
 await db.admin.query("insert into factact.people(id,tenant_id,organization_id,display_name,lifecycle_status) values($1,$2,$3,'電話未登録の合成担当者','ACTIVE')",[person,ids.tenant,ids.organization]);
 await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status) values($1,$2,'contact-review@example.invalid','Contact reviewer','ACTIVE')",[reviewer,ids.tenant]);
 const issuer='https://seed.example.invalid',subject='contact-review-'+reviewer;
 await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,is_login_default) values($1,$2,$3,$4,true)`,[issuer,subject,ids.tenant,reviewer]);
 await new PgIdentityStore(db.runtime,db.oidc).createVerifiedSession(tokenHash(token),{tenantId:ids.tenant,operatorId:reviewer},'csrf-contact',{issuer,subject});
 await grantRegistryA(['READ','CREATE']);
 await grantRegistryA(['READ','REVIEW','APPROVE'],reviewer);
 const baseline=(await db.admin.query('select id,status from factact.work order by id')).rows;
 page.on('dialog',d=>void d.accept());
 await login(page);
 await page.getByRole('button',{name:'顧客情報',exact:true}).click();
 const management=page.locator('section[aria-label="顧客企業の連絡先管理"]');
 await expect(management).toHaveCount(1);
 await management.getByRole('button',{name:'連絡先管理を開く'}).click();
 await management.getByRole('button',{name:/Example株式会社/}).click();
 const add=management.locator('section[aria-label="電話番号の追加申請"]');
 await add.getByRole('button',{name:'電話番号を追加',exact:true}).click();
 await add.getByLabel('登録先').selectOption(person);
 await add.getByLabel('電話番号 1',{exact:true}).fill('03-0000-0000');
 await add.getByRole('button',{name:'電話番号の入力欄を追加'}).click();
 await add.getByLabel('電話番号 2',{exact:true}).fill('090-0000-0000');
 await add.getByLabel('情報の出所').fill('合成顧客資料');
 await add.getByLabel('登録理由').fill('複数番号の事前登録');
 await add.getByRole('button',{name:'2 番号を追加申請'}).click();
 await expect(add.getByText('追加申請を受け付けました。別の確認者による確定が必要です。')).toBeVisible();
 expect((await db.admin.query('select count(*)::int n from factact.contact_points where person_id=$1',[person])).rows[0].n).toBe(0);
 const context=await browser.newContext();
 try{
  await context.addCookies([{name:'factact_session',value:token,url:origin,httpOnly:true}]);
  const review=await context.newPage();review.on('dialog',d=>void d.accept());await review.goto(origin);
  await review.getByRole('button',{name:'顧客情報',exact:true}).click();
  const m=review.locator('section[aria-label="顧客企業の連絡先管理"]');
  await m.getByRole('button',{name:'連絡先管理を開く'}).click();
  await m.getByRole('button',{name:/Example株式会社/}).click();
  const q=m.locator('section[aria-label="電話番号の確認待ち"]');
  await q.getByRole('button',{name:'確認する',exact:true}).click();
  await expect(q.getByText('電話未登録の合成担当者',{exact:false})).toBeVisible();
  await q.getByRole('button',{name:'追加内容を確認'}).click();
  await q.getByLabel('登録先・資料の確認理由').fill('独立した資料確認');
  await q.getByRole('button',{name:'確認して追加を確定'}).click();
  await expect(q.getByText('電話番号の追加を確定しました。')).toBeVisible();
 }finally{await context.close();}
 expect((await db.admin.query('select normalized_phone,verification_state from factact.contact_points where person_id=$1 order by normalized_phone',[person])).rows).toEqual([{normalized_phone:'0300000000',verification_state:'UNVERIFIED'},{normalized_phone:'09000000000',verification_state:'UNVERIFIED'}]);
 expect((await db.admin.query('select id,status from factact.work order by id')).rows).toEqual(baseline);
});

test('B3b creates a new affiliated Person through independent review and selects them for phone addition',async({page,browser})=>{
 test.setTimeout(90_000);
 const reviewer=randomUUID(),token='person-review-'+randomUUID();
 await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status) values($1,$2,'person-review@example.invalid','Person reviewer','ACTIVE')",[reviewer,ids.tenant]);
 const issuer='https://seed.example.invalid',subject='person-review-'+reviewer;
 await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,is_login_default) values($1,$2,$3,$4,true)`,[issuer,subject,ids.tenant,reviewer]);
 await new PgIdentityStore(db.runtime,db.oidc).createVerifiedSession(tokenHash(token),{tenantId:ids.tenant,operatorId:reviewer},'csrf-person',{issuer,subject});
 await grantRegistryA(['READ','CREATE']);await grantRegistryA(['READ','REVIEW','APPROVE'],reviewer);
 const baseline=(await db.admin.query('select id,status from factact.work order by id')).rows;
 page.on('dialog',d=>void d.accept());await login(page);
 await page.getByRole('button',{name:'顧客情報',exact:true}).click();
 const management=page.locator('section[aria-label="顧客企業の連絡先管理"]');
 await management.getByRole('button',{name:'連絡先管理を開く'}).click();
 await management.getByRole('button',{name:/Example株式会社/}).click();
 const panel=management.locator('section[aria-label="所属担当者管理"]');
 await panel.getByRole('button',{name:'所属担当者を管理'}).click();
 const add=panel.locator('section[aria-label="所属担当者の追加申請"]');
 await add.getByRole('button',{name:'担当者を追加',exact:true}).click();
 await add.getByLabel('担当者氏名').fill('B3b合成新規担当者');
 await add.getByLabel('登録状態').selectOption('ACTIVE');
 await add.getByLabel('情報の出所').fill('合成資料');
 await add.getByLabel('登録理由').fill('新しい顧客担当者');
 await add.getByRole('button',{name:'担当者の登録を申請'}).click();
 await expect(add.getByText('担当者の登録申請を受け付けました。別の確認者による確定が必要です。')).toBeVisible();
 expect((await db.admin.query("select count(*)::int n from factact.people where display_name='B3b合成新規担当者'")).rows[0].n).toBe(0);
 const context=await browser.newContext();
 try{
  await context.addCookies([{name:'factact_session',value:token,url:origin,httpOnly:true}]);
  const review=await context.newPage();review.on('dialog',d=>void d.accept());await review.goto(origin);
  await review.getByRole('button',{name:'顧客情報',exact:true}).click();
  const m=review.locator('section[aria-label="顧客企業の連絡先管理"]');
  await m.getByRole('button',{name:'連絡先管理を開く'}).click();
  await m.getByRole('button',{name:/Example株式会社/}).click();
  const p=m.locator('section[aria-label="所属担当者管理"]');
  await p.getByRole('button',{name:'所属担当者を管理'}).click();
  const q=p.locator('section[aria-label="担当者の確認待ち"]');
  await q.getByRole('button',{name:'確認する',exact:true}).click();
  await expect(q.getByText('B3b合成新規担当者',{exact:false})).toBeVisible();
  await q.getByRole('button',{name:'担当者登録内容を確認'}).click();
  await q.getByLabel('担当者・資料の確認理由').fill('独立した資料確認');
  await q.getByRole('button',{name:'確認して担当者登録を確定'}).click();
  await expect(q.getByText('担当者の登録を確定しました。')).toBeVisible();
 }finally{await context.close();}
 const person=(await db.admin.query<{id:string}>("select id from factact.people where display_name='B3b合成新規担当者'")).rows[0]!.id;
 await panel.getByRole('button',{name:'所属担当者一覧を更新'}).click();
 await expect(panel.getByRole('list',{name:'所属担当者一覧'})).toContainText('B3b合成新規担当者');
 const contact=management.locator('section[aria-label="電話番号の追加申請"]');
 await contact.getByRole('button',{name:'電話番号を追加',exact:true}).click();
 await contact.getByLabel('登録先').selectOption(person);
 await expect(contact.getByLabel('登録先')).toHaveValue(person);
 expect((await db.admin.query('select count(*)::int n from factact.contact_points where person_id=$1',[person])).rows[0].n).toBe(0);
 expect((await db.admin.query('select id,status from factact.work order by id')).rows).toEqual(baseline);
});

test('B4b update-only actor retires an existing number through independent review',async({page,browser})=>{
 test.setTimeout(90_000);
 const reviewer=randomUUID(),token='lifecycle-review-'+randomUUID(),contact=randomUUID();
 await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status) values($1,$2,'lifecycle-review@example.invalid','Lifecycle reviewer','ACTIVE')",[reviewer,ids.tenant]);
 const issuer='https://seed.example.invalid',subject='lifecycle-review-'+reviewer;
 await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,is_login_default) values($1,$2,$3,$4,true)`,[issuer,subject,ids.tenant,reviewer]);
 await new PgIdentityStore(db.runtime,db.oidc).createVerifiedSession(tokenHash(token),{tenantId:ids.tenant,operatorId:reviewer},'csrf-lifecycle',{issuer,subject});
 await grantRegistryA(['READ','UPDATE']);await grantRegistryA(['READ','REVIEW','APPROVE'],reviewer);
 await db.admin.query(`insert into factact.contact_points(id,tenant_id,organization_id,display_phone,normalized_phone,source,observed_at,verification_state)
  values($1,$2,$3,'03-0000-0000','0300000000','synthetic',now()-interval '1 day','UNVERIFIED')`,[contact,ids.tenant,ids.organization]);
 const baseline=(await db.admin.query('select id,status from factact.work order by id')).rows;
 page.on('dialog',d=>void d.accept());await login(page);
 await page.getByRole('button',{name:'顧客情報',exact:true}).click();
 const management=page.locator('section[aria-label="顧客企業の連絡先管理"]');
 await management.getByRole('button',{name:'連絡先管理を開く'}).click();
 await management.getByRole('button',{name:/Example株式会社/}).click();
 const lifecycle=management.locator('section[aria-label="電話番号の変更・確認管理"]');
 const directory=lifecycle.locator('section[aria-label="電話番号・連絡先"]');
 await directory.getByRole('button',{name:'連絡先を確認'}).click();
 await directory.getByRole('button',{name:'この電話番号の変更・確認'}).click();
 const form=lifecycle.locator('section[aria-label="電話番号の変更申請"]');
 await expect(form.getByLabel('操作').locator('option[value="REPLACE"]')).toHaveCount(0);
 await form.getByLabel('操作').selectOption('RETIRE');
 await form.getByLabel('情報の出所').fill('合成顧客資料');
 await form.getByLabel('変更・確認理由').fill('番号の利用停止');
 await form.getByRole('button',{name:'変更を申請',exact:true}).click();
 await expect(form.getByText('変更申請を受け付けました。別の確認者による確定が必要です。')).toBeVisible();
 expect((await db.admin.query('select usage_state from factact.contact_points where id=$1',[contact])).rows).toEqual([{usage_state:'ACTIVE'}]);
 const context=await browser.newContext();
 try{
  await context.addCookies([{name:'factact_session',value:token,url:origin,httpOnly:true}]);
  const review=await context.newPage();review.on('dialog',d=>void d.accept());await review.goto(origin);
  await review.getByRole('button',{name:'顧客情報',exact:true}).click();
  const m=review.locator('section[aria-label="顧客企業の連絡先管理"]');
  await m.getByRole('button',{name:'連絡先管理を開く'}).click();
  await m.getByRole('button',{name:/Example株式会社/}).click();
  const q=m.locator('section[aria-label="電話番号変更の確認待ち"]');
  await q.getByRole('button',{name:'確認する',exact:true}).click();
  await expect(q.getByText('利用停止 ／ 確認待ち')).toBeVisible();
  await q.getByRole('button',{name:'変更内容を確認'}).click();
  await q.getByLabel('変更内容・資料の確認理由').fill('独立した資料確認');
  await q.getByRole('button',{name:'確認して変更を確定'}).click();
  await expect(q.getByText('電話番号の変更・確認を確定しました。')).toBeVisible();
 }finally{await context.close();}
 expect((await db.admin.query('select usage_state,contact_revision from factact.contact_points where id=$1',[contact])).rows).toEqual([{usage_state:'RETIRED',contact_revision:1}]);
 await directory.getByRole('button',{name:'最新情報を確認'}).click();
 await expect(directory.getByText('利用状態：利用停止')).toBeVisible();
 await directory.getByRole('button',{name:'この電話番号の変更・確認'}).click();
 await expect(form.getByLabel('操作').locator('option[value="REINSTATE"]')).toHaveCount(1);
 await expect(form.getByLabel('操作').locator('option[value="RETIRE"]')).toHaveCount(0);
 expect((await db.admin.query('select id,status from factact.work order by id')).rows).toEqual(baseline);
});

test('B5 CTI shared person phone hints require explicit selection and preserve manual caller choice',async({page})=>{
 test.setTimeout(90000);
 const personA=randomUUID(),personB=randomUUID();
 for(const [id,name] of [[personA,'B5合成担当者A'],[personB,'B5合成担当者B']]){
  await db.admin.query("insert into factact.people(id,tenant_id,organization_id,display_name,lifecycle_status) values($1,$2,$3,$4,'ACTIVE')",[id,ids.tenant,ids.organization,name]);
  await db.admin.query(`insert into factact.contact_points(id,tenant_id,person_id,display_phone,normalized_phone,source,observed_at,verification_state)
   values($1,$2,$3,'090-0000-0000','09000000000','synthetic',now()-interval '1 day','UNVERIFIED')`,[randomUUID(),ids.tenant,id]);
 }
 for(const [object,ops] of [['SUPPORT',['CREATE','READ']],['REGISTRY',['READ']]] as const){
  await db.admin.query(`insert into factact.scoped_actor_grants(id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
   values($1,$2,$3,$4,$5,'SERVICE',$6,$7,'2026-11-01T00:00:00.000Z',$8)`,[randomUUID(),ids.tenant,scopedActor,ids.service,ids.contract,object,ops,ids.operator]);
 }
 const baseline=(await db.admin.query('select id,status from factact.work order by id')).rows;
 await login(page);page.on('dialog',d=>void d.accept());
 await page.goto(origin+'/support/cti?tel=090-0000-0000');
 const lookup=page.locator('section[aria-label="顧客検索と問い合わせ履歴"]');
 await lookup.getByRole('button',{name:/Example株式会社.*電話番号一致/}).click();
 const hints=lookup.locator('section[aria-label="電話番号からの担当者候補"]');
 await expect(hints.getByRole('button',{name:'この担当者で新規対応'})).toHaveCount(2);
 expect((await db.admin.query('select id,status from factact.work order by id')).rows).toEqual(baseline);
 await hints.getByRole('listitem').filter({hasText:'B5合成担当者B'}).getByRole('button',{name:'この担当者で新規対応'}).click();
 const form=page.locator('section[aria-label="登録済み問い合わせ者の受付"]');
 await expect(form.getByLabel('問い合わせ者',{exact:true})).toHaveValue(personB);
 await form.getByLabel('問い合わせ者',{exact:true}).selectOption(personA);
 await expect(form.getByLabel('問い合わせ者',{exact:true})).toHaveValue(personA);
 expect((await db.admin.query('select id,status from factact.work order by id')).rows).toEqual(baseline);
});

test('B6 imported company, two registered people, shared and corrected phones, CTI and Web reception preserve authority boundaries',async({page,browser})=>{
 test.setTimeout(120_000);
 const reviewer=randomUUID(),reviewToken='b6-review-'+randomUUID(),reviewCsrf='b6-synthetic-csrf';
 await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status) values($1,$2,'b6-review@example.invalid','B6 reviewer','ACTIVE')",[reviewer,ids.tenant]);
 const issuer='https://seed.example.invalid',subject='b6-review-'+reviewer;
 await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,is_login_default)
 values($1,$2,$3,$4,true)`,[issuer,subject,ids.tenant,reviewer]);
 await new PgIdentityStore(db.runtime,db.oidc).createVerifiedSession(tokenHash(reviewToken),{tenantId:ids.tenant,operatorId:reviewer},reviewCsrf,{issuer,subject});
 for(const [actor,object,ops] of [
  [scopedActor,'SUPPORT',['CREATE','READ','UPDATE']],
  [scopedActor,'REGISTRY',['READ','CREATE','UPDATE']],
  [reviewer,'REGISTRY',['READ','REVIEW','APPROVE']],
 ] as const){
  await db.admin.query(`insert into factact.scoped_actor_grants(id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
  values($1,$2,$3,$4,$5,'SERVICE',$6,$7,'2026-11-01T00:00:00Z',$8)`,[randomUUID(),ids.tenant,actor,ids.service,ids.contract,object,ops,ids.operator]);
 }
 const baseline=(await db.admin.query('select id,status from factact.work order by id')).rows;
 await login(page);page.on('dialog',d=>void d.accept());
 const session=await page.request.get(origin+'/api/session');
 expect(session.status()).toBe(200);
 const csrf=(await session.json()).data.csrfToken as string;
 expect(csrf).toBeTruthy();
 const reviewContext=await browser.newContext();
 try{
  await reviewContext.addCookies([{name:'factact_session',value:reviewToken,url:origin,httpOnly:true}]);
  async function post(path:string,body:object,status:number,review=false){
   const res=await (review?reviewContext.request:page.request).post(origin+'/api'+path,{
    headers:{Origin:origin,'x-csrf-token':review?reviewCsrf:csrf},data:body,
   });
   expect(res.status(),path).toBe(status);
   return (await res.json()).data;
  }
  const company='株式会社B6合成顧客';
  const importBase='/scoped/initial-import';
  const imported=await post(importBase+'/services/'+ids.service+'/proposals',{sourceLabel:'B6-synthetic.csv',rows:[{
   requestId:randomUUID(),row:2,name:company,phone:'03-0000-0010',existingId:null,addPhone:true,enrollNew:true,reason:'合成会員一覧を確認',
  }]},202);
  const importId=imported.rows[0].changeId;
  await post(importBase+'/changes/'+importId+'/confirm',{attestation:'REVIEWED_INITIAL_ORGANIZATION_SOURCE_V1',summary:'独立した合成資料確認'},200,true);
  const org=(await db.admin.query<{id:string}>('select id from factact.organizations where name=$1',[company])).rows[0]!.id;
  const base='/scoped/registry/contact-management',peopleBase=base+'/people';
  const personIds:string[]=[];
  for(const name of ['B6合成担当者A','B6合成担当者B']){
   const p=await post(peopleBase+'/proposals',{requestId:randomUUID(),serviceId:ids.service,organizationId:org,
    displayName:name,email:null,lifecycleStatus:'ACTIVE',distinctPersonConfirmed:false,sourceLabel:'合成顧客資料',reason:'担当者追加'},202);
   await post(peopleBase+'/changes/'+p.changeId+'/confirm',{attestation:'REVIEWED_AFFILIATED_PERSON_SOURCE_V1',summary:'担当者を独立確認'},200,true);
   personIds.push((await db.admin.query<{id:string}>('select id from factact.people where organization_id=$1 and display_name=$2',[org,name])).rows[0]!.id);
  }
  const [personA,personB]=personIds as [string,string];
  for(const [personId,phones] of [[personA,['090-0000-0010','03-0000-0011']],[personB,['090-0000-0010']]] as const){
   const p=await post(base+'/proposals',{requestId:randomUUID(),serviceId:ids.service,owner:{kind:'PERSON',organizationId:org,personId},
    phones,sourceLabel:'合成顧客資料',reason:'複数番号登録'},202);
   await post(base+'/changes/'+p.changeId+'/confirm',{attestation:'REVIEWED_CONTACT_SOURCE_V1',summary:'登録先・資料を確認'},200,true);
  }
  const old=(await db.admin.query<{id:string}>("select id from factact.contact_points where person_id=$1 and normalized_phone='09000000010'",[personA])).rows[0]!.id;
  const lookupPath='/scoped/support-intake/services/'+ids.service+'/organizations/'+org+'/person-phone-candidates';
  const shared=await post(lookupPath,{phone:'090-0000-0010'},200);
  expect(shared.items.map((p:{personId:string})=>p.personId).sort()).toEqual([personA,personB].sort());
  const change=await post(base+'/lifecycle/proposals',{requestId:randomUUID(),serviceId:ids.service,organizationId:org,contactId:old,
   operation:'REPLACE',expectedRevision:0,evidenceAt:null,replacementPhone:'090-0000-0012',sourceLabel:'合成顧客資料',reason:'番号の訂正'},202);
  await post(base+'/lifecycle/changes/'+change.changeId+'/confirm',{attestation:'REVIEWED_CONTACT_LIFECYCLE_V1',summary:'新旧番号を独立確認'},200,true);
  expect((await post(lookupPath,{phone:'090-0000-0010'},200)).items.map((p:{personId:string})=>p.personId)).toEqual([personB]);
  expect((await post(lookupPath,{phone:'090-0000-0012'},200)).items).toEqual([{personId:personA,displayName:'B6合成担当者A',verificationState:'UNVERIFIED'}]);
  expect((await post(lookupPath,{phone:'03-0000-0010'},200))).toEqual({organizationPhoneMatch:true,items:[],tooMany:false});
  expect((await db.admin.query('select normalized_phone,usage_state,verification_state from factact.contact_points where id=$1',[old])).rows)
   .toEqual([{normalized_phone:'09000000010',usage_state:'RETIRED',verification_state:'UNVERIFIED'}]);
  expect((await db.admin.query('select id,status from factact.work order by id')).rows).toEqual(baseline);
  await page.goto(origin+'/support/cti?tel=090-0000-0012');
  const lookup=page.locator('section[aria-label="顧客検索と問い合わせ履歴"]');
  await lookup.getByRole('button',{name:/株式会社B6合成顧客.*電話番号一致/}).click();
  const hints=lookup.locator('section[aria-label="電話番号からの担当者候補"]');
  await expect(hints.getByRole('listitem')).toHaveCount(1);
  await expect(hints.getByText('B6合成担当者A')).toBeVisible();
  await hints.getByRole('button',{name:'この担当者で新規対応'}).click();
  const intake=page.locator('section[aria-label="問い合わせ受付"]');
  const form=intake.locator('section[aria-label="登録済み問い合わせ者の受付"]');
  await expect(form.getByLabel('問い合わせ者',{exact:true})).toHaveValue(personA);
  expect((await db.admin.query('select id,status from factact.work order by id')).rows).toEqual(baseline);
  await expect(form.getByLabel('受付経路')).toHaveValue('PHONE');
  await expect(form.getByLabel('今回の発信番号（不明・非通知は空欄）')).toHaveValue('09000000012');
  await form.getByLabel('問い合わせ分類').selectOption('PC');
  await form.getByLabel('問い合わせ内容').fill('B6着信の合成PC相談');
  await form.getByRole('button',{name:'受付して対応を開始'}).click();
  await expect(intake.getByText(/受付記録を作成しました。/)).toBeVisible();
  const target=intake.getByRole('region',{name:'支援対象企業を確認'});
  await target.getByLabel('実際の支援対象企業').selectOption(org);
  await target.getByLabel('確認した内容・理由').fill('合成支援対象を明示確認');
  await target.getByLabel('上記の企業が今回の支援対象であると確認しました（会員資格の確認ではありません）').check();
  await target.getByRole('button',{name:'支援対象の確認を記録'}).click();
  await expect(target.getByText(/支援対象企業の確認記録を保存しました/)).toBeVisible();
  const received=(await db.admin.query('select id from factact.support_events where created_by_operator_id=$1',[scopedActor])).rows;
  expect(received).toHaveLength(1);
  expect((await db.admin.query('select intake_channel,intake_caller_phone,intake_category from factact.support_events where id=$1',[received[0]!.id])).rows)
   .toEqual([{intake_channel:'PHONE',intake_caller_phone:'09000000012',intake_category:'PC'}]);
  const workAfter=(await db.admin.query('select id,status from factact.work order by id')).rows;
  expect(workAfter).toHaveLength(baseline.length+1);
  const receiptId=randomUUID();
  await new PgPublicSupportReceiptStore(db.runtime).receive({tenantId:ids.tenant,serviceId:ids.service,privacyNoticeVersion:'synthetic-v1'},
   {submissionId:receiptId,company,department:'合成',name:'B6合成担当者A',email:'b6@example.invalid',phone:'090-0000-0012',category:'PC',description:'B6 Web合成相談',privacyConsent:true});
  const webContext=await browser.newContext({storageState:await page.context().storageState()});
  try{
   const webPage=await webContext.newPage();webPage.on('dialog',d=>void d.accept());await webPage.goto(origin);
   await webPage.getByRole('button',{name:'実績出力',exact:true}).click();
   const exportPanel=webPage.locator('section[aria-label="問い合わせ対応実績のExcel出力"]');
   await exportPanel.getByRole('button',{name:'出力条件を指定'}).click();
   await exportPanel.getByLabel('受付日（開始）').fill('2026-11-09');
   await exportPanel.getByLabel('受付日（終了・当日を含む）').fill('2026-11-09');
   const [download]=await Promise.all([webPage.waitForEvent('download'),exportPanel.getByRole('button',{name:'Excel出力（.xlsx）'}).click()]);
   expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
   const filePath=await download.path();if(!filePath)throw Error('Missing synthetic XLSX');
   const bytes=await readFile(filePath);let reportSheet='';
   for(let off=0;bytes.readUInt32LE(off)===0x04034b50;){
    const size=bytes.readUInt32LE(off+18),nameLength=bytes.readUInt16LE(off+26),extra=bytes.readUInt16LE(off+28);
    const name=bytes.subarray(off+30,off+30+nameLength).toString(),start=off+30+nameLength+extra;
    if(name==='xl/worksheets/sheet1.xml')reportSheet=inflateRawSync(bytes.subarray(start,start+size)).toString();
    off=start+size;
   }
   expect(reportSheet).toContain('B6着信の合成PC相談');
   expect(reportSheet).toContain('09000000012');expect(reportSheet).toContain('問い合わせ分類（受付担当者）');
   await webPage.getByRole('button',{name:'受付・保留',exact:true}).click();
   const web=webPage.locator('section[aria-label="Web問い合わせ受付"]');
   const row=web.getByRole('listitem').filter({hasText:'B6 Web合成相談'});
   await expect(row).toHaveCount(1);await row.getByRole('button',{name:'顧客照合へ'}).click();
   const search=webPage.locator('section[aria-label="顧客検索と問い合わせ履歴"]');
   await search.getByRole('button',{name:/株式会社B6合成顧客.*電話番号一致/}).click();
   const webHints=search.locator('section[aria-label="電話番号からの担当者候補"]');
   await expect(webHints.getByRole('listitem')).toHaveCount(1);
   await expect(webHints.getByText('B6合成担当者A')).toBeVisible();
   await expect(search.getByRole('button',{name:/B6合成担当者Aさんからの問い合わせ/})).toBeVisible();
  }finally{await webContext.close();}
  expect((await db.admin.query('select id,status from factact.work order by id')).rows).toEqual(workAfter);
  expect((await db.admin.query('select count(*)::int n from factact.public_support_receipt_links l join factact.public_support_receipts r on r.tenant_id=l.tenant_id and r.id=l.receipt_id where r.submission_id=$1',[receiptId])).rows[0].n).toBe(0);
 }finally{await reviewContext.close();}
});
