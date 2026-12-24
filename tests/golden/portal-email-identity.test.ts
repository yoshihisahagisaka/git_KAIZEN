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
import {readAclLedger,portalReadback,verifyMigrationManifest} from '../../scripts/cloud-sql-migration-runner.js';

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
  expect((await verifyMigrationManifest('scripts/cloud-sql-migration-manifest.json','supabase/migrations')).versions).toHaveLength(77);
  const ledger=await readAclLedger('scripts/cloud-sql-migration-acl-ledger.json');
  const c=await db.migrator.connect();try{expect(await portalReadback(c,ledger,true)).toEqual({portalExecutorFunctions:14,portalRuntimePolicies:11,setupExecutorFunctions:8,setupPolicies:11});}finally{c.release();}
  await expect(pool.query('select * from factact.work')).rejects.toMatchObject({code:'42501'});
  await expect(pool.query('select * from factact_private.portal_devices')).rejects.toMatchObject({code:'42501'});
  await expect(pool.query('select factact_private.portal_admin_list($1,$2)',[ownerHash,tenant])).rejects.toMatchObject({code:'42501'});
  await expect(db.runtime.query('select * from factact_private.portal_admin_list($1,$2)',[ownerHash,otherTenant])).rejects.toMatchObject({code:'42501'});
  await expect(pool.query('select factact_private.create_verified_session($1,$2,$3,$4,$5,$6)',[hash('bad'),tenant,owner,'csrf',issuer,ownerSubject])).rejects.toMatchObject({code:'42501'});
 });
 it('invite → OTP → scope → push → resume → revoke and logout, no real network',async()=>{
  await invite(partner,subject,email,service,contract);await invite(otherPartner,otherSubject,otherEmail,otherService,otherContract);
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

});
