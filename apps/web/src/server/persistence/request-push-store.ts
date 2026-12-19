import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import type {IdentityStore} from '../../../../../packages/application/src/operator-session.js';
import {DomainError} from '../../../../../packages/domain/src/join.js';
import {withTenant} from './database.js';
import type {PgServiceRequestStore,RequestActor} from './service-request-store.js';

type Subscription={
 endpoint:string;
 keys:{p256dh:string;auth:string};
};

const denied=()=>new DomainError(
 'PUSH_NOT_AVAILABLE',
 '通知設定を利用できません。',
 404
);

export class PgRequestPushStore{
 constructor(
  private pool:Pool,
  private identity:Pick<IdentityStore,'readSession'|'loadActiveOperator'>,
  private requests:PgServiceRequestStore,private external=false
 ){}

 private async binding(db:import('pg').PoolClient,a:RequestActor,hash:string):Promise<string|null>{
  if(!this.external)return null;
  const row=(await db.query<{device_id:string}>(
   'select device_id from factact_private.read_portal_session($1) where tenant_id=$2 and operator_id=$3',
   [hash,a.tenantId,a.actorId])).rows[0];
  if(!row)throw denied();
  return row.device_id;
 }

 private async authorize(
  a:RequestActor,
  hash:string
 ){
  const session=await this.identity.readSession(hash);

  if(!session||
     session.tenantId!==a.tenantId||
     session.operatorId!==a.actorId)
   throw denied();

  if(!await this.identity.loadActiveOperator(session))
   throw denied();

  if(!(await this.requests.contexts(a)).length)
   throw denied();
 }

 async register(
  a:RequestActor,
  hash:string,
  input:Subscription
 ){
  await this.authorize(a,hash);

  return withTenant(this.pool,a.tenantId,async db=>{
   await db.query(
    'select factact.lock_scoped_actor_authority($1,$2)',
    [a.tenantId,a.actorId]
   );

   // Recheck the session inside the registration transaction as well.
   const device=await this.binding(db,a,hash);
   if(!this.external){
    const live=await db.query('select 1 from factact_private.read_session($1) where tenant_id=$2 and operator_id=$3',[hash,a.tenantId,a.actorId]);
    if(live.rowCount!==1)throw denied();
   }

   const prior=await db.query<{
    id:string;
    actor_operator_id:string;
    p256dh:string;
    auth_secret:string;
    revoked_at:Date|null;
   }>(
    `select id,actor_operator_id,p256dh,auth_secret,revoked_at
     from factact.request_push_subscriptions
     where tenant_id=$1
       and (($4::uuid is null and portal_device_id is null and session_token_hash=$2) or portal_device_id=$4::uuid)
       and endpoint=$3 and revoked_at is null
     for update`,
    [a.tenantId,hash,input.endpoint,device]
   );

   const row=prior.rows[0];

   if(row){
    if(row.actor_operator_id!==a.actorId||
       row.p256dh!==input.keys.p256dh||
       row.auth_secret!==input.keys.auth||
       row.revoked_at)
     throw new DomainError(
      'PUSH_SUBSCRIPTION_CONFLICT',
      '端末の通知購読を再設定してください。',
      409
     );

    return {id:row.id};
   }

   const id=randomUUID();

   const inserted=await db.query(
    `insert into factact.request_push_subscriptions
     (id,tenant_id,actor_operator_id,
      session_token_hash,endpoint,p256dh,auth_secret,portal_device_id)
     values($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing`,
    [id,a.tenantId,a.actorId,hash,
     input.endpoint,input.keys.p256dh,input.keys.auth,device]
   );

   if(inserted.rowCount!==1)throw new DomainError(
    'PUSH_SUBSCRIPTION_CONFLICT',
    '端末の通知購読を再設定してください。',
    409
   );
   return {id};
  });
 }

 /** Only the current session's active subscription is visible. */
 async status(a:RequestActor,hash:string,endpoint:string){
  return withTenant(this.pool,a.tenantId,async db=>{
   const device=await this.binding(db,a,hash);
   const q=await db.query<{id:string}>(
    'select id from factact.request_push_subscriptions where tenant_id=$1 and actor_operator_id=$2 and (($5::uuid is null and portal_device_id is null and session_token_hash=$3) or portal_device_id=$5::uuid) and endpoint=$4 and revoked_at is null',
    [a.tenantId,a.actorId,hash,endpoint,device]);
   return {id:q.rows[0]?.id??null};
  },true);
 }

 async revoke(
  a:RequestActor,
  hash:string,
  id:string
 ){
  return withTenant(this.pool,a.tenantId,async db=>{
   const device=await this.binding(db,a,hash);
   await db.query(
    `update factact.request_push_subscriptions
     set revoked_at=clock_timestamp()
     where tenant_id=$1
       and actor_operator_id=$2
       and (($5::uuid is null and portal_device_id is null and session_token_hash=$3) or portal_device_id=$5::uuid)
       and id=$4
       and revoked_at is null`,
    [a.tenantId,a.actorId,hash,id,device]
   );

   return {ok:true};
  });
 }

 async revokeSession(
  a:RequestActor,
  hash:string
 ){
  return withTenant(this.pool,a.tenantId,async db=>{
   await db.query(
    `update factact.request_push_subscriptions
     set revoked_at=clock_timestamp()
     where tenant_id=$1
       and actor_operator_id=$2
       and session_token_hash=$3 and portal_device_id is null
       and revoked_at is null`,
    [a.tenantId,a.actorId,hash]
   );
  });
 }
}
