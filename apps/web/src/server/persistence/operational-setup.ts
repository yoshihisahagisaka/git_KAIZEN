import type {Pool} from 'pg';
import {z} from 'zod';
import {DomainError} from '../../../../../packages/domain/src/join.js';
import {isContractFolderUrl} from '../../../../../packages/application/src/contract-folder-url.js';

const uuid=z.uuid(),reason=z.string().trim().min(1).max(1000);
export const setupQuery=z.strictObject({serviceId:uuid.optional(),organizationQuery:z.string().trim().max(200).default('')});
export const contractFolderQuery=z.strictObject({serviceId:uuid});
export const contractFolderSetting=contractFolderQuery.extend({
 url:z.string().trim().refine(isContractFolderUrl).nullable(),
 reason:reason.refine(value=>!/[\p{Cc}]/u.test(value)),
});
export const serviceSetup=z.strictObject({serviceId:uuid,contractId:uuid,organizationId:uuid,
 newOrganization:z.string().trim().min(1).max(200).nullable(),name:z.string().trim().min(1).max(200),
 pcBasis:reason,reason});
export const partySetup=z.strictObject({id:uuid,name:z.string().trim().min(1).max(200),reason});
export const recipientSetup=z.strictObject({serviceId:uuid,organizationId:uuid,recipientId:uuid,reason});
export const personRecipientSetup=z.strictObject({serviceId:uuid,personId:uuid,recipientId:uuid,reason});
export const personRecipientSearch=z.strictObject({serviceId:uuid,query:z.string().trim().min(1).max(100)});
const bindingReason=reason.refine(value=>!/[\p{Cc}]/u.test(value));
export const contractRecipientBind=z.strictObject({serviceId:uuid,contractId:uuid,
 bindings:z.array(z.strictObject({bindingId:uuid,recipientId:uuid})).min(1).max(200),
 reason:bindingReason});
export const contractRecipientRevoke=z.strictObject({serviceId:uuid,contractId:uuid,bindingId:uuid,reason:bindingReason});
type ContractRecipientBinding=z.infer<typeof contractRecipientBind>['bindings'][number];
export const contractRecipientQuery=z.strictObject({serviceId:uuid,contractId:uuid});
export interface ContractRecipientOverview{
 recipientId:string;kind:'ORGANIZATION'|'PERSON';name:string;bindingId:string|null;
 status:'UNBOUND'|'PENDING'|'EFFECTIVE'|'EXPIRED'|'REVOKED';effectiveFrom:string|null;effectiveUntil:string|null;
}
export const staffInvite=z.strictObject({id:uuid,email:z.email().toLowerCase().refine(e=>e.endsWith('@atlib.jp')),
 name:z.string().trim().min(1).max(500),reason});
export const staffStop=z.strictObject({id:uuid,cancelInvite:z.boolean(),reason});
export const providerSetup=z.strictObject({serviceId:uuid,contractId:uuid,providerId:uuid,actorId:uuid,
 enabled:z.boolean(),read:z.boolean(),create:z.boolean(),respond:z.boolean(),reason}).refine(x=>!x.respond||x.read);
