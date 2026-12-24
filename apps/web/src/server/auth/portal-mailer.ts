// Secure Guard Production mailer pattern: fixed From, SMTP 587/STARTTLS,
// credentials injected independently; do not log SMTP response or message body.
import nodemailer from 'nodemailer';
import {z} from 'zod';
const address=z.string().max(254).regex(/^[^\s@,;<>"\\()]+@[^\s@,;<>"\\()]+$/).transform(value=>value.toLowerCase());
export const portalEmail=address;
const schema=z.object({
 FACTACT_PORTAL_SMTP_HOST:z.string().regex(/^[a-zA-Z0-9.-]+$/),
 FACTACT_PORTAL_SMTP_USER:z.string().min(1),
 FACTACT_PORTAL_SMTP_PASSWORD:z.string().min(1),
 FACTACT_PORTAL_SMTP_FROM:address,
});
export function createPortalMailer(env:NodeJS.ProcessEnv){
 const valid=schema.safeParse(env);
 if(!valid.success)throw Error('PORTAL_SMTP_CONFIGURATION_INVALID');
 const c=valid.data;
 const transporter=nodemailer.createTransport({host:c.FACTACT_PORTAL_SMTP_HOST,port:587,secure:false,
  requireTLS:true,tls:{rejectUnauthorized:true},auth:{user:c.FACTACT_PORTAL_SMTP_USER,pass:c.FACTACT_PORTAL_SMTP_PASSWORD},
  connectionTimeout:5000,greetingTimeout:5000,socketTimeout:10000,logger:false,debug:false});
 const send=async(recipient:string,subject:string,content:string)=>{
  const to=address.parse(recipient);
  const result=await transporter.sendMail({from:c.FACTACT_PORTAL_SMTP_FROM,to,subject,text:content,
   disableFileAccess:true,disableUrlAccess:true});
  if(result.accepted.length!==1||result.rejected.length!==0)throw Error('PORTAL_SMTP_UNCONFIRMED');
 };
 return {
  otp:(to:string,code:string)=>send(to,'FACTACT ログイン確認コード',
   `確認コード: ${code}\n有効期限は10分です。心当たりがなければ無視してください。\nコードを他の人に伝えないでください。\n`),
  invite:(to:string,url:string)=>send(to,'FACTACT ご利用のご案内',
   `FACTACTへの招待です。24時間以内に以下のURLを開き、このメールアドレスでログインしてください。\n${url}\n認証を完了するまでご利用できません。\n`),
 };
}
