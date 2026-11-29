import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {ids,testDatabase} from '../fixtures/database.js';
import {PgIdentityStore} from '../../apps/web/src/server/persistence/identity-store.js';
import {tokenHash} from '../../apps/web/src/server/auth/pkce.js';
import {withTenant} from '../../apps/web/src/server/persistence/database.js';
import {previewCustomerImport} from '../../packages/application/src/customer-import-preview.js';

let db:Awaited<ReturnType<typeof testDatabase>>;
let identity:PgIdentityStore;
const proposer=randomUUID(),reviewer=randomUUID(),issuer='https://accounts.google.com';
const pHash=tokenHash('synthetic-import-proposer'),rHash=tokenHash('synthetic-import-reviewer');
let proposerGrant:string;
beforeAll(async()=>{db=await testDatabase();identity=new PgIdentityStore(db.runtime,db.oidc);},120_000);
afterAll(async()=>await db?.close(),60_000);
async function actor(id:string,hash:string,subject:string,operations:string[]){
 await db.admin.query(`insert into factact.operators(id,tenant_id,email,display_name,status)
 values($1,$2,$3,$4,'ACTIVE')`,[id,ids.tenant,subject+'@example.invalid',subject]);
 await db.admin.query(`insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,is_login_default)
 values($1,$2,$3,$4,true)`,[issuer,subject,ids.tenant,id]);
 await identity.createVerifiedSession(hash,{tenantId:ids.tenant,operatorId:id},'csrf',{issuer,subject});
 const g=randomUUID();
 await db.admin.query(`insert into factact.scoped_actor_grants
 (id,tenant_id,actor_operator_id,service_id,contract_profile_id,scope_kind,object_kind,operations,effective_from,issued_by_operator_id)
 values($1,$2,$3,$4,$5,'SERVICE','REGISTRY',$6,now()-interval '1 day',$7)`,[g,ids.tenant,id,ids.service,ids.contract,operations,ids.operator]);
 return g;
}
beforeEach(async()=>{
 await db.reset();
 proposerGrant=await actor(proposer,pHash,'synthetic-import-proposer',['READ','CREATE']);
 await actor(reviewer,rHash,'synthetic-import-reviewer',['READ','REVIEW','APPROVE']);
},60_000);
const proposalSql='select factact.initial_org_import_propose_session($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as id';
type Input={request?:string;service?:string;existing?:string|null;name?:string;phone?:string|null;add?:boolean;row?:number;hash?:string};
async function propose(o:Input={}){
 const existing=o.existing??null;
 const {rows}=await withTenant(db.runtime,ids.tenant,c=>c.query<{id:string}>(proposalSql,[
  o.hash??pHash,o.request??randomUUID(),o.service??ids.service,existing,'synthetic organizations.csv',o.row??2,
  o.name??'株式会社ダミー新規',o.phone===undefined?'03-0000-0000':o.phone,o.add??true,existing===null,'初期情報採用候補',
 ]));
 return rows[0]!.id;
}
async function confirm(id:string,hash=rHash,summary='独立した初期情報採用確認'){
 const {rows}=await withTenant(db.runtime,ids.tenant,c=>c.query<{id:string}>(
  'select factact.initial_org_import_confirm_session($1,$2,$3) as id',[hash,id,summary]));
 return rows[0]!.id;
}
async function status(change:string){
 return (await db.admin.query('select status,import_organization_subject_id from factact.changes where id=$1',[change])).rows[0]!;
}
describe('Organization initial import typed Change and DB adoption (synthetic only)',()=>{
 it('registers an actual dummy Organization, Recipient and unverified contact only after independent review; exact retry is idempotent',async()=>{
  const file=readFileSync(new URL('../fixtures/initial-import/organizations.csv',import.meta.url),'utf8');
  const preview=previewCustomerImport(file);
  if(!preview.ok)throw Error('fixture invalid');
  const row=preview.rows[0]!;
  const input={request:randomUUID(),name:row.company,phone:row.phone,row:row.row};
  const change=await propose(input);
  expect(await propose(input)).toBe(change);
  await expect(propose({...input,name:'別企業'})).rejects.toMatchObject({code:'23505'});
  const before=await status(change);expect(before.status).toBe('PROPOSED');
  const target=before.import_organization_subject_id;
  expect((await db.admin.query('select id from factact.organizations where id=$1',[target])).rowCount).toBe(0);
  await expect(confirm(change,pHash)).rejects.toMatchObject({code:'42501'});
  expect(await confirm(change)).toBe(change);
  expect(await confirm(change)).toBe(change);
  await expect(confirm(change,rHash,'different')).rejects.toMatchObject({code:'23505'});
  expect((await status(change)).status).toBe('COMMITTED');
  expect((await db.admin.query('select name from factact.organizations where id=$1',[target])).rows).toEqual([{name:row.company}]);
  expect((await db.admin.query('select recipient_organization_id,status from factact.service_recipients where service_id=$1 and recipient_organization_id=$2',[ids.service,target])).rows).toEqual([{recipient_organization_id:target,status:'ACTIVE'}]);
  expect((await db.admin.query('select normalized_phone,verification_state,verified_at from factact.contact_points where organization_id=$1',[target])).rows)
   .toEqual([{normalized_phone:row.normalizedPhone,verification_state:'UNVERIFIED',verified_at:null}]);
  expect((await db.admin.query('select event_type from factact.audit_events where aggregate_id=$1 order by sequence',[change])).rows.map(x=>x.event_type))
   .toEqual(['INITIAL_IMPORT_PROPOSED','INITIAL_IMPORT_VERIFIED','INITIAL_IMPORT_COMMITTED']);
  expect((await db.admin.query('select count(*)::int n from factact.work')).rows[0].n).toBe(0);
  expect((await db.admin.query('select count(*)::int n from factact.scoped_actor_grants')).rows[0].n).toBe(2);
 });
 it('reuses only enrolled organization and preserves existing verified contact and name',async()=>{
  await expect(propose({existing:ids.organization})).rejects.toMatchObject({code:'42501'});
  await db.admin.query(`insert into factact.service_recipients(id,tenant_id,service_id,recipient_type,recipient_organization_id)
   values($1,$2,$3,'ORGANIZATION',$4)`,[randomUUID(),ids.tenant,ids.service,ids.organization]);
  await db.admin.query(`insert into factact.contact_points(id,tenant_id,organization_id,display_phone,normalized_phone,source,observed_at,verification_state,verified_at)
   values($1,$2,$3,'03-0000-0000','0300000000','synthetic verified',now(),'VERIFIED',now())`,[randomUUID(),ids.tenant,ids.organization]);
  const c=await propose({existing:ids.organization,name:'別表記'});
  await confirm(c);
  expect((await db.admin.query('select name from factact.organizations where id=$1',[ids.organization])).rows).toEqual([{name:'Example株式会社'}]);
  expect((await db.admin.query('select source,verification_state from factact.contact_points where organization_id=$1',[ids.organization])).rows)
   .toEqual([{source:'synthetic verified',verification_state:'VERIFIED'}]);
 });
 it('rejects invalid session, foreign service, duplicate new name and revoked proposer before mutation',async()=>{
  await expect(propose({hash:'not-a-session'})).rejects.toMatchObject({code:'42501'});
  await expect(propose({service:randomUUID()})).rejects.toMatchObject({code:'42501'});
  await expect(propose({name:'株式会社Example'})).rejects.toMatchObject({code:'40001'});
  const c=await propose();
  await db.admin.query(`update factact.scoped_actor_grants set status='REVOKED',revoked_at=now(),revoked_by_operator_id=$2,revocation_reason='synthetic'
    where id=$1`,[proposerGrant,ids.operator]);
  await expect(confirm(c)).rejects.toMatchObject({code:'42501'});
  const result=await status(c);expect(result.status).toBe('PROPOSED');
  expect((await db.admin.query('select id from factact.organizations where id=$1',[result.import_organization_subject_id])).rowCount).toBe(0);
 });
 it('denies direct runtime source read/write and contact mutation',async()=>{
  await expect(db.runtime.query('select * from factact.initial_organization_import_requests')).rejects.toMatchObject({code:'42501'});
  await expect(db.runtime.query("update factact.contact_points set verification_state='VERIFIED'")).rejects.toMatchObject({code:'42501'});
  const c=await propose();
  const visible=await withTenant(db.runtime,ids.tenant,cl=>cl.query('select id from factact.changes where id=$1',[c]));
  expect(visible.rowCount).toBe(0);
 });
 it('serializes two import candidates for the same normalized name and rejects second adoption',async()=>{
  const a=await propose({name:'株式会社ダミー競合'}),b=await propose({name:'ダミー競合株式会社'});
  const results=await Promise.allSettled([confirm(a),confirm(b)]);
  expect(results.filter(x=>x.status==='fulfilled')).toHaveLength(1);
  const rejected=results.find(x=>x.status==='rejected');
  expect(rejected).toMatchObject({status:'rejected',reason:{code:'40001'}});
  expect((await db.admin.query("select count(*)::int n from factact.organizations where name in ('株式会社ダミー競合','ダミー競合株式会社')")).rows[0].n).toBe(1);
 });
});
