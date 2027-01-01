import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {Pool} from 'pg';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import request from 'supertest';
import pino from 'pino';
import {testDatabase} from '../fixtures/database.js';
import {PgPortalIdentityStore} from '../../apps/web/src/server/persistence/portal-identity-store.js';
import {PgServiceRequestStore} from '../../apps/web/src/server/persistence/service-request-store.js';
import {PgRequestPushStore} from '../../apps/web/src/server/persistence/request-push-store.js';
import {PgRequestPushDelivery} from '../../apps/web/src/server/persistence/request-push-delivery.js';
import {createPortalApp} from '../../apps/web/src/server/portal-app.js';
import {readAclLedger,installedReadback,verifyMigrationManifest} from '../../scripts/cloud-sql-migration-runner.js';

const id=randomUUID,hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const origin='https://portal.example.invalid',issuer='https://accounts.google.com';
const tenant=id(),otherTenant=id(),owner=id(),partner=id(),otherPartner=id(),provider=id(),customer=id(),otherCustomer=id(),service=id(),contract=id(),otherService=id(),otherContract=id();
const subject=id(),otherSubject=id(),ownerHash=hash('synthetic-owner'),ownerSubject='synthetic-portal-owner';
const email='portal-a@example.invalid',otherEmail='portal-b@example.invalid';
let db:Awaited<ReturnType<typeof testDatabase>>,pool:Pool,identity:PgPortalIdentityStore,requests:PgServiceRequestStore,push:PgRequestPushStore;
let app:ReturnType<typeof createPortalApp>;
const mail:Array<{to:string;code:string}>=[];
type Cookies=Record<string,string>;
const cookieName='__Host-factact_portal_session',deviceName='__Host-factact_portal_device';
function receive(response:request.Response,jar:Cookies){
 const raw=response.headers['set-cookie'] as unknown;
 for(const value of Array.isArray(raw)?raw:[]){
  const pair=String(value).split(';')[0]??'',i=pair.indexOf('=');
  if(i>0)jar[pair.slice(0,i)]=pair.slice(i+1);
 }
}
const cookie=(jar:Cookies)=>Object.entries(jar).map(([name,value])=>name+'='+value).join('; ');
const post=(path:string,jar:Cookies,body:object,csrf?:string)=>request(app).post(path).set('Origin',origin).set('Cookie',cookie(jar)).set('x-csrf-token',csrf??'').send(body);
const get=(path:string,jar:Cookies)=>request(app).get(path).set('Cookie',cookie(jar));
async function invite(operator:string,subjectId:string,address:string,sid:string,cid:string){
 return db.runtime.query('select factact_private.portal_admin_invite($1,$2,$3,$4,$5,$6,$7,$8,$9)',[ownerHash,tenant,operator,subjectId,address,'Synthetic Customer',null,sid,cid]);
}
beforeAll(async()=>{
 db=await testDatabase({migrationAsNonSuperuser:true,skipSeed:true});
 await db.admin.query("alter role factact_portal_runtime password 'test-portal-only'");
 pool=new Pool({...db.runtime.options,user:'factact_portal_runtime',password:'test-portal-only'});
 identity=new PgPortalIdentityStore(pool);requests=new PgServiceRequestStore(pool,true);push=new PgRequestPushStore(pool,identity,requests,true);
 app=createPortalApp({nodeEnv:'production',origin,pepper:randomBytes(32).toString('base64')},identity,requests,push,
  async(to,code)=>{mail.push({to,code});},pino({level:'silent'}),{});
 await db.admin.query("insert into factact.tenants(id,name,status) values($1,'A','ACTIVE'),($2,'B','ACTIVE')",[tenant,otherTenant]);
 await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only) values($1,$2,'owner@example.invalid','Owner','ACTIVE','SCOPED',false)",[owner,tenant]);
 await db.admin.query("insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,status,is_login_default) values($1,$2,$3,$4,'ACTIVE',true)",[issuer,ownerSubject,tenant,owner]);
 await db.admin.query("insert into factact_private.scoped_grant_approvers(issuer,subject,approved_email) values($1,$2,'yoshihisa.hagisaka@atlib.jp')",[issuer,ownerSubject]);
 await db.oidc.query('select factact_private.create_verified_session($1,$2,$3,$4,$5,$6)',[ownerHash,tenant,owner,'synthetic-csrf',issuer,ownerSubject]);
 await db.admin.query("insert into factact.organizations(id,tenant_id,name,status) values($1,$2,'Provider','ACTIVE'),($3,$2,'Customer A','ACTIVE'),($4,$2,'Customer B','ACTIVE')",[provider,tenant,customer,otherCustomer]);
 for(const [sid,cid,org] of [[service,contract,customer],[otherService,otherContract,otherCustomer]] as const){
  await db.admin.query("insert into factact.services(id,tenant_id,organization_id,name,status,service_model_code) values($1,$2,$3,'Helpdesk','ACTIVE','JOSYS_KAIZEN')",[sid,tenant,provider]);
  await db.admin.query("insert into factact.contract_profiles(id,tenant_id,service_id,version,effective_from,status,configuration_json) values($1,$2,$3,1,now()-interval '1 hour','ACTIVE','{}')",[cid,tenant,sid]);
  await db.admin.query("insert into factact.service_request_channels(tenant_id,service_id,contract_profile_id,provider_party_id,partner_party_id,enabled) values($1,$2,$3,$4,$5,true)",[tenant,sid,cid,provider,org]);
  await db.admin.query("insert into factact.service_request_participants(tenant_id,service_id,contract_profile_id,actor_operator_id,party_role,can_create,can_read,can_respond,enabled) values($1,$2,$3,$4,'PROVIDER',true,true,true,true)",[tenant,sid,cid,owner]);
 }
},180_000);
afterAll(async()=>{await pool?.end();await db?.close();},60_000);
describe('external portal: existing session/request/push contract on PostgreSQL 17, no SUPERUSER migration',()=>{
 it('matches the fixed manifest and exact new Role/ACL ledger, denying Google and internal access',async()=>{
  expect((await verifyMigrationManifest('scripts/cloud-sql-migration-manifest.json','supabase/migrations')).versions).toHaveLength(82);
  const ledger=await readAclLedger('scripts/cloud-sql-migration-acl-ledger.json');
  const c=await db.migrator.connect();try{expect(await installedReadback(c,ledger,'INSTALLED_82')).toMatchObject({forceRls:62,executorFunctions:68,runtimeRpcs:37,portalExecutorFunctions:28,portalRuntimePolicies:11,setupExecutorFunctions:22,setupPolicies:15,serviceFolderAcl:true});}finally{c.release();}
  await expect(pool.query('select * from factact.work')).rejects.toMatchObject({code:'42501'});
  await expect(pool.query('select * from factact_private.portal_devices')).rejects.toMatchObject({code:'42501'});
  await expect(pool.query('select factact_private.portal_admin_list($1,$2)',[ownerHash,tenant])).rejects.toMatchObject({code:'42501'});
  await expect(db.runtime.query('select * from factact_private.portal_admin_list($1,$2)',[ownerHash,otherTenant])).rejects.toMatchObject({code:'42501'});
  await expect(pool.query('select factact_private.create_verified_session($1,$2,$3,$4,$5,$6)',[hash('bad'),tenant,owner,'csrf',issuer,ownerSubject])).rejects.toMatchObject({code:'42501'});
 });
 it('projects only current contract qualifications and persists explicit partner invitation flags',async()=>{
  const op=id(),identityId=id(),address='projection-only@example.invalid';
  await db.runtime.query('select factact_private.portal_admin_invite_partner($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
   [ownerHash,tenant,op,identityId,address,'Projection Only',service,contract,true,false]);
  const personSearch='select * from factact_private.portal_admin_qualification_people($1,$2,$3,$4,$5)';
  const query=`select * from factact_private.portal_admin_qualification_views(
    $1,$2,$3,$4,$5,$6,'ALL','ALL','',null,26) as q(identity_id uuid,display_name text,email text,identity_state text,
    service_id uuid,service_name text,contract_profile_id uuid,partner_name text,party_role text,recipient_id uuid,
    recipient_name text,binding_id uuid,qualification_id uuid,can_read boolean,can_create boolean,can_respond boolean,
    usable boolean,qualification_state text,effective_until timestamptz,row_key text)`;
  expect((await db.runtime.query(personSearch,[ownerHash,tenant,address,null,26])).rows)
   .toEqual([expect.objectContaining({identity_id:identityId,identity_state:'INVITED'})]);
  const person=(await db.runtime.query(query,[ownerHash,tenant,identityId,null,null,null])).rows;
  const contractPage=(await db.runtime.query(query,[ownerHash,tenant,null,service,contract,null])).rows;
  expect(person).toEqual([expect.objectContaining({identity_id:identityId,party_role:'CONTRACT_PARTNER',
   can_read:true,can_create:true,can_respond:false,usable:false})]);
  expect(contractPage).toEqual(person);
  await expect(pool.query(personSearch,[ownerHash,tenant,address,null,26])).rejects.toMatchObject({code:'42501'});
  await db.admin.query("update factact_private.portal_identities set status='ACTIVE',activated_at=now() where id=$1",[identityId]);
  const setPartner='select factact_private.portal_admin_set_partner($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as changed';
  const permissionRequest=[ownerHash,tenant,id(),service,contract,identityId,true,false,true,true,'Synthetic updated flags'];
  expect((await db.runtime.query(setPartner,permissionRequest)).rows).toEqual([{changed:true}]);
  expect((await db.runtime.query(setPartner,permissionRequest)).rows).toEqual([{changed:false}]);
  await expect(db.runtime.query(setPartner,[...permissionRequest.slice(0,-1),'Conflicting reason']))
   .rejects.toMatchObject({code:'23505'});
  const stop=[ownerHash,tenant,id(),service,contract,identityId,true,false,false,false,'Synthetic stop'];
  expect((await db.runtime.query(setPartner,stop)).rows).toEqual([{changed:true}]);
  expect((await db.runtime.query(query,[ownerHash,tenant,identityId,null,null,null])).rows)
   .toEqual([expect.objectContaining({identity_id:identityId,identity_state:'ACTIVE',can_respond:true,usable:false})]);
  await db.admin.query("update factact.service_request_channels set enabled=false where contract_profile_id=$1",[contract]);
  try{
   expect((await db.runtime.query(personSearch,[ownerHash,tenant,address,null,26])).rows).toEqual([]);
   await expect(db.runtime.query(query,[ownerHash,tenant,identityId,null,null,null])).rejects.toMatchObject({code:'42501'});
   await expect(db.runtime.query(query,[ownerHash,tenant,null,service,contract,null])).rejects.toMatchObject({code:'42501'});
  }finally{
   await db.admin.query("update factact.service_request_channels set enabled=true where contract_profile_id=$1",[contract]);
   await db.runtime.query('select factact_private.portal_admin_revoke($1,$2,$3)',[ownerHash,tenant,identityId]);
  }
 });
 it('invite → OTP → scope → push → resume → revoke and logout, no real network',async()=>{
  await invite(partner,subject,email,service,contract);await invite(otherPartner,otherSubject,otherEmail,otherService,otherContract);
  const list='select * from factact_private.portal_admin_list_scoped($1,$2,$3,$4,$5,$6,$7,$8,$9)';
  const context=[ownerHash,tenant,service,contract];
  const page=(search:string,cursor:string|null=null)=>db.runtime.query(list,[...context,'CURRENT','CONTRACT_PARTNER',search,cursor,1]);
  const first=(await page('synthetic customer')).rows;
  expect(first).toEqual([expect.objectContaining({identity_id:subject,email,display_name:'Synthetic Customer',role:'CONTRACT_PARTNER'})]);
  expect((await page('',subject)).rows).toEqual([]);
  expect((await page(otherEmail)).rows).toEqual([]);
  await expect(db.runtime.query(list,[ownerHash,tenant,service,otherContract,'CURRENT','ALL','',null,1])).rejects.toMatchObject({code:'42501'});
  await expect(pool.query(list,[...context,'CURRENT','ALL','',null,1])).rejects.toMatchObject({code:'42501'});
  const a:Cookies={},b:Cookies={},unknown:Cookies={};
  expect((await request(app).post('/auth/portal/start').set('Origin','https://foreign.invalid').send({email})).status).toBe(403);
  const missing=await post('/auth/portal/start',unknown,{email:'unknown@example.invalid'});expect(missing.status).toBe(202);receive(missing,unknown);expect(mail).toHaveLength(0);
  for(const [address,jar] of [[email,a],[otherEmail,b]] as const){
   const started=await post('/auth/portal/start',jar,{email:address});expect(started.status).toBe(202);expect(started.body).toEqual(missing.body);receive(started,jar);
   const otp=mail.find(x=>x.to===address)!.code;expect(otp).toMatch(/^\d{6}$/);
   const resent=await post('/auth/portal/resend',jar,{});expect(resent.status).toBe(202);
   expect(mail.filter(x=>x.to===address)).toHaveLength(1);
   const wrong=otp==='000000'?'111111':'000000';
   expect((await post('/auth/portal/verify',jar,{code:wrong})).status).toBe(401);
   const verified=await post('/auth/portal/verify',jar,{code:otp});expect(verified.status).toBe(200);receive(verified,jar);
   expect(String(verified.headers['set-cookie'])).toMatch(/HttpOnly.*Secure.*SameSite=Strict/);
   expect((await post('/auth/portal/verify',jar,{code:otp})).status).toBe(401);
  }
  const aSession=await get('/api/session',a),bSession=await get('/api/session',b);
  expect(aSession.body.data.operator).toMatchObject({id:partner,requestPortalOnly:true,roles:[]});expect(bSession.body.data.operator.id).toBe(otherPartner);
  const acsrf:string=aSession.body.data.csrfToken,bcsrf:string=bSession.body.data.csrfToken;
  for(const path of ['/api/session/contexts','/api/admin/portal-identities','/api/work','/api/registry','/api/grants'])expect((await get(path,a)).status).toBe(403);
  expect((await get('/api/session',{'__Host-factact_session':'ignored'})).status).toBe(401);
  expect((await get('/auth/login',a)).status).toBe(404);
  expect((await get('/api/request-contexts',a)).body.data).toEqual([expect.objectContaining({serviceId:service,contractProfileId:contract})]);
  const aReq=id(),bReq=id();
  for(const [sid,cid,rid,jar,csrf] of [[service,contract,aReq,a,acsrf],[otherService,otherContract,bReq,b,bcsrf]] as const){
   const input={serviceId:sid,contractProfileId:cid,id:rid,type:'INQUIRY',content:'Synthetic request'};
   expect((await post('/api/requests',jar,input,csrf)).status).toBe(201);
   expect((await post('/api/requests',jar,input,csrf)).status).toBe(201);
  }
  expect((await get('/api/requests/'+aReq,a)).status).toBe(200);
  expect((await get('/api/requests/'+bReq,a)).status).toBe(404);
  expect((await post('/api/requests/'+bReq+'/responses',a,{commandId:id(),expectedRevision:0,status:'COMPLETED',comment:'Denied'},acsrf)).status).toBe(404);
  expect((await post('/api/requests',a,{serviceId:service,contractProfileId:contract,id:id(),type:'INQUIRY',content:'CSRF'})).status).toBe(403);
  const hashA=hash(a[cookieName]!),actor={tenantId:tenant,actorId:partner};
  const endpoint='https://push.example.invalid/synthetic-portal';
  const registered=await push.register(actor,hashA,{endpoint,keys:{p256dh:'test-p256dh',auth:'test-auth'}});
  const device=(await pool.query('select device_id from factact_private.read_portal_session($1)',[hashA])).rows[0].device_id;
  await db.admin.query("update factact_private.portal_devices set session_until=now()-interval '1 second' where id=$1",[device]);
  expect((await get('/api/session',a)).status).toBe(401);
  const internalRequests=new PgServiceRequestStore(db.runtime),incoming=id();
  await internalRequests.create({tenantId:tenant,actorId:owner},{serviceId:service,contractProfileId:contract},{id:incoming,type:'INQUIRY',content:'Synthetic notice'});
  const sent:string[]=[];const worker=new PgRequestPushDelivery(db.runtime,async(_target,rid)=>{sent.push(rid);return {state:'ACCEPTED',httpStatus:201};},true);
  await worker.run(tenant);expect(sent).toContain(incoming);
  const oldDevice=a[deviceName]!,oldSession=a[cookieName]!;
  const restored=await post('/auth/portal/resume',a,{});expect(restored.status).toBe(200);receive(restored,a);
  expect(a[deviceName]).not.toBe(oldDevice);expect(a[cookieName]).not.toBe(oldSession);
  expect((await post('/auth/portal/resume',{[deviceName]:oldDevice},{})).status).toBe(401);
  expect(await push.status(actor,hash(a[cookieName]!),endpoint)).toEqual(registered);
  await db.runtime.query('select factact_private.portal_admin_revoke($1,$2,$3)',[ownerHash,tenant,subject]);
  expect((await get('/api/session',a)).status).toBe(401);expect((await post('/auth/portal/resume',a,{})).status).toBe(401);
  await worker.run(tenant);expect((await db.admin.query('select revoked_at from factact.request_push_subscriptions where id=$1',[registered.id])).rows[0].revoked_at).not.toBeNull();
  const oldB={...b};expect((await post('/auth/logout',b,{},bcsrf)).status).toBe(200);
  expect((await get('/api/session',oldB)).status).toBe(401);expect((await post('/auth/portal/resume',oldB,{})).status).toBe(401);
  expect((await db.runtime.query('select * from factact_private.read_session($1)',[ownerHash])).rowCount).toBe(1);
 },40_000);
 it('bounds retries, rejects expired challenges, and revokes the old identity on an email change',async()=>{
  const op=id(),sub=id(),address='retry@example.invalid';
  await invite(op,sub,address,service,contract);
  const challenge=hash('retry-challenge'),rate=hash('retry-rate'),hmac=hash('retry-hmac');
  expect(await identity.begin(address,rate,challenge)).toBe(true);
  expect(await identity.reserveEmailOtp(challenge)).toMatchObject({subject:sub,sendCount:1});
  expect(await identity.confirmEmailOtp(sub,challenge,hmac,1)).toBe(true);
  const expires=(await db.admin.query('select expires_at from factact_private.portal_challenges where token_hash=$1',[challenge])).rows[0].expires_at;
  // Synthetic clock aging; no production lifetime override.
  await db.admin.query("update factact_private.portal_challenges set last_sent_at=now()-interval '61 seconds' where token_hash=$1",[challenge]);
  expect(await identity.reserveEmailOtp(challenge)).toMatchObject({sendCount:2});
  expect(await identity.confirmEmailOtp(sub,challenge,hmac,1)).toBe(false);
  const hmac2=hash('retry-hmac2');
  expect(await identity.confirmEmailOtp(sub,challenge,hmac2,2)).toBe(true);
  await db.admin.query("update factact_private.portal_challenges set last_sent_at=now()-interval '61 seconds' where token_hash=$1",[challenge]);
  expect(await identity.reserveEmailOtp(challenge)).toMatchObject({sendCount:3});
  expect(await identity.confirmEmailOtp(sub,challenge,hmac2,3)).toBe(true);
  expect(await identity.reserveEmailOtp(challenge)).toBeNull();
  expect((await db.admin.query('select expires_at from factact_private.portal_challenges where token_hash=$1',[challenge])).rows[0].expires_at).toEqual(expires);
  for(let i=0;i<5;i++)expect(await identity.consume(challenge,hash('wrong'+i),id(),hash('remember'+i),hash('session'+i),'csrf')).toBeNull();
  expect(await identity.consume(challenge,hmac2,id(),hash('remember-correct'),hash('session-correct'),'csrf')).toBeNull();
  await db.admin.query("update factact_private.portal_challenges set created_at=now()-interval '11 minutes',expires_at=now()-interval '1 second' where token_hash=$1",[challenge]);
  expect(await identity.challengeSubject(challenge)).toBeNull();
  const second=id();
  const renewed=await db.runtime.query('select factact_private.portal_admin_invite($1,$2,$3,$4,$5,$6,$7,$8,$9) value',
   [ownerHash,tenant,op,second,'changed@example.invalid','Changed',sub,null,null]);
  expect(renewed.rows[0].value).toBe(second);
  expect((await db.admin.query('select status from factact_private.portal_identities where id=$1',[sub])).rows[0].status).toBe('REVOKED');
  expect(await identity.begin(address,hash('old-address'),hash('old-challenge'))).toBe(false);
  expect(await identity.begin('changed@example.invalid',hash('changed-address'),hash('changed-challenge'))).toBe(true);
 },40_000);

 it('enforces an explicit recipient qualification across requests and unread notifications',async()=>{
  const operatorId=id(),identityId=id(),recipientId=id(),bindingId=id(),qualificationId=id(),legacyRequest=id(),scopedRequest=id();
  const actor={tenantId:tenant,actorId:operatorId},scope={serviceId:service,contractProfileId:contract,bindingId};
  const offering={serviceId:service,contractProfileId:contract};
  await db.admin.query(`insert into factact.service_recipients(id,tenant_id,service_id,recipient_organization_id,recipient_type,status)
   values($1,$2,$3,$4,'ORGANIZATION','ACTIVE')`,[recipientId,tenant,service,customer]);
  await db.runtime.query('select factact_private.setup_bind_contract_recipients($1,$2,$3,$4,$5,$6)',
   [ownerHash,tenant,service,contract,JSON.stringify([{bindingId,recipientId}]),'explicit test binding']);
  const internal=new PgServiceRequestStore(db.runtime);
  await internal.create({tenantId:tenant,actorId:owner},offering,{id:legacyRequest,type:'SUPPORT_REQUEST',content:'Legacy unknown recipient'});
  expect(await requests.contexts(actor)).toEqual([]);
  const address='recipient-only@example.invalid';
  await db.runtime.query('select factact_private.portal_admin_invite_recipient($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',
   [ownerHash,tenant,operatorId,identityId,address,'Recipient only',qualificationId,service,contract,recipientId,bindingId,true,true,true,null]);
  expect((await db.runtime.query('select * from factact_private.portal_admin_list_scoped($1,$2,$3,$4,$5,$6,$7,$8,$9)',
   [ownerHash,tenant,service,contract,'CURRENT','RECIPIENT',address,null,25])).rows)
   .toEqual([expect.objectContaining({identity_id:identityId,role:'RECIPIENT',status:'INVITED'})]);
  expect((await db.admin.query('select 1 from factact.service_request_participants where actor_operator_id=$1',[operatorId])).rowCount).toBe(0);
  expect(await requests.contexts(actor)).toEqual([]);
  const jar:Cookies={};
  const start=await post('/auth/portal/start',jar,{email:address});
  expect(start.status).toBe(202);receive(start,jar);
  const verify=await post('/auth/portal/verify',jar,{code:mail.find(row=>row.to===address)!.code});
  expect(verify.status).toBe(200);receive(verify,jar);
  expect((await get('/api/request-contexts',jar)).body.data).toEqual([expect.objectContaining(scope)]);
  expect(await requests.contexts(actor)).toEqual([expect.objectContaining(scope)]);
  const endpoint='https://push.example.invalid/recipient-only';
  const sessionHash=hash(jar[cookieName]!);
  const subscription=await push.register(actor,sessionHash,{endpoint,keys:{p256dh:'test-p256dh',auth:'test-auth'}});
  const providerActor={tenantId:tenant,actorId:owner};
  const otherRecipient=id(),otherBinding=id(),providerRequest=id(),foreignRequest=id();
  await db.admin.query(`insert into factact.service_recipients(id,tenant_id,service_id,recipient_organization_id,recipient_type,status)
   values($1,$2,$3,$4,'ORGANIZATION','ACTIVE')`,[otherRecipient,tenant,service,otherCustomer]);
  await db.runtime.query('select factact_private.setup_bind_contract_recipients($1,$2,$3,$4,$5,$6)',
   [ownerHash,tenant,service,contract,JSON.stringify([{bindingId:otherBinding,recipientId:otherRecipient}]),'explicit other target']);
  expect(await internal.recipientTargets(providerActor,offering,null)).toMatchObject({items:expect.arrayContaining([
   {id:bindingId,name:'Customer A'},{id:otherBinding,name:'Customer B'},
  ])});
  await internal.create(providerActor,offering,{id:providerRequest,type:'SUPPORT_REQUEST',content:'To A only',targetBindingId:bindingId});
  await internal.create(providerActor,offering,{id:foreignRequest,type:'SUPPORT_REQUEST',content:'To B only',targetBindingId:otherBinding});
  await expect(internal.create(providerActor,offering,{id:providerRequest,type:'SUPPORT_REQUEST',content:'To A only',targetBindingId:otherBinding}))
   .rejects.toMatchObject({status:409});
  expect((await requests.list(actor,scope,{side:'RECEIVED',limit:20})).items.map(row=>row.id)).toEqual([providerRequest]);
  expect(await requests.resolveContext(actor,providerRequest,bindingId)).toEqual(scope);
  await expect(requests.resolveContext(actor,foreignRequest,bindingId)).rejects.toMatchObject({status:404});
  await expect(requests.resolveContext({...actor,tenantId:otherTenant},providerRequest,bindingId)).rejects.toMatchObject({status:404});
  const impact='select * from factact_private.portal_admin_identity_impact($1,$2,$3)';
  expect((await db.runtime.query(impact,[ownerHash,tenant,identityId])).rows)
   .toEqual([expect.objectContaining({service_name:'Helpdesk',role:'RECIPIENT'})]);
  await expect(db.runtime.query(impact,[ownerHash,otherTenant,identityId])).rejects.toMatchObject({code:'42501'});
  const originalStart=(await db.admin.query('select effective_from from factact.contract_service_recipients where id=$1',[bindingId])).rows[0].effective_from;
  await db.admin.query("update factact.contract_service_recipients set effective_from=now()+interval '1 hour' where id=$1",[bindingId]);
  await expect(requests.resolveContext(actor,providerRequest,bindingId)).rejects.toMatchObject({status:404});
  await db.admin.query('update factact.contract_service_recipients set effective_from=$2 where id=$1',[bindingId,originalStart]);
  await db.admin.query("update factact.contract_service_recipients set effective_until=clock_timestamp() where id=$1",[bindingId]);
  await expect(requests.resolveContext(actor,providerRequest,bindingId)).rejects.toMatchObject({status:404});
  await db.admin.query('update factact.contract_service_recipients set effective_until=null where id=$1',[bindingId]);
  await db.admin.query("update factact.service_recipients set status='INACTIVE' where id=$1",[recipientId]);
  await expect(requests.resolveContext(actor,providerRequest,bindingId)).rejects.toMatchObject({status:404});
  await db.admin.query("update factact.service_recipients set status='ACTIVE' where id=$1",[recipientId]);
  await requests.acknowledge(actor,scope,providerRequest,0);
  await expect(requests.resolveContext(actor,legacyRequest,bindingId)).rejects.toMatchObject({status:404});
  await expect(requests.create(actor,{...scope,bindingId:id()},{id:scopedRequest,type:'SUPPORT_REQUEST',content:'Scope tampering'}))
   .rejects.toMatchObject({status:404});
  await requests.create(actor,scope,{id:scopedRequest,type:'SUPPORT_REQUEST',content:'Explicit recipient'});
  expect(await requests.resolveContext(actor,scopedRequest)).toEqual(scope);
  expect((await requests.list(actor,scope,{side:'SENT',limit:20})).items.map(row=>row.id)).toEqual([scopedRequest]);
  await internal.respond({tenantId:tenant,actorId:owner},offering,scopedRequest,
   {commandId:id(),expectedRevision:0,status:'IN_PROGRESS',comment:'Synthetic response'});
  expect(await requests.notifications(actor,scope)).toMatchObject({unread:1,items:expect.arrayContaining([
   expect.objectContaining({requestId:scopedRequest,read:false}),expect.objectContaining({requestId:providerRequest,read:true}),
  ])});
  const sent:string[]=[];
  const worker=new PgRequestPushDelivery(db.runtime,async(_target,requestId)=>{
   sent.push(requestId);return {state:'ACCEPTED',httpStatus:201};
  },true);
  await worker.run(tenant);
  expect(sent).toEqual([scopedRequest]);
  await internal.respond({tenantId:tenant,actorId:owner},offering,scopedRequest,
   {commandId:id(),expectedRevision:1,status:'COMPLETED',comment:'Synthetic completion'});
  expect((await requests.notifications(actor,scope)).unread).toBe(2);
  await db.runtime.query('select factact_private.portal_admin_revoke_recipient_qualification($1,$2,$3,$4,$5)',
   [ownerHash,tenant,qualificationId,service,contract]);
  await expect(requests.resolveContext(actor,scopedRequest)).rejects.toMatchObject({status:404});
  await expect(requests.notifications(actor,scope)).rejects.toMatchObject({status:404});
  await worker.run(tenant);
  expect(sent).toEqual([scopedRequest]);
  await expect(push.register(actor,sessionHash,{endpoint,keys:{p256dh:'test-p256dh',auth:'test-auth'}}))
   .rejects.toMatchObject({status:404});
  await push.revoke(actor,sessionHash,subscription.id);
  expect(await push.status(actor,sessionHash,endpoint)).toEqual({id:null});
  expect(await internal.detail({tenantId:tenant,actorId:owner},offering,legacyRequest))
   .toMatchObject({id:legacyRequest});
  const contract2=id(),binding2=id();
  await db.admin.query("update factact.contract_profiles set status='INACTIVE',effective_to=now() where id=$1",[contract]);
  await db.admin.query(`insert into factact.contract_profiles(id,tenant_id,service_id,version,effective_from,status,configuration_json)
   values($1,$2,$3,2,now(),'ACTIVE','{}')`,[contract2,tenant,service]);
  await db.admin.query(`insert into factact.service_request_channels(tenant_id,service_id,contract_profile_id,provider_party_id,partner_party_id,enabled)
   values($1,$2,$3,$4,$5,true)`,[tenant,service,contract2,provider,customer]);
  const scope2={...scope,contractProfileId:contract2,bindingId:binding2};
  const attempts=mail.length;
  const lookup='select * from factact_private.portal_admin_existing_identity($1,$2,$3,$4,$5)';
  expect((await db.runtime.query(lookup,[ownerHash,tenant,service,contract2,address])).rows)
   .toEqual([expect.objectContaining({identity_id:identityId})]);
  await expect(requests.list(actor,scope2,{side:'SENT',limit:20})).rejects.toMatchObject({status:404});
  await db.runtime.query('select factact_private.setup_bind_contract_recipients($1,$2,$3,$4,$5,$6)',
   [ownerHash,tenant,service,contract2,JSON.stringify([{bindingId:binding2,recipientId}]),'explicit renewed binding']);
  await expect(requests.list(actor,scope2,{side:'SENT',limit:20})).rejects.toMatchObject({status:404});
  await db.runtime.query('select factact_private.portal_admin_issue_recipient_qualification($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
   [ownerHash,tenant,id(),identityId,service,contract2,recipientId,binding2,true,true,true,null]);
  expect((await get('/api/request-contexts',jar)).body.data).toEqual([expect.objectContaining(scope2)]);
  await expect(requests.resolveContext(actor,scopedRequest)).rejects.toMatchObject({status:404});
  expect(mail).toHaveLength(attempts);
 },40_000);
 it('pages more than two hundred portal identities inside the selected contract',async()=>{
  const {rows:generated}=await db.admin.query<{identity_id:string}>(`
   with fixture as materialized (select gen_random_uuid() operator_id,gen_random_uuid() identity_id,
    'scoped-page-'||n||'@example.invalid' email from generate_series(1,205) n),
   operators as (
    insert into factact.operators(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only)
    select operator_id,$1,email,'Scoped page fixture','ACTIVE','SCOPED',true from fixture returning id
   ), participants as (
    insert into factact.service_request_participants(tenant_id,service_id,contract_profile_id,actor_operator_id,
     party_role,can_create,can_read,can_respond,enabled)
    select $1,$2,$3,id,'PARTNER',false,true,false,true from operators
   )
   insert into factact_private.portal_identities(id,tenant_id,operator_id,email,status,invited_until,activated_at)
   select f.identity_id,$1,o.id,f.email,'ACTIVE',now()+interval '1 day',now()
   from fixture f join operators o on o.id=f.operator_id returning id identity_id`,[tenant,otherService,otherContract]);
  const result:string[]=[];
  let after:string|null=null;
  for(;;){
   const response:import('pg').QueryResult<{identity_id:string}>=await db.runtime.query(
    'select * from factact_private.portal_admin_list_scoped($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [ownerHash,tenant,otherService,otherContract,'ACTIVE','CONTRACT_PARTNER','scoped-page-',after,50]);
   result.push(...response.rows.map(row=>row.identity_id));
   if(response.rows.length<50)break;
   after=response.rows.at(-1)!.identity_id;
   if(result.length>205)throw Error('portal cursor did not advance');
  }
  expect(result).toEqual(generated.map(row=>row.identity_id).sort());
  expect(new Set(result).size).toBe(205);
 },40_000);
 it('separates two Person recipients of the same organization and contract',async()=>{
  const baseScope={serviceId:otherService,contractProfileId:otherContract};
  const subjects=[];
  for(const marker of ['p','q']){
   const person=id(),recipient=id(),bindingId=id(),operatorId=id(),identityId=id();
   await db.admin.query(`insert into factact.people(id,tenant_id,organization_id,display_name,lifecycle_status)
    values($1,$2,$3,$4,'ACTIVE')`,[person,tenant,otherCustomer,'Synthetic employee '+marker]);
   await db.runtime.query('select factact_private.setup_attach_person_recipient($1,$2,$3,$4,$5,$6)',
    [ownerHash,tenant,otherService,person,recipient,'confirmed direct Person recipient']);
   await db.runtime.query('select factact_private.setup_bind_contract_recipients($1,$2,$3,$4,$5,$6)',
    [ownerHash,tenant,otherService,otherContract,JSON.stringify([{bindingId,recipientId:recipient}]),'confirmed Person binding']);
   const address=marker+'-employee@example.invalid';
   await db.runtime.query('select factact_private.portal_admin_invite_recipient($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',
    [ownerHash,tenant,operatorId,identityId,address,'Synthetic employee '+marker,id(),otherService,otherContract,recipient,bindingId,true,true,false,null]);
   const jar:Cookies={};
   const start=await post('/auth/portal/start',jar,{email:address});expect(start.status).toBe(202);receive(start,jar);
   const verified=await post('/auth/portal/verify',jar,{code:mail.find(x=>x.to===address)!.code});
   expect(verified.status).toBe(200);receive(verified,jar);
   const actor={tenantId:tenant,actorId:operatorId},scope={...baseScope,bindingId},requestId=id();
   await requests.create(actor,scope,{id:requestId,type:'INQUIRY',content:'Synthetic employee request'});
   subjects.push({actor,scope,requestId,jar});
  }
  for(const [self,other] of [[subjects[0]!,subjects[1]!],[subjects[1]!,subjects[0]!]] as const){
   expect((await requests.list(self.actor,self.scope,{side:'SENT',limit:10})).items.map(row=>row.id)).toEqual([self.requestId]);
   await expect(requests.list(self.actor,other.scope,{side:'SENT',limit:10})).rejects.toMatchObject({status:404});
   expect((await get('/api/requests/'+other.requestId,self.jar)).status).toBe(404);
  }
 },40_000);
});
