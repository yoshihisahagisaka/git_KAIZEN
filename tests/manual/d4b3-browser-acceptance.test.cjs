const test=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../scripts/d4b3-browser-acceptance/browser-template.js'),'utf8');
const sandbox={module:{exports:{}}};vm.runInNewContext(source,sandbox);const c=sandbox.module.exports;
const clone=x=>JSON.parse(JSON.stringify(x));
const now=Date.parse('2026-12-14T03:00:00.000Z');const from=new Date(now-60000).toISOString(),until=new Date(now+3600000).toISOString();
const id=n=>`d4b00000-0000-4000-8000-00000000${n}`;
// Synthetic mock only. The real generated asset uses the canonical repo builder.
const common={actorOperatorId:c.IDS.reception,serviceId:c.IDS.service,contractProfileId:c.IDS.contract,effectiveFrom:from,effectiveUntil:until};
const grant=(n,objectKind,operations,scope)=>({...common,requestId:id(n),objectKind,operations,scope,reason:'synthetic mock'});
const p={preparation:[grant('0811','SUPPORT',['CREATE','UPDATE'],{kind:'SERVICE'}),grant('0812','REGISTRY',['READ'],{kind:'SERVICE_RECIPIENT',serviceRecipientId:c.IDS.A.recipient}),grant('0813','REGISTRY',['READ'],{kind:'SERVICE_RECIPIENT',serviceRecipientId:c.IDS.B.recipient})],isolation:grant('0801','SUPPORT',['READ'],{kind:'SERVICE_RECIPIENT',serviceRecipientId:c.IDS.A.recipient}),revocations:{preparation:['0811','0812','0813'].map((n,i)=>({grantId:id(n),payload:{requestId:id(['0821','0822','0823'][i]),reason:'synthetic mock'}})),isolation:{grantId:id('0801'),payload:{requestId:id('0802'),reason:'synthetic mock'}}}};
const tenant=id('0900'),owner=id('0901'),works={A:{eventId:id('0902'),workId:id('0903')},B:{eventId:id('0904'),workId:id('0905')}};
const response=(status,value)=>({status,json:async()=>value});const ok=(data,status=200)=>response(status,{ok:true,data});const deny=(status,code)=>response(status,{ok:false,error:{code}});
function harness(role='owner',plan=p) {let actor=role==='owner'?owner:c.IDS.reception,loggedIn=true,mode='none',confirmed=new Set(),requests=[];
 const transport=async(url,opt)=>{requests.push({url,opt});assert.equal(opt.credentials,'same-origin');assert.equal(opt.redirect,'error');assert.equal(opt.cache,'no-store');if(url==='/api/session')return loggedIn?ok({operator:{id:actor,tenantId:tenant,tenantName:'atLIB',readAuthorityMode:'SCOPED',requestPortalOnly:false,roles:[]},csrfToken:'mock-csrf'}):deny(401,'UNAUTHENTICATED');
  if(!loggedIn)return deny(401,'UNAUTHENTICATED');if(opt.method==='POST')assert.equal(opt.headers['x-csrf-token'],'mock-csrf');let b=opt.body?JSON.parse(opt.body):null;
  if(url==='/api/admin/scoped-grants')return b.reason.endsWith('[synthetic conflict probe]')?deny(409,'GRANT_REQUEST_CONFLICT'):ok({grantId:b.requestId});
  if(url.endsWith('/revoke'))return ok({grantId:url.split('/')[4]});
  if(url.endsWith('/existing-caller')){const k=b.caller.personId===c.IDS.A.person?'A':'B';assert.equal(b.decision,'REQUIRED');return ok(works[k],201);}
  for(const k of ['A','B'])if(url.includes(works[k].eventId+'/beneficiary')){if(opt.method==='POST'){assert.equal(b.humanConfirmed,true);assert.equal(b.organizationId,c.IDS[k].organization);confirmed.add(k);return ok({eventId:works[k].eventId,decisionId:id('0999'),revision:1,kind:'CONFIRMED'});}return ok({...works[k],serviceId:c.IDS.service,callerOrganizationId:c.IDS[k].organization,canConfirm:true,beneficiaryRevision:confirmed.has(k)?1:0,beneficiaryKind:confirmed.has(k)?'CONFIRMED':null});}
  if(url==='/auth/logout'){loggedIn=false;return ok({});}
  if(url.endsWith('/responses'))return mode==='unsafe'?ok({}):deny(404,'NOT_FOUND');
  if(url.includes('/api/scoped/support-work?'))return ok({items:mode==='isolated'||mode==='unsafe'?[{workId:works.A.workId}]:[],nextCursor:null});
  if(url.endsWith(works.A.workId)&&(mode==='isolated'||mode==='unsafe'))return ok({workId:works.A.workId,serviceId:c.IDS.service,contractProfileId:c.IDS.contract,serviceRecipientId:c.IDS.A.recipient,canUpdate:false});
  return deny(404,'NOT_FOUND');};
 return {client:c.createClient(plan,transport,()=>c.ORIGIN,()=>now),requests,setActor:x=>actor=x,setMode:x=>mode=x};}
