import {Router} from 'express';
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {z} from 'zod';
import {createPortalMailer,portalEmail} from './portal-mailer.js';
import type {Operator} from '../../../../../packages/domain/src/operator.js';
const recipientPermissions=z.strictObject({recipientId:z.uuid(),bindingId:z.uuid(),canCreate:z.boolean(),
 canRead:z.boolean(),canRespond:z.boolean(),effectiveUntil:z.iso.datetime().nullable()});
const invite=z.strictObject({operatorId:z.uuid().optional(),replaceIdentityId:z.uuid().optional(),
 email:portalEmail,name:z.string().trim().min(1).max(500),serviceId:z.uuid().optional(),contractProfileId:z.uuid().optional(),
 recipient:recipientPermissions.optional(),
}).refine(x=>!x.recipient||Boolean(x.serviceId&&x.contractProfileId&&!x.operatorId&&!x.replaceIdentityId
 &&(x.recipient.canRead||x.recipient.canCreate)&&(!x.recipient.canRespond||x.recipient.canRead)));
const listQuery=z.strictObject({serviceId:z.uuid().optional(),contractProfileId:z.uuid().optional(),
 status:z.enum(['CURRENT','ACTIVE','INVITED','REVOKED','ALL']).default('CURRENT'),
 role:z.enum(['ALL','CONTRACT_PARTNER','RECIPIENT']).default('ALL'),
 query:z.string().trim().max(200).default(''),cursor:z.uuid().optional(),
 limit:z.coerce.number().int().min(1).max(50).default(25),
}).refine(x=>Boolean(x.serviceId)===Boolean(x.contractProfileId))
 .refine(x=>!x.cursor||Boolean(x.serviceId));
