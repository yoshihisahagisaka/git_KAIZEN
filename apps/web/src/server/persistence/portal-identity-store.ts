import type {Pool} from 'pg';
import {z} from 'zod';
import type {Operator} from '../../../../../packages/domain/src/operator.js';
import type {OperatorRef,SessionRef} from '../../../../../packages/application/src/operator-session.js';
import type {PortalOtpDeliveryStore,PortalOtpReservation} from '../auth/portal-email-otp.js';
import {withTenant} from './database.js';

export class PgPortalIdentityStore implements PortalOtpDeliveryStore {
 constructor(private pool:Pool){}
 private async scalar<T>(sql:string,params:unknown[]):Promise<T|null>{
  return (await this.pool.query<{value:T}>(sql,params)).rows[0]?.value??null;
 }
 async begin(email:string,key:string,hash:string){
  return this.scalar<boolean>('select factact_private.portal_begin($1,$2,$3) value',[email,key,hash]);
 }
 async reserveEmailOtp(hash:string):Promise<PortalOtpReservation|null>{
  const row=(await this.pool.query<{subject:string;delivery_address:string;send_count:number}>(
   'select * from factact_private.portal_reserve($1)',[hash])).rows[0];
  return row?{subject:row.subject,deliveryAddress:row.delivery_address,sendCount:row.send_count}:null;
 }
 async confirmEmailOtp(subject:string,hash:string,hmac:string,count:number){
  return (await this.scalar<boolean>('select factact_private.portal_confirm($1,$2,$3,$4) value',[subject,hash,hmac,count]))===true;
 }
 challengeSubject(hash:string){
  return this.scalar<string>('select factact_private.portal_challenge_subject($1) value',[hash]);
 }
 consume(hash:string,hmac:string,device:string,remember:string,session:string,csrf:string){
  return this.scalar<Date>('select factact_private.portal_consume($1,$2,$3,$4,$5,$6) value',[hash,hmac,device,remember,session,csrf]);
 }
 resume(old:string,next:string,session:string,csrf:string){
  return this.scalar<Date>('select factact_private.portal_resume($1,$2,$3,$4) value',[old,next,session,csrf]);
 }
 logout(session:string|null,remember:string|null){
  return this.scalar<boolean>('select factact_private.portal_logout($1,$2) value',[session,remember]);
 }
 async readSession(hash:string):Promise<SessionRef|null>{
  const row=(await this.pool.query<{tenant_id:string;operator_id:string;csrf_token:string}>(
   'select tenant_id,operator_id,csrf_token from factact_private.read_portal_session($1)',[hash])).rows[0];
  return row?{tenantId:row.tenant_id,operatorId:row.operator_id,csrfToken:row.csrf_token}:null;
 }
 async loadActiveOperator(ref:OperatorRef):Promise<Operator|null>{
  return withTenant(this.pool,ref.tenantId,async db=>{
   const row=(await db.query<{id:string;display_name:string;tenant_name:string}>(
    `select o.id,o.display_name,t.name tenant_name from factact.operators o join factact.tenants t on t.id=o.tenant_id
      where o.id=$1 and o.status='ACTIVE' and t.status='ACTIVE' and o.read_authority_mode='SCOPED' and o.request_portal_only`,
    [ref.operatorId])).rows[0];
   if(!row)return null;
   const value=z.object({id:z.uuid(),display_name:z.string(),tenant_name:z.string()}).parse(row);
   return {id:value.id,tenantId:ref.tenantId,displayName:value.display_name,tenantName:value.tenant_name,
    roles:[],readAuthorityMode:'SCOPED',requestPortalOnly:true};
  },true);
 }
}