test('fixed plan denies scope widening, invalid IDs and >24h window',()=>{assert.equal(c.validatePlan(p),p);let bad=clone(p);bad.preparation[1].scope={kind:'SERVICE'};assert.throws(()=>c.validatePlan(bad),/PLAN_SCOPE_MISMATCH/);bad=clone(p);bad.isolation.requestId=id('0990');assert.throws(()=>c.validatePlan(bad),/PLAN_SCOPE_MISMATCH/);bad=clone(p);bad.isolation.effectiveUntil=new Date(now+90000000).toISOString();assert.throws(()=>c.validatePlan(bad),/INVALID_WINDOW/);});
test('owner issue/replay/conflict/revoke uses canonical payload; no csrf in body',async()=>{const h=harness();for(const g of p.preparation)await h.client.issue(g);for(const r of p.revocations.preparation)await h.client.revoke(r);await h.client.issue(p.isolation);await h.client.isolationReplay();await h.client.revoke(p.revocations.isolation);const posts=h.requests.filter(r=>r.opt.method==='POST');assert.equal(posts.length,10);assert.deepEqual(JSON.parse(posts[0].opt.body),p.preparation[0]);assert.deepEqual(JSON.parse(posts[3].opt.body),p.revocations.preparation[0].payload);assert.ok(posts.every(r=>!r.opt.body.includes('mock-csrf')));});
test('wrong Actor and changed Session stop before POST',async()=>{const h=harness('reception');await assert.rejects(h.client.issue(p.isolation),/WRONG_ACTOR/);assert.ok(h.requests.every(r=>r.opt.method==='GET'));const h2=harness();await h2.client.session();h2.setActor(c.IDS.reception);await assert.rejects(h2.client.issue(p.isolation),/SESSION_CHANGED/);assert.ok(h2.requests.every(r=>r.opt.method==='GET'));});
test('intake and beneficiary remain independent commands; handoff excludes session data',async()=>{const h=harness('reception');for(const k of ['A','B']){const w=await h.client.intake(k);await h.client.receipt(k,w,false);await h.client.confirmBeneficiary(k,w);}const record=c.workRecord(p,tenant,works);assert.deepEqual(clone(c.checkWorks(record,p,tenant)),works);assert.equal(JSON.stringify(record).includes('mock-csrf'),false);assert.throws(()=>c.checkWorks({...record,A:works.B},p,tenant),/WORK_ID_COLLISION/);assert.throws(()=>c.checkPreparation({...c.preparationRecord(p,tenant),tenantId:owner},p,tenant),/PREPARATION_RECORD_MISMATCH/);});
test('nonempty isolation / update denial / revocation / same-session logout',async()=>{const h=harness('reception');h.setMode('isolated');assert.deepEqual(clone(await h.client.checkIsolation(works)),{A:200,B:404,missing:404,list:'A_ONLY',BUpdate:404});h.setMode('none');await h.client.checkRevoked(works);await h.client.logout();});
test('unexpected B update success stops instead of compensating',async()=>{const h=harness('reception');h.setMode('unsafe');await assert.rejects(h.client.checkIsolation(works),/DENIAL_CONTRACT_MISMATCH/);assert.equal(h.requests.filter(x=>x.url.endsWith('/responses')).length,1);});
test('wrong origin and expired grant deny mutation',async()=>{let calls=0;const t=async()=>{calls++;return ok({operator:{id:owner,tenantId:tenant,tenantName:'atLIB',readAuthorityMode:'SCOPED',requestPortalOnly:false,roles:[]},csrfToken:'mock-csrf'});};await assert.rejects(c.createClient(p,t,()=> 'https://example.invalid',()=>now).issue(p.isolation),/ORIGIN_MISMATCH/);assert.equal(calls,0);await assert.rejects(c.createClient(p,t,()=>c.ORIGIN,()=>now+7200000).issue(p.isolation),/GRANT_WINDOW_NOT_ACTIVE/);assert.equal(calls,1);});
test('network failure is unknown outcome and no retry',async()=>{let posts=0;const t=async(url,opt)=>{if(opt.method==='POST'){posts++;throw Error('network');}return ok({operator:{id:owner,tenantId:tenant,tenantName:'atLIB',readAuthorityMode:'SCOPED',requestPortalOnly:false,roles:[]},csrfToken:'mock-csrf'});};await assert.rejects(c.createClient(p,t,()=>c.ORIGIN,()=>now).issue(p.isolation),/REQUEST_FAILED_UNKNOWN_OUTCOME/);assert.equal(posts,1);});