export function createPortalAdminRouter(pool:Pool,env:NodeJS.ProcessEnv,internalOrigin:string):Router|undefined{
 if(env.FACTACT_PORTAL_ADMIN_ENABLED!=='true')return undefined;
 const raw=env.FACTACT_PORTAL_PUBLIC_ORIGIN;
 if(!raw)throw Error('PORTAL_PUBLIC_ORIGIN_MISSING');
 const url=new URL(raw);
 if(url.origin!==raw||url.protocol!=='https:'||url.origin===internalOrigin)throw Error('PORTAL_PUBLIC_ORIGIN_INVALID');
 const mail=createPortalMailer(env),router=Router();
 const actor=(res:import('express').Response)=>(res.locals.session as {operator:Operator}).operator;
 const deny=(e:unknown)=>e&&typeof e==='object'&&'code' in e&&e.code==='42501';
 router.get('/admin/portal-identities',async(req,res)=>{
  const x=listQuery.parse(req.query);
  try{
   const params=[res.locals.sessionTokenHash,actor(res).tenantId];
   const contexts=(await pool.query('select * from factact_private.portal_admin_contexts($1,$2)',params)).rows;
   const {rows}=x.serviceId&&x.contractProfileId?
    await pool.query<{identity_id:string}>('select * from factact_private.portal_admin_list_scoped($1,$2,$3,$4,$5,$6,$7,$8,$9)',
     [...params,x.serviceId,x.contractProfileId,x.status,x.role,x.query,x.cursor??null,x.limit+1]):
    {rows:[]};
   const items=rows.slice(0,x.limit);
   res.json({ok:true,data:{items,contexts,nextCursor:rows.length>x.limit?items.at(-1)?.identity_id??null:null}});
  }catch(e){if(deny(e)){res.sendStatus(403);return;}throw e;}
 });
 router.post('/admin/portal-identities/invite',async(req,res)=>{
  const input=invite.parse(req.body);
  if(input.replaceIdentityId&&!input.operatorId){res.sendStatus(400);return;}
  const operatorId=input.operatorId??randomUUID(),subject=randomUUID();
  try{
   const identity=[res.locals.sessionTokenHash,actor(res).tenantId,operatorId,subject,input.email,input.name];
   if(input.recipient){
    const x=input.recipient;
    await pool.query('select factact_private.portal_admin_invite_recipient($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',
     [...identity,randomUUID(),input.serviceId,input.contractProfileId,x.recipientId,x.bindingId,x.canCreate,x.canRead,x.canRespond,x.effectiveUntil]);
   }else{
    await pool.query('select factact_private.portal_admin_invite($1,$2,$3,$4,$5,$6,$7,$8,$9)',
     [...identity,input.replaceIdentityId??null,input.serviceId??null,input.contractProfileId??null]);
   }
  }catch(error){qualificationError(error,res);return;}
  let notice:'SENT'|'UNCONFIRMED'='UNCONFIRMED';
  try{await mail.invite(input.email,url.origin+'/');notice='SENT';}catch{req.log.warn({marker:'PORTAL_INVITE_SMTP_UNCONFIRMED'},'Portal delivery uncertain');}
  res.status(201).json({ok:true,data:{identityId:subject,operatorId,notice}});
 });
 router.post('/admin/portal-identities/revoke',async(req,res)=>{
  const {identityId}=z.strictObject({identityId:z.uuid()}).parse(req.body);
  try{
   const row=(await pool.query<{value:boolean}>('select factact_private.portal_admin_revoke($1,$2,$3) value',
    [res.locals.sessionTokenHash,actor(res).tenantId,identityId])).rows[0];
   if(row?.value!==true){res.sendStatus(404);return;}
   res.json({ok:true,data:{}});
  }catch(e){if(deny(e)){res.sendStatus(403);return;}throw e;}
 });
 const context=z.strictObject({serviceId:z.uuid(),contractProfileId:z.uuid()});
 const qualification=context.extend({
  id:z.uuid(),identityId:z.uuid(),recipientId:z.uuid(),bindingId:z.uuid(),
  canCreate:z.boolean(),canRead:z.boolean(),canRespond:z.boolean(),effectiveUntil:z.iso.datetime().nullable(),
 }).refine(value=>(value.canCreate||value.canRead)&&(!value.canRespond||value.canRead));
 const qualificationError=(error:unknown,res:import('express').Response)=>{
  if(deny(error)){res.sendStatus(403);return;}
  const code=error&&typeof error==='object'&&'code' in error?error.code:undefined;
  if(code==='23505'){res.sendStatus(409);return;}
  if(code==='22023'){res.sendStatus(400);return;}
  throw error;
 };
 router.post('/admin/portal-identities/lookup',async(req,res)=>{
  const x=context.extend({email:portalEmail}).parse(req.body);
  try{
   const {rows}=await pool.query<{identity_id:string;display_name:string}>(
    'select * from factact_private.portal_admin_existing_identity($1,$2,$3,$4,$5)',
    [res.locals.sessionTokenHash,actor(res).tenantId,x.serviceId,x.contractProfileId,x.email]);
   res.json({ok:true,data:rows[0]??null});
  }catch(error){qualificationError(error,res);}
 });
 router.get('/admin/portal-identities/:identityId/impact',async(req,res)=>{
  const id=z.uuid().parse(req.params.identityId);
  try{
   const {rows}=await pool.query('select * from factact_private.portal_admin_identity_impact($1,$2,$3)',
    [res.locals.sessionTokenHash,actor(res).tenantId,id]);
   res.json({ok:true,data:rows});
  }catch(error){qualificationError(error,res);}
 });
 router.get('/admin/portal-recipient-qualifications',async(req,res)=>{
  const x=context.extend({identityId:z.uuid(),cursor:z.uuid().optional()}).parse(req.query);
  try{
   const {rows}=await pool.query<{id:string}>(
    'select * from factact_private.portal_admin_recipient_qualifications($1,$2,$3,$4,$5,$6,$7)',
    [res.locals.sessionTokenHash,actor(res).tenantId,x.serviceId,x.contractProfileId,x.identityId,x.cursor??null,26]);
   const items=rows.slice(0,25);
   res.json({ok:true,data:{items,nextCursor:rows.length>25?items.at(-1)?.id??null:null}});
  }catch(error){qualificationError(error,res);}
 });
 router.post('/admin/portal-recipient-qualifications/issue',async(req,res)=>{
  const x=qualification.parse(req.body);
  try{
   const {rows}=await pool.query<{id:string}>(
    'select factact_private.portal_admin_issue_recipient_qualification($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) id',
    [res.locals.sessionTokenHash,actor(res).tenantId,x.id,x.identityId,x.serviceId,x.contractProfileId,
     x.recipientId,x.bindingId,x.canCreate,x.canRead,x.canRespond,x.effectiveUntil]);
   res.status(201).json({ok:true,data:{id:rows[0]!.id}});
  }catch(error){qualificationError(error,res);}
 });
 router.post('/admin/portal-recipient-qualifications/revoke',async(req,res)=>{
  const x=context.extend({id:z.uuid()}).parse(req.body);
  try{
   const {rows}=await pool.query<{revoked:boolean}>(
    'select factact_private.portal_admin_revoke_recipient_qualification($1,$2,$3,$4,$5) revoked',
    [res.locals.sessionTokenHash,actor(res).tenantId,x.id,x.serviceId,x.contractProfileId]);
   if(!rows[0]?.revoked){res.sendStatus(404);return;}
   res.json({ok:true,data:{}});
  }catch(error){qualificationError(error,res);}
 });
  return router;
}
