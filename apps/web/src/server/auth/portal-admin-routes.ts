import {Router} from 'express';
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {z} from 'zod';
import {createPortalMailer,portalEmail} from './portal-mailer.js';
import type {Operator} from '../../../../../packages/domain/src/operator.js';
const invite=z.strictObject({operatorId:z.uuid().optional(),replaceIdentityId:z.uuid().optional(),
 email:portalEmail,name:z.string().trim().min(1).max(500),serviceId:z.uuid().optional(),contractProfileId:z.uuid().optional()});
export function createPortalAdminRouter(pool:Pool,env:NodeJS.ProcessEnv,internalOrigin:string):Router|undefined{
 if(env.FACTACT_PORTAL_ADMIN_ENABLED!=='true')return undefined;
 const raw=env.FACTACT_PORTAL_PUBLIC_ORIGIN;
 if(!raw)throw Error('PORTAL_PUBLIC_ORIGIN_MISSING');
 const url=new URL(raw);
 if(url.origin!==raw||url.protocol!=='https:'||url.origin===internalOrigin)throw Error('PORTAL_PUBLIC_ORIGIN_INVALID');
 const mail=createPortalMailer(env),router=Router();
 const actor=(res:import('express').Response)=>(res.locals.session as {operator:Operator}).operator;
 const deny=(e:unknown)=>e&&typeof e==='object'&&'code' in e&&e.code==='42501';
 router.get('/admin/portal-identities',async(_req,res)=>{
  try{
   const {rows}=await pool.query('select * from factact_private.portal_admin_list($1,$2)',[res.locals.sessionTokenHash,actor(res).tenantId]);
   const contexts=(await pool.query('select * from factact_private.portal_admin_contexts($1,$2)',[res.locals.sessionTokenHash,actor(res).tenantId])).rows;
   res.json({ok:true,data:{items:rows,contexts}});
  }catch(e){if(deny(e)){res.sendStatus(403);return;}throw e;}
 });
 router.post('/admin/portal-identities/invite',async(req,res)=>{
  const input=invite.parse(req.body);
  if(input.replaceIdentityId&&!input.operatorId){res.sendStatus(400);return;}
  const operatorId=input.operatorId??randomUUID(),subject=randomUUID();
  try{
   await pool.query('select factact_private.portal_admin_invite($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [res.locals.sessionTokenHash,actor(res).tenantId,operatorId,subject,input.email,input.name,input.replaceIdentityId??null,input.serviceId??null,input.contractProfileId??null]);
  }catch(e){if(deny(e)){res.sendStatus(403);return;}throw e;}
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
 return router;
}
