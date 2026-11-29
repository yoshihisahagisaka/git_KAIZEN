import {normalizePhone} from '../../domain/src/contact-match.js';

export type ContactOwner=
 | {kind:'ORGANIZATION';organizationId:string}
 | {kind:'PERSON';organizationId:string;personId:string};
export interface ContactPointAddDraft {
 requestId:string; serviceId:string; owner:ContactOwner;
 phones:readonly string[]; sourceLabel:string; reason:string;
}
export interface KnownContactPoint {
 owner:ContactOwner; normalizedPhone:string;
}
export interface PlannedContactNumber {displayPhone:string;normalizedPhone:string;verificationState:'UNVERIFIED'}
export type ContactPointAddPlan=
 | {ok:false;issue:'INVALID_TARGET'|'INVALID_REQUEST'|'INVALID_SOURCE'|'INVALID_REASON'|'NUMBER_LIMIT'|'INVALID_PHONE'|'DUPLICATE_INPUT'|'ALREADY_REGISTERED';row?:number}
 | {ok:true;requestId:string;serviceId:string;owner:ContactOwner;sourceLabel:string;reason:string;phones:PlannedContactNumber[]};
const id=(s:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const validText=(s:string,max:number)=>s.trim().length>0&&s.length<=max&&!/[\u0000-\u001f\u007f-\u009f]/u.test(s);
function sameOwner(a:ContactOwner,b:ContactOwner):boolean{
 return a.kind===b.kind&&a.organizationId===b.organizationId&&
  (a.kind==='ORGANIZATION'||(b.kind==='PERSON'&&a.personId===b.personId));
}
/** Preview only. The server must independently resolve current ownership,
 * exact service/contract/grants, current stored numbers and policy.
 * No verification, write, authority or employment decision is made here. */
export function planContactPointAddition(draft:ContactPointAddDraft,known:readonly KnownContactPoint[]):ContactPointAddPlan{
 const {owner}=draft;
 if(!id(draft.serviceId)||!id(owner.organizationId)||
   (owner.kind==='PERSON'&&!id(owner.personId))||
   (owner.kind!=='PERSON'&&owner.kind!=='ORGANIZATION'))return {ok:false,issue:'INVALID_TARGET'};
 if(!id(draft.requestId))return {ok:false,issue:'INVALID_REQUEST'};
 if(!validText(draft.sourceLabel,200))return {ok:false,issue:'INVALID_SOURCE'};
 if(!validText(draft.reason,1000))return {ok:false,issue:'INVALID_REASON'};
 if(draft.phones.length<1||draft.phones.length>10)return {ok:false,issue:'NUMBER_LIMIT'};
 const existing=new Set(known.filter(c=>sameOwner(owner,c.owner)).map(c=>c.normalizedPhone));
 const seen=new Set<string>(),phones:PlannedContactNumber[]=[];
 for(let i=0;i<draft.phones.length;i++){
  const displayPhone=draft.phones[i]!;
  const normalizedPhone=validText(displayPhone,80)?normalizePhone(displayPhone):null;
  if(!normalizedPhone)return {ok:false,issue:'INVALID_PHONE',row:i+1};
  if(seen.has(normalizedPhone))return {ok:false,issue:'DUPLICATE_INPUT',row:i+1};
  if(existing.has(normalizedPhone))return {ok:false,issue:'ALREADY_REGISTERED',row:i+1};
  seen.add(normalizedPhone);
  phones.push({displayPhone:displayPhone.trim(),normalizedPhone,verificationState:'UNVERIFIED'});
 }
 return {ok:true,requestId:draft.requestId,serviceId:draft.serviceId,owner,sourceLabel:draft.sourceLabel.trim(),reason:draft.reason.trim(),phones};
}