function r02Plan(){return {resume:true,preparation:[],isolation:{...p.isolation,requestId:id('0851'),reason:'D4-B3 Customer A isolation remaining browser acceptance'},revocations:{preparation:[],isolation:{grantId:id('0851'),payload:{requestId:id('0852'),reason:'D4-B3 Customer A isolation remaining browser acceptance ended'}}}};}
test('R02 allows only one canonical A READ grant; rejects widening and R01 reuse',()=>{
 const plan=r02Plan();assert.equal(c.validatePlan(plan),plan);
 const widened=clone(plan);widened.isolation.operations=['READ','UPDATE'];assert.throws(()=>c.validatePlan(widened),/R02_SCOPE_MISMATCH/);
 const old=clone(plan);old.isolation.requestId=id('0801');assert.throws(()=>c.validatePlan(old),/R02_SCOPE_MISMATCH/);
 const extra=clone(plan);extra.preparation=[p.preparation[0]];assert.throws(()=>c.validatePlan(extra),/INVALID_R02_PLAN/);
});
test('R02 same-session marker blocks a changed session before subsequent requests',async()=>{
 const plan=r02Plan();let csrf='mock-csrf-one',requests=0;
 const t=async()=>{requests++;return ok({operator:{id:c.IDS.reception,tenantId:tenant,tenantName:'atLIB',readAuthorityMode:'SCOPED',requestPortalOnly:false,roles:[]},csrfToken:csrf});};
 const client=c.createClient(plan,t,()=>c.ORIGIN,()=>now);
 await client.session();csrf='mock-csrf-two';await assert.rejects(client.checkIsolation(works),/SESSION_CHANGED/);assert.equal(requests,2);
});
test('R02 only new issue and revoke; no replay or prep',async()=>{
 const plan=r02Plan();let calls=[];
 const t=async(url,opt)=>{if(url==='/api/session')return ok({operator:{id:owner,tenantId:tenant,tenantName:'atLIB',readAuthorityMode:'SCOPED',requestPortalOnly:false,roles:[]},csrfToken:'mock-csrf'});
 calls.push([url,JSON.parse(opt.body)]);return ok({grantId:id('0851')});};
 const client=c.createClient(plan,t,()=>c.ORIGIN,()=>now);
 await assert.rejects(client.issue(p.preparation[0]),/UNAPPROVED_GRANT/);
 await client.issue(plan.isolation);await client.revoke(plan.revocations.isolation);
 assert.equal(calls.length,2);assert.deepEqual(calls[0][1],plan.isolation);assert.deepEqual(calls[1][1],plan.revocations.isolation.payload);
});

test('R02 performs remaining read, denial, revoke and logout with original canonical client',async()=>{
 const h=harness('reception',r02Plan());h.setMode('isolated');
 assert.deepEqual(clone(await h.client.checkIsolation(works)),{A:200,B:404,missing:404,list:'A_ONLY',BUpdate:404});
 h.setMode('none');await h.client.checkRevoked(works);await h.client.logout();
 assert.equal(h.requests.filter(x=>x.url.endsWith('/responses')).length,1);
 assert.equal(h.requests.filter(x=>x.url==='/auth/logout').length,1);
 assert.ok(!h.requests.some(x=>x.url.includes('/support-intake')));
});