export interface SetupOverview{
 approverId:string;organizations:{id:string;name:string}[];
 services:{id:string;name:string;organizationId:string;status:string}[];
 actors:{id:string;name:string;email:string;status:string;canStop:boolean}[];
 invitations:{id:string;email:string;name:string;expiresAt:string}[];
 contracts:{id:string;version:number;status:string;effective:boolean;effectiveFrom:string;effectiveTo:string|null}[];
 recipients:{id:string;name:string}[];
 grants:{id:string;actorId:string;contractId:string;scope:string;recipientId:string|null;workId:string|null;object:string;operations:string[];status:string;effectiveFrom:string;effectiveUntil:string|null}[];
 channels:{contractId:string;providerId:string;partnerId:string;enabled:boolean}[];
 participants:{contractId:string;actorId:string;role:string;enabled:boolean;read:boolean;create:boolean;respond:boolean}[];
}
export interface OperationalSetup{
 overview(hash:string,tenant:string,input:z.infer<typeof setupQuery>):Promise<SetupOverview>;
 contractFolder(hash:string,tenant:string,input:z.infer<typeof contractFolderQuery>):Promise<{url:string|null}>;
 setContractFolder(hash:string,tenant:string,input:z.infer<typeof contractFolderSetting>):Promise<{changed:boolean}>;
 create(hash:string,tenant:string,input:z.infer<typeof serviceSetup>):Promise<{id:string}>;
 party(hash:string,tenant:string,input:z.infer<typeof partySetup>):Promise<{id:string}>;
 attach(hash:string,tenant:string,input:z.infer<typeof recipientSetup>):Promise<{id:string}>;
 attachPerson(hash:string,tenant:string,input:z.infer<typeof personRecipientSetup>):Promise<{id:string}>;
 personCandidates(hash:string,tenant:string,input:z.infer<typeof personRecipientSearch>):Promise<{id:string;name:string}[]>;
 bindRecipients(hash:string,tenant:string,input:z.infer<typeof contractRecipientBind>):Promise<ContractRecipientBinding[]>;
 contractRecipients(hash:string,tenant:string,input:z.infer<typeof contractRecipientQuery>):Promise<ContractRecipientOverview[]>;
 revokeRecipientBinding(hash:string,tenant:string,input:z.infer<typeof contractRecipientRevoke>):Promise<boolean>;
 invite(hash:string,tenant:string,input:z.infer<typeof staffInvite>):Promise<{id:string}>;
 stop(hash:string,tenant:string,input:z.infer<typeof staffStop>):Promise<unknown>;
 provider(hash:string,tenant:string,input:z.infer<typeof providerSetup>):Promise<unknown>;
}
function mapSetupError(error:unknown):never{
 const code=error&&typeof error==='object'&&'code' in error?error.code:null;
 if(code==='42501')throw new DomainError('SETUP_ADMIN_REQUIRED','管理権限または対象の状態を確認してください。',403);
 if(code==='23505')throw new DomainError('SETUP_CONFLICT','既存の登録または招待を確認してください。',409);
 if(code==='22023'||code==='23514'||code==='23503'||code==='22P02')
  throw new DomainError('SETUP_INVALID','登録内容を確認してください。',400);
 throw error;
}
export class PgOperationalSetup implements OperationalSetup{
 constructor(private readonly pool:Pool){}
 private async query<T>(sql:string,params:unknown[]):Promise<T>{
  try{return (await this.pool.query<{value:T}>(sql,params)).rows[0]!.value;}
  catch(error){return mapSetupError(error);}
 }
 overview(hash:string,tenant:string,input:z.infer<typeof setupQuery>){
  const x=setupQuery.parse(input);
  return this.query<SetupOverview>('select factact_private.setup_admin_overview($1,$2,$3,$4) as value',[hash,tenant,x.serviceId??null,x.organizationQuery]);
 }
 async contractFolder(hash:string,tenant:string,input:z.infer<typeof contractFolderQuery>){
  const {serviceId}=contractFolderQuery.parse(input);
  return {url:await this.query<string|null>('select factact_private.setup_contract_folder($1,$2,$3) as value',[hash,tenant,serviceId])};
 }
 async setContractFolder(hash:string,tenant:string,input:z.infer<typeof contractFolderSetting>){
  const {serviceId,url,reason}=contractFolderSetting.parse(input);
  return {changed:await this.query<boolean>('select factact_private.setup_set_contract_folder($1,$2,$3,$4,$5) as value',
   [hash,tenant,serviceId,url,reason])};
 }
 async create(hash:string,tenant:string,input:z.infer<typeof serviceSetup>){
  const x=serviceSetup.parse(input);return {id:await this.query<string>('select factact_private.setup_create_service($1,$2,$3,$4,$5,$6,$7,$8,$9) as value',
   [hash,tenant,x.serviceId,x.contractId,x.organizationId,x.newOrganization,x.name,x.pcBasis,x.reason])};
 }
 async party(hash:string,tenant:string,input:z.infer<typeof partySetup>){
  const x=partySetup.parse(input);return {id:await this.query<string>('select factact_private.setup_register_party($1,$2,$3,$4,$5) as value',[hash,tenant,x.id,x.name,x.reason])};
 }
 async attach(hash:string,tenant:string,input:z.infer<typeof recipientSetup>){
  const x=recipientSetup.parse(input);return {id:await this.query<string>('select factact_private.setup_attach_recipient($1,$2,$3,$4,$5,$6) as value',
   [hash,tenant,x.serviceId,x.organizationId,x.recipientId,x.reason])};
 }
 async attachPerson(hash:string,tenant:string,input:z.infer<typeof personRecipientSetup>){
  const x=personRecipientSetup.parse(input);return {id:await this.query<string>(
   'select factact_private.setup_attach_person_recipient($1,$2,$3,$4,$5,$6) as value',
   [hash,tenant,x.serviceId,x.personId,x.recipientId,x.reason])};
 }
 personCandidates(hash:string,tenant:string,input:z.infer<typeof personRecipientSearch>){
  const x=personRecipientSearch.parse(input);return this.query<{id:string;name:string}[]>(
   'select factact_private.setup_person_recipient_candidates($1,$2,$3,$4) as value',[hash,tenant,x.serviceId,x.query]);
 }
 contractRecipients(hash:string,tenant:string,input:z.infer<typeof contractRecipientQuery>){
  const x=contractRecipientQuery.parse(input);
  return this.query<ContractRecipientOverview[]>('select factact_private.setup_contract_recipient_overview($1,$2,$3,$4) as value',
   [hash,tenant,x.serviceId,x.contractId]);
 }
 bindRecipients(hash:string,tenant:string,input:z.infer<typeof contractRecipientBind>){
  const x=contractRecipientBind.parse(input);
  return this.query<ContractRecipientBinding[]>('select factact_private.setup_bind_contract_recipients($1,$2,$3,$4,$5,$6) as value',
   [hash,tenant,x.serviceId,x.contractId,JSON.stringify(x.bindings),x.reason]);
 }
 revokeRecipientBinding(hash:string,tenant:string,input:z.infer<typeof contractRecipientRevoke>){
  const x=contractRecipientRevoke.parse(input);
  return this.query<boolean>('select factact_private.setup_revoke_contract_recipient($1,$2,$3,$4,$5,$6) as value',
   [hash,tenant,x.serviceId,x.contractId,x.bindingId,x.reason]);
 }
 async invite(hash:string,tenant:string,input:z.infer<typeof staffInvite>){
  const x=staffInvite.parse(input);return {id:await this.query<string>('select factact_private.setup_staff_invite($1,$2,$3,$4,$5,$6) as value',[hash,tenant,x.id,x.email,x.name,x.reason])};
 }
 async stop(hash:string,tenant:string,input:z.infer<typeof staffStop>){
  const x=staffStop.parse(input);await this.query('select factact_private.setup_staff_stop($1,$2,$3,$4,$5) as value',[hash,tenant,x.id,x.cancelInvite,x.reason]);return {};
 }
 async provider(hash:string,tenant:string,input:z.infer<typeof providerSetup>){
  const x=providerSetup.parse(input);await this.query('select factact_private.setup_request_provider($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value',
   [hash,tenant,x.serviceId,x.contractId,x.providerId,x.actorId,x.enabled,x.read,x.create,x.respond,x.reason]);return {};
 }
}
