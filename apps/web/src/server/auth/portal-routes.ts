import {setTimeout as delay} from 'node:timers/promises';
import {createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {Router,type Request,type Response,type CookieOptions} from 'express';
import {z} from 'zod';
import {createPortalOtpChallenge,deliverPortalEmailOtp,PortalEmailOtpCrypto} from './portal-email-otp.js';
import {PORTAL_SESSION_COOKIE} from './command-boundary.js';
import {tokenHash} from './pkce.js';
import type {PgPortalIdentityStore} from '../persistence/portal-identity-store.js';
import {portalEmail} from './portal-mailer.js';
const challengeCookie='__Host-factact_portal_challenge';
const deviceCookie='__Host-factact_portal_device';
const cookie:CookieOptions={httpOnly:true,secure:true,sameSite:'strict',path:'/'};
const sessionLife=8*60*60*1000;
const token=()=>randomBytes(32).toString('hex');
function hashCookie(req:Request,name:string):string|null{
 const raw:unknown=req.cookies?.[name];
 return typeof raw==='string'&&/^[a-f0-9]{64}$/.test(raw)?tokenHash(raw):null;
}
const deny=(res:Response)=>res.status(401).json({ok:false,error:{code:'UNAUTHENTICATED',message:'認証を確認できません。もう一度ログインしてください。'}});
function same(a:unknown,b:string){
 if(typeof a!=='string')return false;
 const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);
}
export function portalAuthRoutes(origin:string,store:PgPortalIdentityStore,pepper:string,send:(to:string,code:string)=>Promise<void>,report:()=>void=()=>{}){
 const router=Router();const otpCrypto=new PortalEmailOtpCrypto(pepper);
 const setSession=(res:Response,session:string,remember:string,until:Date)=>{
  const left=until.getTime()-Date.now();
  if(!Number.isFinite(left)||left<=0)throw Error('PORTAL_SESSION_EXPIRED');
  res.cookie(PORTAL_SESSION_COOKIE,session,{...cookie,maxAge:Math.min(sessionLife,left)});
  res.cookie(deviceCookie,remember,{...cookie,maxAge:left});
  res.clearCookie(challengeCookie,cookie);
 };
 router.use('/auth/portal', (req,res,next)=>{
  res.set('Cache-Control','no-store');
  if(req.method!=='POST'||req.get('origin')!==origin){res.sendStatus(403);return;}
  next();
 });
 router.post('/auth/portal/start',async(req,res)=>{
  const started=Date.now();
  const {email}=z.strictObject({email:portalEmail}).parse(req.body);
  const challenge=createPortalOtpChallenge();
  const rate=createHmac('sha256',Buffer.from(pepper,'base64')).update('portal-rate|'+email).digest('hex');
  // All valid starts issue the same cookie shape, including unknown addresses.
  const accepted=await store.begin(email,rate,challenge.tokenHash);
  res.cookie(challengeCookie,challenge.token,{...cookie,maxAge:10*60*1000});
  if(accepted&&await deliverPortalEmailOtp(store,otpCrypto,challenge.tokenHash,send)==='unconfirmed')report();
  // Equal minimum response time, including unknown addresses. The public edge
  // rate and timing acceptance is still mandatory before Hosted enablement.
  await delay(Math.max(0,1500-(Date.now()-started)));
  res.status(202).json({ok:true,data:{}});
 });
 router.post('/auth/portal/resend',async(req,res)=>{
  const started=Date.now();
  z.strictObject({}).parse(req.body);
  const hash=hashCookie(req,challengeCookie);
  if(hash&&await deliverPortalEmailOtp(store,otpCrypto,hash,send)==='unconfirmed')report();
  await delay(Math.max(0,1500-(Date.now()-started)));
  res.status(202).json({ok:true,data:{}});
 });
 router.post('/auth/portal/verify',async(req,res)=>{
  const {code}=z.strictObject({code:z.string().regex(/^[0-9]{6}$/)}).parse(req.body);
  const hash=hashCookie(req,challengeCookie);
  const subject=hash?await store.challengeSubject(hash):null;
  if(!hash||!subject){deny(res);return;}
  const session=token(),remember=token();
  const until=await store.consume(hash,otpCrypto.emailOtpHmac(subject,hash,code),randomUUID(),tokenHash(remember),tokenHash(session),token());
  if(!until){deny(res);return;}
  // Never retain a prior device from a different login in this browser.
  await store.logout(hashCookie(req,PORTAL_SESSION_COOKIE),hashCookie(req,deviceCookie));
  setSession(res,session,remember,until);
  res.json({ok:true,data:{}});
 });
 router.post('/auth/portal/resume',async(req,res)=>{
  z.strictObject({}).parse(req.body);
  const live=hashCookie(req,PORTAL_SESSION_COOKIE);
  if(live&&await store.readSession(live)){res.json({ok:true,data:{}});return;}
  const old=hashCookie(req,deviceCookie);
  if(!old){deny(res);return;}
  const session=token(),remember=token();
  const until=await store.resume(old,tokenHash(remember),tokenHash(session),token());
  // An overlapping tab may already have rotated the cookie: don't clear the
  // new cookie from a losing response. Browser serializes resume where supported.
  if(!until){deny(res);return;}
  setSession(res,session,remember,until);
  res.json({ok:true,data:{}});
 });
 router.post('/auth/logout',async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(req.get('origin')!==origin){res.sendStatus(403);return;}
  const hash=hashCookie(req,PORTAL_SESSION_COOKIE);
  const live=hash?await store.readSession(hash):null;
  if(live&&!same(req.get('x-csrf-token'),live.csrfToken)){res.sendStatus(403);return;}
  await store.logout(hash,hashCookie(req,deviceCookie));
  for(const name of [PORTAL_SESSION_COOKIE,deviceCookie,challengeCookie])res.clearCookie(name,cookie);
  res.json({ok:true,data:{}});
 });
 return router;
}
