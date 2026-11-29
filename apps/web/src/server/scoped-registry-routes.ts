import type {ContactLifecycleInput,ContactLifecycleQueuePage} from '../../../../packages/application/src/contact-point-lifecycle-contract.js';
import {normalizePhone} from '../../../../packages/domain/src/contact-match.js';
import type {AffiliatedPersonInput,AffiliatedPersonQueuePage} from '../../../../packages/application/src/affiliated-person-contract.js';
import type {ContactAddInput,ContactAddPrincipal,ContactManagementDirectory,ContactAddQueuePage} from '../../../../packages/application/src/contact-point-add-contract.js';
import {planContactPointAddition} from '../../../../packages/application/src/contact-point-add-plan.js';
import {Router} from 'express';
import {z} from 'zod';
import type {Operator} from '../../../../packages/domain/src/operator.js';
import {DomainError,found} from '../../../../packages/domain/src/join.js';
import type {ScopedContactPointPage,ScopedRegistryDeviceCursor,ScopedRegistryDevicePage,ScopedRegistryPeopleCursor,ScopedRegistryPeoplePage} from './persistence/scoped-access-reader.js';
import type {RegistryEditCommands} from '../../../../packages/application/src/registry-edit-commands.js';

export interface ScopedRegistryReader {
 contactLifecycleQueue?(principal:ContactAddPrincipal,serviceId:string,organizationId:string,mode:'OWN'|'REVIEW',limit:number,cursor:string|null):Promise<ContactLifecycleQueuePage>;
 contactLifecyclePropose?(principal:ContactAddPrincipal,input:ContactLifecycleInput):Promise<string>;
 contactLifecycleConfirm?(principal:ContactAddPrincipal,changeId:string,summary:string):Promise<string>;
 affiliatedPersonQueue?(principal:ContactAddPrincipal,serviceId:string,organizationId:string,mode:'OWN'|'REVIEW',limit:number,cursor:string|null):Promise<AffiliatedPersonQueuePage>;
 affiliatedPersonPropose?(principal:ContactAddPrincipal,input:AffiliatedPersonInput):Promise<string>;
 affiliatedPersonConfirm?(principal:ContactAddPrincipal,changeId:string,summary:string):Promise<string>;
 contactAddDirectory?(principal:ContactAddPrincipal,q:string,limit:number,cursor:string|null):Promise<ContactManagementDirectory>;
 contactAddQueue?(principal:ContactAddPrincipal,serviceId:string,organizationId:string,mode:'OWN'|'REVIEW',limit:number,cursor:string|null):Promise<ContactAddQueuePage>;
 contactAddPropose?(principal:ContactAddPrincipal,input:ContactAddInput):Promise<string>;
 contactAddConfirm?(principal:ContactAddPrincipal,changeId:string,summary:string):Promise<string>;
 registryContactPoints?(tenantId:string,actorId:string,serviceId:string,organizationId:string,
  limit:number,cursor:string|null):Promise<ScopedContactPointPage|null>;
 registryPeople(tenantId:string,actorId:string,serviceId:string,organizationId:string,
  limit:number,cursor:ScopedRegistryPeopleCursor|null):Promise<ScopedRegistryPeoplePage|null>;
 registryDevices(tenantId:string,actorId:string,serviceId:string,organizationId:string,
  limit:number,cursor:ScopedRegistryDeviceCursor|null):Promise<ScopedRegistryDevicePage|null>;
}

/** No broad Registry list, contact email, write, inferred Caller access, or
 * tenant-wide fallback. A Service and target Organization are both explicit. */
