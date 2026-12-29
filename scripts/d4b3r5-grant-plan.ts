/** New acceptance attempt; preserve R4 history and request IDs. */
import {constants,createPublicKey,publicEncrypt,privateDecrypt} from 'node:crypto';
import {buildD4B3GrantPlan,d4b3RequestIds,type D4B3GrantPlan} from './d4b3-grant-plan.js';
import {grantIssueInput,grantRevokeInput} from '../apps/web/src/server/persistence/scoped-grant-manager.js';
import {newContract} from './d4b3r5-contract-config.js';
const id=(suffix:string)=>`d4b00000-0000-4000-8000-00000000${suffix}`;
export const r5RequestIds={T01:{issue:id('0811'),revoke:id('0821')},T02:{issue:id('0812'),revoke:id('0822')},T03:{issue:id('0813'),revoke:id('0823')},R01:{issue:id('0801'),revoke:id('0802')}} as const;
export function buildD4B3R5GrantPlan(from:string,until:string):D4B3GrantPlan{
 const old=buildD4B3GrantPlan(from,until);
 const issue=(key:keyof typeof r5RequestIds,g:D4B3GrantPlan['isolation'])=>{
  if(g.requestId!==d4b3RequestIds[key].issue)throw Error('STOP: OLD_PLAN_MISMATCH');
  return grantIssueInput.parse({...g,contractProfileId:newContract,requestId:r5RequestIds[key].issue});
 };
 const revoke=(key:keyof typeof r5RequestIds,r:D4B3GrantPlan['revocations']['isolation'])=>{
  if(r.grantId!==d4b3RequestIds[key].issue||r.payload.requestId!==d4b3RequestIds[key].revoke)throw Error('STOP: OLD_PLAN_MISMATCH');
  return {grantId:r5RequestIds[key].issue,payload:grantRevokeInput.parse({...r.payload,requestId:r5RequestIds[key].revoke})};
 };
 return {preparation:[issue('T01',old.preparation[0]),issue('T02',old.preparation[1]),issue('T03',old.preparation[2])],isolation:issue('R01',old.isolation),revocations:{preparation:[revoke('T01',old.revocations.preparation[0]),revoke('T02',old.revocations.preparation[1]),revoke('T03',old.revocations.preparation[2])],isolation:revoke('R01',old.revocations.isolation)}};
}

/** One new, separately approved Grant; no replay of R01 or the intake Plan. */
export const r5IsolationResumeApproval='PO-D4B3-R5-ISOLATION-RESUME-20261218';
export const r02RequestIds={issue:id('0851'),revoke:id('0852')} as const;
export function validateR02Window(from:string,until:string){
 const f=Date.parse(from),u=Date.parse(until);
 if(!Number.isFinite(f)||!Number.isFinite(u)||new Date(f).toISOString()!==from||new Date(u).toISOString()!==until||u<=f||u-f>7200000)throw Error('R02_INVALID_WINDOW');
}
export function buildD4B3R5IsolationResumePlan(from:string,until:string){
 validateR02Window(from,until);
 const prior=buildD4B3R5GrantPlan(from,until);
 return {
  resume:true as const,preparation:[],
  isolation:grantIssueInput.parse({...prior.isolation,requestId:r02RequestIds.issue,reason:'D4-B3 Customer A isolation remaining browser acceptance'}),
  revocations:{preparation:[],isolation:{grantId:r02RequestIds.issue,payload:grantRevokeInput.parse({...prior.revocations.isolation.payload,requestId:r02RequestIds.revoke,reason:'D4-B3 Customer A isolation remaining browser acceptance ended'})}}
 };
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type R02Handoff={tenantId:string;ownerId:string;workA:string;workB:string;from:string;until:string};
function validateHandoff(h:R02Handoff){
 validateR02Window(h.from,h.until);
 if(![h.tenantId,h.ownerId,h.workA,h.workB].every(v=>typeof v==='string'&&uuid.test(v))||
    new Set([h.tenantId,h.ownerId,h.workA,h.workB]).size!==4||
    h.ownerId===id('0401')||[h.workA,h.workB].includes(id('0899')))throw Error('R02_HANDOFF_MISMATCH');
}
function strictB64(value:string,bytes?:number){
 if(!value||value.length>4096)throw Error('R02_ENVELOPE_INVALID');
 const b=Buffer.from(value,'base64');
 if(b.toString('base64')!==value||(bytes!==undefined&&b.length!==bytes))throw Error('R02_ENVELOPE_INVALID');
 return b;
}
export function validateR02PublicKey(publicKeyB64:string){
 const key=createPublicKey({key:strictB64(publicKeyB64),format:'der',type:'spki'});
 if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails?.modulusLength!==4096)throw Error('R02_PUBLIC_KEY_INVALID');
 return key;
}
export function sealR02Handoff(h:R02Handoff,publicKeyB64:string){
 validateHandoff(h);
 const key=validateR02PublicKey(publicKeyB64);
 const plaintext=Buffer.from(JSON.stringify(['D4B3-R02',h.tenantId,h.ownerId,h.workA,h.workB,h.from,h.until]),'utf8');
 return publicEncrypt({key,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},plaintext).toString('base64');
}
export function openR02Handoff(ciphertext:string,privateKey:string,from:string,until:string):R02Handoff{
 const data:unknown=JSON.parse(privateDecrypt({key:privateKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},strictB64(ciphertext,512)).toString('utf8'));
 if(!Array.isArray(data)||data.length!==7||data[0]!=='D4B3-R02'||data[5]!==from||data[6]!==until)throw Error('R02_ENVELOPE_MISMATCH');
 const h={tenantId:data[1],ownerId:data[2],workA:data[3],workB:data[4],from,until};
 validateHandoff(h);
 return h;
}
