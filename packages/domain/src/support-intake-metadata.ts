import {normalizePhone} from './contact-match.js';
import type {SupportIntakeMetadata} from './support.js';
export function normalizeSupportIntakeMetadata(input:SupportIntakeMetadata):SupportIntakeMetadata|null{
 if(!['PHONE','WEB','OTHER','UNKNOWN'].includes(input.channel))return null;
 if(input.category!==null&&!['PC','NETWORK','PRINTER','PHONE','OTHER'].includes(input.category))return null;
 if(input.callerPhone===null)return {...input};
 if(input.channel!=='PHONE'||input.callerPhone.length>80||/[\u0000-\u001f\u007f-\u009f]/u.test(input.callerPhone))return null;
 const callerPhone=normalizePhone(input.callerPhone);
 return callerPhone?{channel:input.channel,callerPhone,category:input.category}:null;
}
