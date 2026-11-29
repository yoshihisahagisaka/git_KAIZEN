import {randomUUID} from 'node:crypto';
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