export function scopedRegistryRoutes(reader:ScopedRegistryReader,commands?:RegistryEditCommands){
 const router=Router();
 if(reader.contactAddDirectory&&reader.contactAddQueue&&reader.contactAddPropose&&reader.contactAddConfirm){
  const principal=(locals:Record<string,unknown>):ContactAddPrincipal=>({
   tenantId:(locals.session as {operator:Operator}).operator.tenantId,sessionHash:locals.sessionTokenHash as string,
  });
  const gate=async<T,>(fn:()=>Promise<T>):Promise<T>=>{
   try{return await fn();}catch(error){
    const code=error&&typeof error==='object'&&'code' in error?error.code:undefined;
    if(code==='42501')throw new DomainError('NOT_FOUND','対象の登録情報を確認できませんでした。',404);
    if(code==='40001'||code==='23505')throw new DomainError('CONTACT_CONFLICT','登録内容が競合しました。最新情報を確認してください。',409);
    if(code==='22023'||code==='22P02')throw new DomainError('INVALID_INPUT','入力内容を確認してください。',400);
    throw error;
   }
  };
  const clean=(s:string)=>!/[\u0000-\u001f\u007f-\u009f]/u.test(s);
  const reason=z.string().trim().min(1).max(1000).refine(clean);
  if(reader.contactLifecycleQueue&&reader.contactLifecyclePropose&&reader.contactLifecycleConfirm){
   router.get('/scoped/registry/contact-management/lifecycle/queue',async(req,res)=>{
    const input=z.strictObject({serviceId:z.uuid(),organizationId:z.uuid(),mode:z.enum(['OWN','REVIEW']),
     limit:z.coerce.number().int().min(1).max(20).default(20),cursor:z.uuid().optional()}).parse(req.query);
    res.json({ok:true,data:await gate(()=>reader.contactLifecycleQueue!(principal(res.locals),input.serviceId,input.organizationId,input.mode,input.limit,input.cursor??null))});
   });
   router.post('/scoped/registry/contact-management/lifecycle/proposals',async(req,res)=>{
    const input=z.strictObject({requestId:z.uuid(),serviceId:z.uuid(),organizationId:z.uuid(),contactId:z.uuid(),
     operation:z.enum(['VERIFY','RETIRE','REINSTATE','REPLACE']),expectedRevision:z.number().int().min(0).max(2147483646),
     evidenceAt:z.iso.datetime({offset:true}).nullable(),replacementPhone:z.string().min(1).max(80).refine(clean).refine(s=>!!normalizePhone(s)).nullable(),
     sourceLabel:z.string().trim().min(1).max(200).refine(clean),reason}).refine(x=>
      (x.operation==='VERIFY')===(x.evidenceAt!==null)&&(x.operation==='REPLACE')===(x.replacementPhone!==null)).parse(req.body);
    const changeId=await gate(()=>reader.contactLifecyclePropose!(principal(res.locals),input));
    res.status(202).json({ok:true,data:{changeId,status:'PROPOSED'}});
   });
   router.post('/scoped/registry/contact-management/lifecycle/changes/:changeId/confirm',async(req,res)=>{
    const changeId=z.uuid().parse(req.params.changeId),input=z.strictObject({attestation:z.literal('REVIEWED_CONTACT_LIFECYCLE_V1'),summary:reason}).parse(req.body);
    const id=await gate(()=>reader.contactLifecycleConfirm!(principal(res.locals),changeId,input.summary));
    res.json({ok:true,data:{changeId:id,status:'COMMITTED'}});
   });
  }
  if(reader.affiliatedPersonQueue&&reader.affiliatedPersonPropose&&reader.affiliatedPersonConfirm){
   router.get('/scoped/registry/contact-management/people/queue',async(req,res)=>{
    const input=z.strictObject({serviceId:z.uuid(),organizationId:z.uuid(),mode:z.enum(['OWN','REVIEW']),
     limit:z.coerce.number().int().min(1).max(20).default(20),cursor:z.uuid().optional()}).parse(req.query);
    res.json({ok:true,data:await gate(()=>reader.affiliatedPersonQueue!(principal(res.locals),input.serviceId,input.organizationId,input.mode,input.limit,input.cursor??null))});
   });
   router.post('/scoped/registry/contact-management/people/proposals',async(req,res)=>{
    const input=z.strictObject({requestId:z.uuid(),serviceId:z.uuid(),organizationId:z.uuid(),
     displayName:z.string().trim().min(1).max(200).refine(clean),email:z.string().trim().max(320).email().refine(clean).nullable(),
     lifecycleStatus:z.enum(['JOINING','ACTIVE']),distinctPersonConfirmed:z.boolean(),
     sourceLabel:z.string().trim().min(1).max(200).refine(clean),reason}).parse(req.body);
    const changeId=await gate(()=>reader.affiliatedPersonPropose!(principal(res.locals),input));
    res.status(202).json({ok:true,data:{changeId,status:'PROPOSED'}});
   });
   router.post('/scoped/registry/contact-management/people/changes/:changeId/confirm',async(req,res)=>{
    const changeId=z.uuid().parse(req.params.changeId),input=z.strictObject({attestation:z.literal('REVIEWED_AFFILIATED_PERSON_SOURCE_V1'),summary:reason}).parse(req.body);
    const id=await gate(()=>reader.affiliatedPersonConfirm!(principal(res.locals),changeId,input.summary));
    res.json({ok:true,data:{changeId:id,status:'COMMITTED'}});
   });
  }
  const owner=z.discriminatedUnion('kind',[
   z.strictObject({kind:z.literal('ORGANIZATION'),organizationId:z.uuid()}),
   z.strictObject({kind:z.literal('PERSON'),organizationId:z.uuid(),personId:z.uuid()}),
  ]);
  router.post('/scoped/registry/contact-management/directory',async(req,res)=>{
   const input=z.strictObject({q:z.string().trim().max(100).refine(clean).default(''),limit:z.number().int().min(1).max(20).default(20),cursor:z.uuid().nullable().default(null)}).parse(req.body);
   res.json({ok:true,data:await gate(()=>reader.contactAddDirectory!(principal(res.locals),input.q,input.limit,input.cursor))});
  });
  router.get('/scoped/registry/contact-management/queue',async(req,res)=>{
   const input=z.strictObject({serviceId:z.uuid(),organizationId:z.uuid(),mode:z.enum(['OWN','REVIEW']),
    limit:z.coerce.number().int().min(1).max(20).default(20),cursor:z.uuid().optional()}).parse(req.query);
   res.json({ok:true,data:await gate(()=>reader.contactAddQueue!(principal(res.locals),input.serviceId,input.organizationId,input.mode,input.limit,input.cursor??null))});
  });
  router.post('/scoped/registry/contact-management/proposals',async(req,res)=>{
   const input=z.strictObject({requestId:z.uuid(),serviceId:z.uuid(),owner,phones:z.array(z.string().min(1).max(80)).min(1).max(10),
    sourceLabel:z.string().trim().min(1).max(200).refine(clean),reason}).parse(req.body);
   const plan=planContactPointAddition(input,[]);
   if(!plan.ok)throw new DomainError('INVALID_INPUT','電話番号・登録先・理由を確認してください。',400);
   const changeId=await gate(()=>reader.contactAddPropose!(principal(res.locals),input));
   res.status(202).json({ok:true,data:{changeId,status:'PROPOSED'}});
  });
  router.post('/scoped/registry/contact-management/changes/:changeId/confirm',async(req,res)=>{
   const changeId=z.uuid().parse(req.params.changeId),input=z.strictObject({attestation:z.literal('REVIEWED_CONTACT_SOURCE_V1'),summary:reason}).parse(req.body);
   const id=await gate(()=>reader.contactAddConfirm!(principal(res.locals),changeId,input.summary));
   res.json({ok:true,data:{changeId:id,status:'COMMITTED'}});
  });
 }
 if(reader.registryContactPoints){
  const query=z.strictObject({serviceId:z.uuid(),limit:z.coerce.number().int().min(1).max(50).default(20),cursor:z.uuid().optional()});
  router.get('/scoped/registry/organizations/:organizationId/contact-points',async(req,res)=>{
   const organizationId=z.uuid().parse(req.params.organizationId),input=query.parse(req.query);
   const actor=(res.locals.session as {operator:Operator}).operator;
   const result=found(await reader.registryContactPoints!(actor.tenantId,actor.id,input.serviceId,organizationId,input.limit,input.cursor??null));
   res.json({ok:true,data:result});
  });
 }
 const queryInput=z.strictObject({serviceId:z.uuid(),limit:z.coerce.number().int().min(1).max(50).default(20),
  cursor:z.string().max(500).optional()});
 const cursorInput=z.strictObject({displayName:z.string().min(1).max(200),personId:z.uuid()});
 router.get('/scoped/registry/organizations/:organizationId/people',async(req,res)=>{
  const organizationId=z.uuid().parse(req.params.organizationId);
  const query=queryInput.parse(req.query);
  let cursor:ScopedRegistryPeopleCursor|null=null;
  if(query.cursor){
   try{
    const candidate=JSON.parse(Buffer.from(query.cursor,'base64url').toString('utf8')) as unknown;
    const parsed=cursorInput.safeParse(candidate);
    if(!parsed.success)throw Error('Bad cursor');
    cursor=parsed.data;
   }catch{throw new DomainError('INVALID_INPUT','ページ指定が正しくありません。',400);}
  }
  const actor=(res.locals.session as {operator:Operator}).operator;
  const result=found(await reader.registryPeople(actor.tenantId,actor.id,query.serviceId,organizationId,query.limit,cursor));
  res.json({ok:true,data:result});
 });
 const deviceCursorInput=z.strictObject({assetTag:z.string().min(1).max(200),deviceId:z.uuid()});
 router.get('/scoped/registry/organizations/:organizationId/devices',async(req,res)=>{
  const organizationId=z.uuid().parse(req.params.organizationId);
  const query=queryInput.parse(req.query);
  let cursor:ScopedRegistryDeviceCursor|null=null;
  if(query.cursor){
   try{
    const candidate=JSON.parse(Buffer.from(query.cursor,'base64url').toString('utf8')) as unknown;
    const parsed=deviceCursorInput.safeParse(candidate);
    if(!parsed.success)throw Error('Bad cursor');
    cursor=parsed.data;
   }catch{throw new DomainError('INVALID_INPUT','ページ指定が正しくありません。',400);}
  }
  // Tenant and Actor are bound to the verified session; neither is accepted
  // from params, query or body.
  const actor=(res.locals.session as {operator:Operator}).operator;
  const result=found(await reader.registryDevices(actor.tenantId,actor.id,query.serviceId,
   organizationId,query.limit,cursor));
  res.json({ok:true,data:result});
 });
 if(commands){
  const proposalInput=z.strictObject({serviceId:z.uuid(),requestId:z.uuid(),requestKey:z.uuid(),
   proposedDisplayName:z.string().trim().min(1).max(200),
   reason:z.string().trim().min(1).max(1000),
   expectedRegistryRevision:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)});
  router.post('/scoped/registry/people/:personId/display-name-proposals',async(req,res)=>{
   const personId=z.uuid().parse(req.params.personId);
   const input=proposalInput.parse(req.body);
   // Actor and Tenant are NEVER accepted from request body or URL.
   const actor=(res.locals.session as {operator:Operator}).operator;
   try{
    const result=await commands.proposeDisplayName({tenantId:actor.tenantId,
     actorOperatorId:actor.id},{...input,personId});
    res.status(202).json({ok:true,data:{...result,status:'PENDING_REVIEW'}});
   }catch(error){
    const code=error&&typeof error==='object'&&'code' in error?error.code:undefined;
    if(code==='42501')throw new DomainError('NOT_FOUND','対象の登録情報を確認できませんでした。',404);
    if(code==='40001'||code==='23505')throw new DomainError('REGISTRY_CONFLICT',
     '登録情報が更新された可能性があります。最新情報を確認してください。',409);
    throw error;
   }
  });
 }
 return router;
}
