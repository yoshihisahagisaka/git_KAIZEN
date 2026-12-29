import express,{type ErrorRequestHandler} from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import type {Logger} from 'pino';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {z,ZodError} from 'zod';
import {DomainError} from '../../../../packages/domain/src/join.js';
import {createPool} from './persistence/database.js';
import {PgPortalIdentityStore} from './persistence/portal-identity-store.js';
import {PgServiceRequestStore} from './persistence/service-request-store.js';
import {PgRequestPushStore} from './persistence/request-push-store.js';
import {commandBoundary} from './auth/command-boundary.js';
import {createPortalMailer} from './auth/portal-mailer.js';
import {portalAuthRoutes} from './auth/portal-routes.js';
import {requestBrand,requestPwaRoutes} from './request-pwa.js';
import {serviceRequestRoutes} from './service-request-routes.js';
import {requestPushRoutes} from './request-push-routes.js';

export function loadPortalConfig(env:NodeJS.ProcessEnv){
 const parsed=z.object({NODE_ENV:z.literal('production'),PORT:z.coerce.number().int().min(1).max(65535).default(8080),
  APP_ORIGIN:z.url(),DATABASE_URL:z.url(),DATABASE_SSL:z.enum(['true','false']).default('true'),
  DATABASE_CONNECTION_MODE:z.enum(['direct','local-proxy']).default('direct'),
  FACTACT_PORTAL_OTP_PEPPER:z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
 }).safeParse(env);
 if(!parsed.success)throw Error('PORTAL_CONFIG_INVALID');
 const c=parsed.data,origin=new URL(c.APP_ORIGIN),db=new URL(c.DATABASE_URL);
 const local=c.DATABASE_CONNECTION_MODE==='local-proxy';
 if(origin.protocol!=='https:'||origin.origin!==c.APP_ORIGIN||
  !['postgres:','postgresql:'].includes(db.protocol)||db.username!=='factact_portal_runtime'||!db.password||
  db.search||db.hash||(local?(c.DATABASE_SSL!=='false'||db.hostname!=='127.0.0.1'||!db.port):c.DATABASE_SSL!=='true')||
  env.OIDC_SESSION_DATABASE_URL||env.OIDC_CLIENT_SECRET||env.FACTACT_PORTAL_ADMIN_ENABLED==='true')
  throw Error('PORTAL_CONFIG_BOUNDARY_INVALID');
 return {nodeEnv:'production' as const,port:c.PORT,origin:c.APP_ORIGIN,databaseUrl:c.DATABASE_URL,
  databaseSsl:c.DATABASE_SSL==='true',...(local?{databaseLocalProxy:true as const}:{}),pepper:c.FACTACT_PORTAL_OTP_PEPPER};
}
export async function startPortal(env:NodeJS.ProcessEnv,logger:Logger){
 const config=loadPortalConfig(env),pool=createPool(config);
 try{
  const {rows}=await pool.query<{safe:boolean}>(`select current_user='factact_portal_runtime'
   and r.rolcanlogin and not r.rolsuper and not r.rolbypassrls and not r.rolcreaterole and not r.rolcreatedb
   and not exists(select 1 from pg_auth_members where member=r.oid)
   and not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('factact','factact_private') and c.relowner=r.oid)
   and to_regprocedure('factact_private.read_portal_session(text)') is not null
   and coalesce(has_function_privilege(current_user,
    to_regprocedure('factact_private.portal_recipient_qualification_effective(uuid,uuid,uuid,uuid,uuid)'), 'EXECUTE'),false)
   and not has_function_privilege(current_user,'factact_private.portal_admin_list(text,uuid)','EXECUTE')
   and not has_table_privilege(current_user,'factact.work','SELECT')
   and not has_table_privilege(current_user,'factact_private.portal_devices','SELECT') safe
   from pg_roles r where r.rolname=current_user`);
  if(rows[0]?.safe!==true)throw Error('PORTAL_DATABASE_BOUNDARY_INVALID');
  const mail=createPortalMailer(env),identity=new PgPortalIdentityStore(pool);
  const requests=new PgServiceRequestStore(pool,true),push=new PgRequestPushStore(pool,identity,requests,true);
  const app=createPortalApp(config,identity,requests,push,mail.otp,logger,env);
  const server=app.listen(config.port,()=>logger.info({port:config.port},'FACTACT portal listening'));
  const close=()=>{server.close(()=>{void pool.end();});setTimeout(()=>process.exit(1),10000).unref();};
  process.once('SIGTERM',close);process.once('SIGINT',close);
 }catch(error){await pool.end();throw error;}
}

export function createPortalApp(config:Pick<ReturnType<typeof loadPortalConfig>,'origin'|'nodeEnv'|'pepper'>,identity:PgPortalIdentityStore,requests:PgServiceRequestStore,push:PgRequestPushStore,send:(to:string,code:string)=>Promise<void>,logger:Logger,env:NodeJS.ProcessEnv){
  const app=express(),brand=requestBrand(env);
  app.disable('x-powered-by');app.set('case sensitive routing',true);app.set('strict routing',true);
  app.use(helmet());
  app.use(pinoHttp({logger,genReqId:()=>randomUUID(),serializers:{req:req=>({id:req.id,method:req.method}),res:res=>({statusCode:res.statusCode})}}));
  app.use((_req,res,next)=>{res.set({'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'});next();});
  app.use(cookieParser());app.use(express.json({limit:'16kb'}));
  app.get('/healthz',(_req,res)=>res.json({ok:true}));
  app.get('/portal-mode',(_req,res)=>res.json({external:true,admin:false}));
  app.use(requestPwaRoutes(brand));
  app.use(portalAuthRoutes(config.origin,identity,config.pepper,send,()=>logger.warn({marker:'PORTAL_OTP_SMTP_UNCONFIRMED'},'Portal delivery uncertain')));
  app.use(commandBoundary(config,identity,true));
  app.get('/api/session',(_req,res)=>res.json({ok:true,data:res.locals.session}));
  app.use('/api',serviceRequestRoutes(requests));
  app.use('/api',requestPushRoutes(push));
  app.use('/api',(_req,res)=>res.status(404).json({ok:false,error:{code:'NOT_FOUND'}}));
  app.use('/auth',(_req,res)=>res.sendStatus(404));
  // Reuse bundled client. No internal SPA entry routes (including CTI).
  app.use('/assets',express.static(resolve('dist/client/assets'),{index:false,fallthrough:false}));
  for(const name of ['request-sw.js','request-icon.svg'])app.get('/'+name,(_req,res)=>res.sendFile(resolve('dist/client',name)));
  app.get('/',(_req,res)=>res.redirect('/portal/'+brand.slug));
  app.get('/portal/:slug',(req,res)=>{if(req.params.slug!==brand.slug){res.sendStatus(404);return;}res.sendFile(resolve('dist/client/index.html'));});
  app.get('/requests/:id',(req,res)=>{if(!z.uuid().safeParse(req.params.id).success){res.sendStatus(404);return;}res.sendFile(resolve('dist/client/index.html'));});
  const errors:ErrorRequestHandler=(error:unknown,req,res,_next)=>{
   if(error instanceof DomainError){res.status(error.status).json({ok:false,error:{code:error.code,message:error.message}});return;}
   if(error instanceof ZodError||(error instanceof SyntaxError&&'body' in error)){res.status(400).json({ok:false,error:{code:'INVALID_INPUT'}});return;}
   req.log.error({correlationId:req.id},'Portal request failed');
   res.status(500).json({ok:false,error:{code:'INTERNAL_ERROR'}});
  };
  app.use(errors);
  return app;
}
