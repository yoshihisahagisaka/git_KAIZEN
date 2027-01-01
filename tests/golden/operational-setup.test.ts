import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testDatabase} from '../fixtures/database.js';
import {PgOperationalSetup} from '../../apps/web/src/server/persistence/operational-setup.js';
import {PgScopedGrantManager} from '../../apps/web/src/server/persistence/scoped-grant-manager.js';
import {PgScopedAccessReader} from '../../apps/web/src/server/persistence/scoped-access-reader.js';
import {assertSchemaReady} from '../../apps/web/src/server/persistence/schema-ready.js';
import {PgIdentityStore} from '../../apps/web/src/server/persistence/identity-store.js';
import {withTenant} from '../../apps/web/src/server/persistence/database.js';
const issuer='https://accounts.google.com',tenant=randomUUID(),other=randomUUID(),owner=randomUUID(),op=randomUUID();
const ownerHash='a'.repeat(64),staffHash='b'.repeat(64);
let db:Awaited<ReturnType<typeof testDatabase>>,setup:PgOperationalSetup,grants:PgScopedGrantManager;
beforeAll(async()=>{
 db=await testDatabase({migrationAsNonSuperuser:true,skipSeed:true});
 setup=new PgOperationalSetup(db.runtime);grants=new PgScopedGrantManager(db.runtime);
 await db.admin.query("insert into factact.tenants(id,name,status) values($1,'A','ACTIVE'),($2,'B','ACTIVE')",[tenant,other]);
 await db.admin.query("insert into factact.operators(id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only) values($1,$2,'owner@atlib.jp','Owner','ACTIVE','SCOPED',false)",[owner,tenant]);
 await db.admin.query("insert into factact_private.operator_identities(issuer,subject,tenant_id,operator_id,status,is_login_default) values($1,'owner-test',$2,$3,'ACTIVE',true)",[issuer,tenant,owner]);
 await db.admin.query("insert into factact_private.scoped_grant_approvers(issuer,subject,approved_email) values($1,'owner-test','yoshihisa.hagisaka@atlib.jp')",[issuer]);
 await db.oidc.query('select factact_private.create_verified_session($1,$2,$3,$4,$5,$6)',[ownerHash,tenant,owner,'csrf',issuer,'owner-test']);
},180000);
afterAll(async()=>await db?.close(),60000);
describe('Operational setup uses the existing verified admin and scoped authority',()=>{
 it('keeps the four business account storage tables fail-closed for Runtime',async()=>{
  const names=['applications','business_accounts','business_account_assignments','business_account_change_requests'];
  const tables=await db.admin.query<{name:string;forced:boolean;privileged:boolean}>(`
   select c.relname name,c.relrowsecurity and c.relforcerowsecurity forced,
    has_table_privilege('factact_runtime',c.oid,'SELECT,INSERT,UPDATE,DELETE') privileged
   from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
   where n.nspname='factact' and c.relname=any($1::text[]) order by c.relname`,[names]);
  expect(tables.rows).toEqual(names.sort().map(name=>({name,forced:true,privileged:false})));
  await expect(db.runtime.query('select id from factact.business_accounts')).rejects.toMatchObject({code:'42501'});
  await expect(db.runtime.query('delete from factact.business_account_change_requests')).rejects.toMatchObject({code:'42501'});
 });
 it('registers the initial contract and explicitly assigns existing actors without auto Authority',async()=>{
  const partner=randomUUID(),provider=randomUUID(),recipient=randomUUID(),service=randomUUID(),contract=randomUUID();
  const input={serviceId:service,contractId:contract,organizationId:partner,newOrganization:'Synthetic Partner',name:'Synthetic Helpdesk',pcBasis:'Synthetic helpdesk scope',reason:'Synthetic approved setup'};
  await expect(setup.overview(ownerHash,other,{organizationQuery:''})).rejects.toMatchObject({status:403});
  await expect(setup.create(ownerHash,tenant,input)).resolves.toEqual({id:service});
  const folder='https://drive.example.test/folders/synthetic';
  await expect(setup.contractFolder(ownerHash,tenant,{serviceId:service})).resolves.toEqual({url:null});
  await expect(setup.setContractFolder(ownerHash,tenant,{serviceId:service,url:folder,reason:'Synthetic folder'}))
   .resolves.toEqual({changed:true});
  await expect(setup.setContractFolder(ownerHash,tenant,{serviceId:service,url:folder,reason:'Same link'}))
   .resolves.toEqual({changed:false});
  await expect(setup.contractFolder(ownerHash,other,{serviceId:service})).rejects.toMatchObject({status:403});
  await expect(withTenant(db.runtime,tenant,client=>client.query(
   'select contract_folder_url from factact.services where id=$1',[service]))).rejects.toMatchObject({code:'42501'});
  for(const projection of ['s.*','to_jsonb(s)']){
   await expect(withTenant(db.runtime,tenant,client=>client.query(
    'select '+projection+' from factact.services s where id=$1',[service]))).rejects.toMatchObject({code:'42501'});
  }
  const columns=['id','tenant_id','organization_id','service_model_code','name','status','created_at','updated_at'];
  const acl=await db.admin.query(`select has_table_privilege('factact_runtime','factact.services','SELECT') as table_select,
   (select bool_and(has_column_privilege('factact_runtime','factact.services',c,'SELECT')) from unnest($1::text[]) c) as old_columns,
   has_column_privilege('factact_runtime','factact.services','contract_folder_url','SELECT,UPDATE') as runtime_folder,
   has_column_privilege('factact_portal_runtime','factact.services','contract_folder_url','SELECT,UPDATE') as portal_folder,
   has_function_privilege('factact_portal_runtime','factact_private.setup_contract_folder(text,uuid,uuid)','EXECUTE') as portal_rpc`,[columns]);
  expect(acl.rows).toEqual([{table_select:false,old_columns:true,runtime_folder:false,portal_folder:false,portal_rpc:false}]);
  await expect(db.runtime.query('select factact_private.setup_set_contract_folder($1,$2,$3,$4,$5)',
   [ownerHash,tenant,service,'https://user@drive.example.test/folders/synthetic','Rejected URL']))
   .rejects.toMatchObject({code:'22023'});
  await expect(setup.contractFolder(ownerHash,tenant,{serviceId:service})).resolves.toEqual({url:folder});
  await expect(setup.setContractFolder(ownerHash,tenant,{serviceId:service,url:null,reason:'Remove link'}))
   .resolves.toEqual({changed:true});
  await expect(setup.create(ownerHash,tenant,input)).resolves.toEqual({id:service});
  await expect(setup.create(ownerHash,tenant,{...input,name:'different'})).rejects.toMatchObject({status:409});
  await setup.party(ownerHash,tenant,{id:provider,name:'Synthetic Provider',reason:'Contract provider'});
  await setup.party(ownerHash,tenant,{id:recipient,name:'Synthetic Recipient',reason:'Synthetic confirmed organization'});
  await setup.attach(ownerHash,tenant,{serviceId:service,organizationId:recipient,recipientId:randomUUID(),reason:'confirmed member'});
  const otherService=randomUUID();
  await setup.create(ownerHash,tenant,{...input,serviceId:otherService,contractId:randomUUID(),newOrganization:null,name:'Unassigned Helpdesk'});
  const reader=new PgScopedAccessReader(db.runtime);
  await assertSchemaReady(db.runtime);
  expect((await reader.scopedSupportServiceContexts(tenant,owner,20,null)).items).toEqual([]);
  const before=await setup.overview(ownerHash,tenant,{serviceId:service,organizationQuery:''});
  expect(before.actors).toEqual([expect.objectContaining({id:owner})]);
  expect(before.contracts).toEqual([expect.objectContaining({id:contract,effective:true})]);
  expect(before.recipients).toHaveLength(1);expect(before.grants).toHaveLength(0);
  const bindingId=randomUUID(),recipientId=before.recipients[0]!.id;
  const bindings=()=>setup.contractRecipients(ownerHash,tenant,{serviceId:service,contractId:contract});
  expect(await bindings()).toEqual([expect.objectContaining({recipientId,bindingId:null,status:'UNBOUND'})]);
  await expect(setup.contractRecipients(ownerHash,tenant,{serviceId:otherService,contractId:contract})).rejects.toMatchObject({status:403});
  const bind='select factact_private.setup_bind_contract_recipients($1,$2,$3,$4,$5,$6) value';
  const revoke='select factact_private.setup_revoke_contract_recipient($1,$2,$3,$4,$5,$6) value';
  const params=[ownerHash,tenant,service,contract,JSON.stringify([{bindingId,recipientId}]),'explicit scope'];
  await expect(db.runtime.query(bind,[...params.slice(0,1),other,...params.slice(2)])).rejects.toMatchObject({code:'42501'});
  expect((await db.runtime.query(bind,params)).rows).toEqual([{value:[{bindingId,recipientId}]}]);
  expect((await db.runtime.query(bind,params)).rows).toEqual([{value:[{bindingId,recipientId}]}]);
  expect(await bindings()).toEqual([expect.objectContaining({recipientId,bindingId,status:'EFFECTIVE'})]);
  expect((await db.admin.query(`
   select c.relrowsecurity and c.relforcerowsecurity forced,
    has_table_privilege('factact_runtime',c.oid,'SELECT,INSERT,UPDATE,DELETE') runtime,
    has_table_privilege('factact_portal_runtime',c.oid,'SELECT,INSERT,UPDATE,DELETE') portal
   from pg_catalog.pg_class c
   where c.oid='factact_private.portal_recipient_qualifications'::regclass
  `)).rows).toEqual([{forced:true,runtime:false,portal:false}]);
  const portalOperator=randomUUID(),portalIdentity=randomUUID(),qualificationId=randomUUID();
  await db.admin.query(`insert into factact.service_request_channels
   (tenant_id,service_id,contract_profile_id,provider_party_id,partner_party_id,enabled)
   values($1,$2,$3,$4,$5,true)`,[tenant,service,contract,provider,partner]);
  await db.admin.query(`insert into factact.operators
   (id,tenant_id,email,display_name,status,read_authority_mode,request_portal_only)
   values($1,$2,'synthetic-qualification@example.net','Synthetic Portal','ACTIVE','SCOPED',true)`,[portalOperator,tenant]);
  await db.admin.query(`insert into factact_private.portal_identities
   (id,tenant_id,operator_id,email,status,invited_until,activated_at)
   values($1,$2,$3,'synthetic-qualification@example.net','ACTIVE',now()+interval '1 day',now())`,
   [portalIdentity,tenant,portalOperator]);
  const qualify='select factact_private.portal_admin_issue_recipient_qualification($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) value';
  const qualificationArgs=[ownerHash,tenant,qualificationId,portalIdentity,service,contract,recipientId,bindingId,false,true,false,null];
  await expect(db.runtime.query(qualify,[...qualificationArgs.slice(0,7),randomUUID(),...qualificationArgs.slice(8)]))
   .rejects.toMatchObject({code:'42501'});
  expect((await db.runtime.query(qualify,qualificationArgs)).rows).toEqual([{value:qualificationId}]);
  const revokeQualification='select factact_private.portal_admin_revoke_recipient_qualification($1,$2,$3,$4,$5) value';
  expect((await db.runtime.query(revokeQualification,[ownerHash,tenant,qualificationId,otherService,contract])).rows)
   .toEqual([{value:false}]);
  const revokeQualificationArgs=[ownerHash,tenant,qualificationId,service,contract];
  expect((await db.runtime.query(revokeQualification,revokeQualificationArgs)).rows).toEqual([{value:true}]);
  expect((await db.runtime.query(revokeQualification,revokeQualificationArgs)).rows).toEqual([{value:true}]);
  expect((await db.admin.query('select event_type from factact.audit_events where aggregate_id=$1 order by sequence',[qualificationId])).rows)
   .toEqual([{event_type:'PORTAL_RECIPIENT_QUALIFICATION_ISSUED'},{event_type:'PORTAL_RECIPIENT_QUALIFICATION_REVOKED'}]);
  const listAccounts=(selectedOwner:string)=>withTenant(db.runtime,tenant,tx=>tx.query(
   'select factact.business_account_list_session($1,$2,$3,$4,$5,$6,$7,$8) value',
   [ownerHash,service,contract,recipientId,'ORGANIZATION',selectedOwner,25,null]),true);
  await expect(listAccounts(recipient)).rejects.toMatchObject({code:'42501'});
  const accountReadGrant=randomUUID();
  await grants.issue(ownerHash,{requestId:accountReadGrant,actorOperatorId:owner,serviceId:service,contractProfileId:contract,
   scope:{kind:'SERVICE_RECIPIENT',serviceRecipientId:recipientId},objectKind:'REGISTRY',operations:['READ','CREATE'],
   effectiveFrom:new Date().toISOString(),effectiveUntil:null,reason:'explicit account list test scope'});
  const requestId=randomUUID(),inputAccount={
   operation:'ADD',owner:{kind:'ORGANIZATION',id:recipient},
   applicationRef:{name:'Synthetic accounts',namespaceKey:'synthetic-accounts'},
   accountIdentifier:'Synthetic-ID',sourceLabel:'Synthetic record',reason:'explicit account assignment',
  };
  const propose=(payload:object)=>withTenant(db.runtime,tenant,tx=>tx.query(
   'select factact.business_account_propose_session($1,$2,$3,$4,$5,$6) value',
   [ownerHash,requestId,service,contract,recipientId,payload]));
  const proposed=(await propose(inputAccount)).rows[0].value;
  expect((await propose(inputAccount)).rows).toEqual([{value:proposed}]);
  await expect(propose({...inputAccount,accountIdentifier:'Another-ID'})).rejects.toMatchObject({code:'23505'});
  await expect(withTenant(db.runtime,tenant,tx=>tx.query(
   'select factact.business_account_confirm_session($1,$2,$3)',[ownerHash,proposed,'self review'])))
   .rejects.toMatchObject({code:'42501'});
  expect((await listAccounts(recipient)).rows).toEqual([{value:{items:[],nextCursor:null}}]);
  await expect(listAccounts(provider)).rejects.toMatchObject({code:'42501'});
  await expect(db.runtime.query(bind,[...params.slice(0,-1),'different reason'])).rejects.toMatchObject({code:'23505'});
  await expect(db.runtime.query('select * from factact.contract_service_recipients')).rejects.toMatchObject({code:'42501'});
  const revokeParams=[ownerHash,tenant,service,contract,bindingId,'explicit scope removal'];
  expect((await db.runtime.query(revoke,revokeParams)).rows).toEqual([{value:true}]);
  expect((await db.runtime.query(revoke,revokeParams)).rows).toEqual([{value:true}]);
  expect(await bindings()).toEqual([expect.objectContaining({recipientId,bindingId,status:'REVOKED'})]);
  await expect(listAccounts(recipient)).rejects.toMatchObject({code:'42501'});
  await grants.revoke(ownerHash,accountReadGrant,{requestId:randomUUID(),reason:'end account list test scope'});
  await expect(db.runtime.query(bind,params)).rejects.toMatchObject({code:'23505'});
  expect((await db.admin.query('select event_type from factact.audit_events where aggregate_id=$1 order by sequence',[bindingId])).rows)
   .toEqual([{event_type:'CONTRACT_RECIPIENT_BOUND'},{event_type:'CONTRACT_RECIPIENT_REVOKED'}]);
  await expect(db.runtime.query('select * from factact_private.internal_operator_invitations')).rejects.toMatchObject({code:'42501'});
  await expect(db.runtime.query('select factact_private.setup_staff_claim($1,$2,$3)',[issuer,'staff-test','staff@atlib.jp'])).rejects.toMatchObject({code:'42501'});
  const identity=new PgIdentityStore(db.runtime,db.oidc);
  expect(await identity.claimInternalInvitation({issuer,subject:'staff-test',verifiedInternalEmail:'staff@atlib.jp'})).toBe(false);
  await setup.invite(ownerHash,tenant,{id:op,email:'staff@atlib.jp',name:'Synthetic Staff',reason:'approved staff invitation'});
  expect(await identity.claimInternalInvitation({issuer,subject:'staff-test',verifiedInternalEmail:'wrong@atlib.jp'})).toBe(false);
  expect(await identity.claimInternalInvitation({issuer,subject:'staff-test',verifiedInternalEmail:'staff@atlib.jp'})).toBe(true);
  expect(await identity.claimInternalInvitation({issuer,subject:'different-subject',verifiedInternalEmail:'staff@atlib.jp'})).toBe(false);
  expect(await identity.resolveIdentity({issuer,subject:'staff-test'})).toEqual({tenantId:tenant,operatorId:op});
  await identity.createVerifiedSession(staffHash,{tenantId:tenant,operatorId:op},'staff-csrf',{issuer,subject:'staff-test'});
  expect(await identity.loadActiveOperator({tenantId:tenant,operatorId:op})).toMatchObject({roles:[],readAuthorityMode:'SCOPED'});
  await expect(setup.overview(staffHash,tenant,{serviceId:service,organizationQuery:''})).rejects.toMatchObject({status:403});
  const renewedBinding=randomUUID();
  await setup.bindRecipients(ownerHash,tenant,{serviceId:service,contractId:contract,
   bindings:[{bindingId:renewedBinding,recipientId}],reason:'confirm a new recipient binding'});
  for(const [actorOperatorId,operations] of [[owner,['READ','CREATE','UPDATE']],[op,['READ','REVIEW','APPROVE']]] as const){
   await grants.issue(ownerHash,{requestId:randomUUID(),actorOperatorId,serviceId:service,contractProfileId:contract,
    scope:{kind:'SERVICE_RECIPIENT',serviceRecipientId:recipientId},objectKind:'REGISTRY',operations:[...operations],
    effectiveFrom:new Date().toISOString(),effectiveUntil:null,reason:'synthetic account workflow'});
  }
  const newProposal=async(payload:object)=>(await withTenant(db.runtime,tenant,tx=>tx.query(
   'select factact.business_account_propose_session($1,$2,$3,$4,$5,$6) value',
   [ownerHash,randomUUID(),service,contract,recipientId,payload]))).rows[0].value;
  const confirm=(change:string)=>withTenant(db.runtime,tenant,tx=>tx.query(
   'select factact.business_account_confirm_session($1,$2,$3) value',[staffHash,change,'independent evidence']));
  const committed=await newProposal(inputAccount);
  const queue=(hash:string,mode:string)=>withTenant(db.runtime,tenant,tx=>tx.query(
   'select factact.business_account_queue_session($1,$2,$3,$4,$5,$6,$7,$8,$9) value',
   [hash,service,contract,recipientId,'ORGANIZATION',recipient,mode,25,null]),true);
  expect((await queue(ownerHash,'OWN')).rows[0].value.items).toEqual([expect.objectContaining({changeId:committed,status:'PROPOSED'})]);
  await expect(queue(ownerHash,'REVIEW')).rejects.toMatchObject({code:'42501'});
  expect((await queue(staffHash,'REVIEW')).rows[0].value.items).toEqual([expect.objectContaining({changeId:committed,status:'PROPOSED'})]);
  expect((await confirm(committed)).rows).toEqual([{value:committed}]);
  expect((await confirm(committed)).rows).toEqual([{value:committed}]);
  expect((await queue(staffHash,'REVIEW')).rows[0].value.items).toEqual([]);
  const first=(await listAccounts(recipient)).rows[0].value.items[0];
  expect(first).toMatchObject({accountIdentifier:'Synthetic-ID',status:'ACTIVE'});
  const replaced=await newProposal({...inputAccount,operation:'REPLACE',assignmentId:first.assignmentId,
   applicationRef:{applicationId:first.applicationId},accountIdentifier:'New-ID'});
  await confirm(replaced);
  const afterReplace=(await listAccounts(recipient)).rows[0].value.items;
  const replacement=afterReplace.find((item:{accountIdentifier:string})=>item.accountIdentifier==='New-ID');
  expect(replacement).toMatchObject({status:'ACTIVE'});
  expect(afterReplace).toEqual(expect.arrayContaining([expect.objectContaining({assignmentId:first.assignmentId,status:'ENDED'})]));
  const retired=await newProposal({owner:inputAccount.owner,operation:'RETIRE',assignmentId:replacement.assignmentId,
   sourceLabel:inputAccount.sourceLabel,reason:'explicit retirement'});
  await confirm(retired);
  expect((await listAccounts(recipient)).rows[0].value.items.map((row:{status:string})=>row.status)).toEqual(['ENDED','ENDED']);
  const person=randomUUID(),personRecipient=randomUUID(),personBinding=randomUUID();
  await db.admin.query("insert into factact.people(id,tenant_id,organization_id,display_name,lifecycle_status) values($1,$2,$3,'Synthetic direct person','ACTIVE')",[person,tenant,provider]);
  expect(await setup.personCandidates(ownerHash,tenant,{serviceId:service,query:'direct person'}))
   .toEqual([{id:person,name:'Synthetic direct person'}]);
  await expect(setup.personCandidates(staffHash,tenant,{serviceId:service,query:'direct person'}))
   .rejects.toMatchObject({status:403});
  const attachPerson={serviceId:service,personId:person,recipientId:personRecipient,reason:'confirmed direct service recipient'};
  expect(await setup.attachPerson(ownerHash,tenant,attachPerson)).toEqual({id:personRecipient});
  expect(await setup.attachPerson(ownerHash,tenant,attachPerson)).toEqual({id:personRecipient});
  await setup.bindRecipients(ownerHash,tenant,{serviceId:service,contractId:contract,
   bindings:[{bindingId:personBinding,recipientId:personRecipient}],reason:'confirmed direct service recipient'});
  for(const [actorOperatorId,operations] of [[owner,['READ','CREATE','UPDATE']],[op,['READ','REVIEW','APPROVE']]] as const){
   await grants.issue(ownerHash,{requestId:randomUUID(),actorOperatorId,serviceId:service,contractProfileId:contract,
    scope:{kind:'SERVICE_RECIPIENT',serviceRecipientId:personRecipient},objectKind:'REGISTRY',operations:[...operations],
    effectiveFrom:new Date().toISOString(),effectiveUntil:null,reason:'direct person contact workflow'});
  }
  const peopleReader=new PgScopedAccessReader(db.runtime);
  const personScope=[service,contract,personRecipient,person];
  const submitPerson=(hash:string,id:string,phones:string[])=>peopleReader.businessAccountCommand({tenantId:tenant,sessionHash:hash},
   'personContactPropose',[id,...personScope,phones,'Synthetic phone records','Confirmed test source']);
  const reviewPerson=(hash:string,review:boolean)=>peopleReader.businessAccountCommand({tenantId:tenant,sessionHash:hash},
   'personContacts',[...personScope,review,null,20]);
  const contactRequest=randomUUID(),phones=['03-1234-5611','090-1234-5612'];
  const contactChange=await submitPerson(ownerHash,contactRequest,phones);
  expect(await submitPerson(ownerHash,contactRequest,phones)).toBe(contactChange);
  expect(await reviewPerson(ownerHash,false)).toMatchObject({contacts:[],requests:[{id:contactChange,status:'PROPOSED'}]});
  await expect(peopleReader.contactAddConfirm({tenantId:tenant,sessionHash:ownerHash},String(contactChange),'self review'))
   .rejects.toMatchObject({code:'42501'});
  expect(await reviewPerson(staffHash,true)).toMatchObject({requests:[{id:contactChange,status:'PROPOSED'}]});
  await peopleReader.contactAddConfirm({tenantId:tenant,sessionHash:staffHash},String(contactChange),'independent source review');
  const directContacts=await reviewPerson(ownerHash,false);
  expect(directContacts).toMatchObject({contacts:expect.arrayContaining(phones.map(phone=>expect.objectContaining({phone}))),
   requests:[{id:contactChange,status:'COMMITTED'}]});
  const contacts=(directContacts as {contacts:{id:string;phone:string;usage:string;revision:number}[]}).contacts;
  const original=contacts.find(row=>row.phone===phones[0])!;
  const submitLifecycle=(target:typeof original,operation:string,replacement:string|null)=>
   peopleReader.businessAccountCommand({tenantId:tenant,sessionHash:ownerHash},'personContactLifecycle',
    [randomUUID(),...personScope,target.id,operation,target.revision,null,replacement,'Synthetic evidence','Reviewed contact revision']);
  const correction=await submitLifecycle(original,'REPLACE','03-1234-5679');
  await expect(peopleReader.contactLifecycleConfirm({tenantId:tenant,sessionHash:ownerHash},String(correction),'self review'))
   .rejects.toMatchObject({code:'42501'});
  expect(await reviewPerson(staffHash,true)).toMatchObject({requests:[{id:correction,operation:'REPLACE'}]});
  await peopleReader.contactLifecycleConfirm({tenantId:tenant,sessionHash:staffHash},String(correction),'independent correction review');
  expect(await reviewPerson(ownerHash,false)).toMatchObject({contacts:expect.arrayContaining([
   expect.objectContaining({id:original.id,usage:'RETIRED'}),expect.objectContaining({phone:'03-1234-5679',usage:'ACTIVE'}),
  ])});
  const retirement=await submitLifecycle(contacts.find(row=>row.phone===phones[1])!,'RETIRE',null);
  await peopleReader.contactLifecycleConfirm({tenantId:tenant,sessionHash:staffHash},String(retirement),'independent retirement review');
  expect(await reviewPerson(ownerHash,false)).toMatchObject({contacts:expect.arrayContaining([
   expect.objectContaining({phone:phones[1],usage:'RETIRED'}),
  ])});
  const affiliated=randomUUID(),neighbour=randomUUID();
  await db.admin.query(`insert into factact.people(id,tenant_id,organization_id,display_name,lifecycle_status)
   values($1,$2,$3,'Synthetic affiliated person','ACTIVE'),($4,$2,$5,'Synthetic other affiliation','ACTIVE')`,
   [affiliated,tenant,recipient,neighbour,provider]);
  const accountPrincipal={tenantId:tenant,sessionHash:ownerHash};
  expect(await peopleReader.businessAccountCommand(accountPrincipal,'affiliatedPeople',[service,contract,recipientId,recipient,null,20]))
   .toEqual({items:[{id:affiliated,name:'Synthetic affiliated person'}],nextCursor:null});
  await expect(peopleReader.businessAccountCommand(accountPrincipal,'affiliatedPeople',[service,contract,recipientId,provider,null,20]))
   .rejects.toMatchObject({code:'42501'});
  const personal=(personId:string,identifier:string)=>({...inputAccount,owner:{kind:'PERSON',id:personId},applicationRef:{applicationId:first.applicationId},accountIdentifier:identifier});
  await expect(newProposal(personal(neighbour,'foreign-account'))).rejects.toMatchObject({code:'42501'});
  await confirm(await newProposal({...personal(affiliated,'staff-account-1'),
   applicationRef:{name:'Synthetic personal system',namespaceKey:'synthetic-personal-system'}}));
  const staffFirst=await peopleReader.businessAccountCommand(accountPrincipal,'list',[service,contract,recipientId,'PERSON',affiliated,20,null]) as {items:{applicationId:string}[]};
  await confirm(await newProposal({...personal(affiliated,'staff-account-2'),applicationRef:{applicationId:staffFirst.items[0]!.applicationId}}));
  for(const name of ['company-account-1','company-account-2'])await confirm(await newProposal({...inputAccount,applicationRef:{applicationId:first.applicationId},accountIdentifier:name}));
  const personalRead=await peopleReader.businessAccountCommand(accountPrincipal,'list',[service,contract,recipientId,'PERSON',affiliated,20,null]);
  expect(personalRead).toMatchObject({items:expect.arrayContaining([
   expect.objectContaining({accountIdentifier:'staff-account-1',status:'ACTIVE'}),
   expect.objectContaining({accountIdentifier:'staff-account-2',status:'ACTIVE'}),
  ])});
  expect((await listAccounts(recipient)).rows[0].value.items.filter((row:{status:string})=>row.status==='ACTIVE'))
   .toEqual(expect.arrayContaining([
    expect.objectContaining({accountIdentifier:'company-account-1'}),expect.objectContaining({accountIdentifier:'company-account-2'}),
   ]));
  await db.admin.query('update factact.people set organization_id=$2 where id=$1',[affiliated,provider]);
  await expect(peopleReader.businessAccountCommand(accountPrincipal,'list',[service,contract,recipientId,'PERSON',affiliated,20,null]))
   .rejects.toMatchObject({code:'42501'});
  expect((await db.admin.query('select count(*)::int as n from factact.business_account_assignments where person_id=$1',[affiliated])).rows[0])
   .toEqual({n:2});
  const assigned=randomUUID();
  await grants.issue(ownerHash,{requestId:assigned,actorOperatorId:owner,serviceId:service,contractProfileId:contract,
   scope:{kind:'SERVICE'},objectKind:'SUPPORT',operations:['READ','CREATE','UPDATE'],effectiveFrom:new Date().toISOString(),effectiveUntil:null,reason:'explicit self operating assignment'});
  expect((await setup.overview(ownerHash,tenant,{serviceId:service,organizationQuery:''})).grants.filter(g=>g.status==='ACTIVE'&&g.object==='SUPPORT')).toEqual([expect.objectContaining({actorId:owner,id:assigned,status:'ACTIVE'})]);
  expect((await reader.scopedSupportServiceContexts(tenant,owner,20,null)).items).toEqual([{id:service,name:input.name,canReceive:true}]);
  expect((await reader.scopedSupportServiceContexts(tenant,op,20,null)).items).toEqual([]);
  await setup.provider(ownerHash,tenant,{serviceId:service,contractId:contract,providerId:provider,actorId:owner,enabled:true,create:true,read:true,respond:true,reason:'explicit provider assignment'});
  const channel=await setup.overview(ownerHash,tenant,{serviceId:service,organizationQuery:''});
  expect(channel.channels).toEqual([expect.objectContaining({providerId:provider,partnerId:partner,enabled:true})]);
  expect(channel.participants).toEqual([expect.objectContaining({actorId:owner,role:'PROVIDER',enabled:true})]);
  await grants.revoke(ownerHash,assigned,{requestId:randomUUID(),reason:'explicit revoke'});
  expect((await reader.scopedSupportServiceContexts(tenant,owner,20,null)).items).toEqual([]);
  await expect(setup.stop(ownerHash,tenant,{id:owner,cancelInvite:false,reason:'stop self'})).rejects.toMatchObject({status:403});
  await setup.stop(ownerHash,tenant,{id:op,cancelInvite:false,reason:'staff discontinued'});
  expect(await identity.loadActiveOperator({tenantId:tenant,operatorId:op})).toBeNull();
  expect(await identity.resolveIdentity({issuer,subject:'staff-test'})).toBeNull();
 });
});
