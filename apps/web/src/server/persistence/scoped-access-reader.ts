import type {KnowledgeDraft,KnowledgeReviewInput,KnowledgePage,KnowledgeMode,KnowledgeStatus,KnowledgeServicePage} from '../../../../../packages/application/src/knowledge-workspace-contract.js';
import {SUPPORT_REPORT_LIMIT,validSupportReportPeriod,type SupportReport,type SupportReportFilter,type SupportReportRow} from '../../../../../packages/application/src/support-report-contract.js';
import type {ContactLifecycleInput,ContactLifecycleQueuePage} from '../../../../../packages/application/src/contact-point-lifecycle-contract.js';
import type {AffiliatedPersonInput,AffiliatedPersonQueuePage} from '../../../../../packages/application/src/affiliated-person-contract.js';
import type {ContactAddInput,ContactAddPrincipal,ContactManagementDirectory,ContactAddQueuePage} from '../../../../../packages/application/src/contact-point-add-contract.js';
import {normalizeCompany,normalizePhone,rankMemberCandidates,type MemberCandidate,type PersonPhoneCandidates} from '../../../../../packages/domain/src/contact-match.js';
import type {InitialImportProposalRow,InitialImportQueuePage,InitialImportSession} from '../../../../../packages/application/src/initial-import-contract.js';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {DomainError} from '../../../../../packages/domain/src/join.js';
import {withTenant} from './database.js';
import {PgSupportRepository} from './support-repository.js';
import type {SupportWork} from '../../../../../packages/domain/src/support.js';
import type {ScopedSupportWorkUpdateContext,SupportResponseRepository} from '../../../../../packages/application/src/support-ports.js';
import {randomUUID} from 'node:crypto';
import {isExplicitlyAuthorized,type ExplicitAccessGrant,type ExplicitAccessScope,type ResolvedAccessTarget} from '../../../../../packages/domain/src/scoped-access.js';
export type {ScopedSupportWorkUpdateContext} from '../../../../../packages/application/src/support-ports.js';

export interface PublicReceiptView {id:string;receivedAt:string;company:string;department:string;name:string;email:string;phone:string;category:string;description:string}
interface StoredGrant {
 actor_operator_id:string;tenant_id:string;service_id:string;contract_profile_id:string;
 scope_kind:ExplicitAccessScope['kind'];service_recipient_id:string|null;work_id:string|null;
 object_kind:ExplicitAccessGrant['objectKind'];operations:ExplicitAccessGrant['operations'];
 status:ExplicitAccessGrant['status'];effective_from:Date;effective_until:Date|null;
}

interface StoredSupportWorkSummary {
 work_id:string;service_id:string;contract_profile_id:string;support_event_id:string;
 title:string;status:'OPEN'|'IN_PROGRESS'|'COMPLETED';next_action:string;
 waiting:boolean;follow_up_at:Date|null;updated_at:Date;
 lifecycle_revision:number;record_revision:number;
 beneficiary_kind:'CONFIRMED'|'CLEARED'|null;confirmed_recipient_id:string|null;
}

export interface ScopedOwnerCandidates {
 currentOwnerId:string;currentOwnerName:string;items:{id:string;name:string}[];nextCursor:string|null;
}
export interface ScopedSupportWorkSummary {
 workId:string;serviceId:string;contractProfileId:string;serviceRecipientId:string;
 title:string;status:'OPEN'|'IN_PROGRESS'|'COMPLETED';nextAction:string;
 waiting:boolean;followUpAt:string|null;updatedAt:string;
 lifecycleRevision:number;recordRevision:number;canUpdate:boolean;
 registryOrganizationId:string|null;
 canClose?:boolean;canReopen?:boolean;latestCloseDecisionId?:string|null;
}

/** A just-received inquiry remains non-authoritative until an Operator
 * explicitly attributes its beneficiary. Being a beneficiary is NOT
 * membership verification, identity verification, or an access Grant. */
export interface ScopedPendingReceipt {eventId:string;workId:string|null;createdAt:string;callerName:string;organizationName:string;symptom:string;canStart:boolean}
export interface ScopedPendingReceiptPage {items:ScopedPendingReceipt[];nextCursor:string|null}
export interface ScopedIntakeReceipt {
 eventId:string;serviceId:string;workId:string|null;
 callerOrganizationId:string;callerOrganizationName:string;
 beneficiaryRevision:number;beneficiaryKind:'CONFIRMED'|'CLEARED'|null;
 canConfirm:boolean;
}
export interface ScopedIntakeOrganization {id:string;name:string}
export interface ScopedIntakeOrganizationCursor {name:string;id:string}
export interface ScopedIntakeOrganizationPage {
 items:ScopedIntakeOrganization[];
 nextCursor:ScopedIntakeOrganizationCursor|null;
}
export interface ScopedIntakeService {id:string;name:string}
export interface ScopedIntakeServiceCursor {name:string;id:string}
export interface ScopedSupportServiceContext extends ScopedIntakeService {canReceive:boolean}
export interface ScopedSupportServiceContextPage {items:ScopedSupportServiceContext[];nextCursor:ScopedIntakeServiceCursor|null}
export interface ScopedIntakeServicePage {
 items:ScopedIntakeService[];
 nextCursor:ScopedIntakeServiceCursor|null;
}
export interface ScopedSupportWorkPage {items:ScopedSupportWorkSummary[];nextCursor:string|null}
export interface ScopedSupportWorkCursor {updatedAt:string;workId:string}
export interface ScopedSupportHistoryCursor {occurredAt:string;id:string}
export interface ScopedSupportHistoryEntry {
 id:string;revision:number;kind:string;occurredAt:string;
 responseText:string|null;disposition:'CUSTOMER_WAIT'|'INVESTIGATING'|'MONITORING'|'COMPLETED'|null;
 canCorrect:boolean;
 supersedesRecordId?:string;correctionReason?:string;
}
export interface ScopedSupportWorkHistory {
 work:ScopedSupportWorkSummary;entries:ScopedSupportHistoryEntry[];nextCursor:string|null;
}

export interface ScopedContactPointPage {
 organizationId:string;organizationName:string;
 items:Array<{contactId:string;ownerType:'ORGANIZATION'|'PERSON';personId:string|null;personName:string|null;
  phone:string;verificationState:'UNVERIFIED'|'VERIFIED';observedAt:string;verifiedAt:string|null;
  usageState:'ACTIVE'|'RETIRED';contactRevision:number;usageChangedAt:string|null;
  sourceKind:'INITIAL_IMPORT'|'CONTACT_ADD'|'CONTACT_LIFECYCLE'|'OTHER'}>;
 nextCursor:string|null;
}
export interface ScopedRegistryPeopleCursor {displayName:string;personId:string}
export interface ScopedRegistryPeoplePage {
 organizationId:string;organizationName:string;
 canPropose:boolean;
 items:Array<{personId:string;displayName:string;registryRevision:number;
  lifecycleStatus:'JOINING'|'ACTIVE'|'INACTIVE';
  latestOwnRequest:{changeId:string;status:'PROPOSED'|'VERIFIED'|'COMMITTED'|'REJECTED';
   proposedDisplayName:string;rejectionReason:string|null}|null}>;
 nextCursor:string|null;
}

export interface ScopedRegistryDeviceCursor {assetTag:string;deviceId:string}
export interface ScopedRegistryDevicePage {
 organizationId:string;organizationName:string;
 items:Array<{deviceId:string;assetTag:string;displayName:string;serialNumber:string|null;
  operationalStatus:'UNKNOWN'|'AVAILABLE'|'UNAVAILABLE'|'RETIRED';registryRevision:number;
  assetTagVerifiedAt:string|null;operationalStatusVerifiedAt:string|null;
  sourceState:'SOURCE_BACKED_UNVERIFIED'|'PARTIALLY_VERIFIED'|'VERIFIED'}>;
 nextCursor:string|null;
}

interface StoredSupportHistoryEntry {
 id:string;revision:number;kind:string;occurred_at:Date;
 response_text:string|null;disposition:ScopedSupportHistoryEntry['disposition'];
 supersedes_record_id:string|null;correction_reason:string|null;
 own_record:boolean;has_correction:boolean;
}

/**
 * A tenant-scoped bridge to the pure scoped-access policy. Public reads are
 * read-only; the internal update boundary deliberately uses a write transaction.
 * No API route may accept actorId or a resolved target from a Caller body.
 * The HTTP/session resolver must establish the Actor and target IDs separately.
 */
export class PgScopedAccessReader {
 constructor(private readonly pool:Pool,private readonly clock:{now():string}={now:()=>new Date().toISOString()}){}

 /** Reuse the existing verified Organization ServiceRecipient and REGISTRY READ
  * grant. The caller's affiliation is never an authorization input. No email,
  * global count, unverified observation or cross-customer query is projected. */
 /** Contact Points are search hints, never identity or Authority.
  * Resolve the exact active Organization Recipient before projecting numbers. */
 async contactLifecycleQueue(principal:ContactAddPrincipal,serviceId:string,organizationId:string,mode:'OWN'|'REVIEW',limit:number,cursor:string|null):Promise<ContactLifecycleQueuePage>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{data:ContactLifecycleQueuePage}>('select factact.contact_lifecycle_queue_session($1,$2,$3,$4,$5,$6) data',[principal.sessionHash,serviceId,organizationId,mode,limit,cursor]);
   return rows[0]!.data;
  },true);
 }
 async contactLifecyclePropose(principal:ContactAddPrincipal,input:ContactLifecycleInput):Promise<string>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{id:string}>('select factact.contact_lifecycle_propose_session($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) id',
    [principal.sessionHash,input.requestId,input.serviceId,input.organizationId,input.contactId,input.operation,input.expectedRevision,input.evidenceAt,input.replacementPhone,input.sourceLabel,input.reason]);
   return rows[0]!.id;
  });
 }
 async contactLifecycleConfirm(principal:ContactAddPrincipal,changeId:string,summary:string):Promise<string>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{id:string}>('select factact.contact_lifecycle_confirm_session($1,$2,$3) id',[principal.sessionHash,changeId,summary]);
   return rows[0]!.id;
  });
 }

 async affiliatedPersonQueue(principal:ContactAddPrincipal,serviceId:string,organizationId:string,mode:'OWN'|'REVIEW',limit:number,cursor:string|null):Promise<AffiliatedPersonQueuePage>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{data:AffiliatedPersonQueuePage}>('select factact.affiliated_person_queue_session($1,$2,$3,$4,$5,$6) data',[principal.sessionHash,serviceId,organizationId,mode,limit,cursor]);
   return rows[0]!.data;
  },true);
 }
 async affiliatedPersonPropose(principal:ContactAddPrincipal,input:AffiliatedPersonInput):Promise<string>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const args=[principal.sessionHash,input.requestId,input.serviceId];
   const fields=[input.organizationId,input.displayName,input.email,input.lifecycleStatus,input.distinctPersonConfirmed,input.sourceLabel,input.reason];
   const {rows}=input.contractProfileId
    ?await db.query<{id:string}>('select factact.affiliated_person_propose_for_contract_session($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) id',
     [...args,input.contractProfileId,...fields])
    :await db.query<{id:string}>('select factact.affiliated_person_propose_session($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) id',
     [...args,...fields]);
   return rows[0]!.id;
  });
 }
 async affiliatedPersonConfirm(principal:ContactAddPrincipal,changeId:string,summary:string):Promise<string>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{id:string}>('select factact.affiliated_person_confirm_session($1,$2,$3) id',[principal.sessionHash,changeId,summary]);
   return rows[0]!.id;
  });
 }

 async businessAccountCommand(principal:ContactAddPrincipal,kind:'directory'|'affiliatedPeople'|'list'|'queue'|'propose'|'confirm'|'personContacts'|'personContactPropose'|'personContactLifecycle',args:readonly unknown[]):Promise<unknown>{
  const statements={
   directory:'select factact.business_account_directory_session($1,$2,$3,$4) data',
   affiliatedPeople:'select factact.business_account_affiliated_people_session($1,$2,$3,$4,$5,$6,$7) data',
   list:'select factact.business_account_list_session($1,$2,$3,$4,$5,$6,$7,$8) data',
   queue:'select factact.business_account_queue_session($1,$2,$3,$4,$5,$6,$7,$8,$9) data',
   propose:'select factact.business_account_propose_session($1,$2,$3,$4,$5,$6) data',
   confirm:'select factact.business_account_confirm_session($1,$2,$3) data',
   personContacts:'select factact.direct_person_contacts_session($1,$2,$3,$4,$5,$6,$7,$8) data',
   personContactPropose:'select factact.direct_person_contact_propose_session($1,$2,$3,$4,$5,$6,$7,$8,$9) data',
   personContactLifecycle:'select factact.direct_person_contact_lifecycle_propose_session($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) data',
  } as const;
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{data:unknown}>(statements[kind],[principal.sessionHash,...args]);
   return rows[0]?.data;
  },kind==='directory'||kind==='affiliatedPeople'||kind==='list'||kind==='queue'||kind==='personContacts');
 }
 async contactAddDirectory(principal:ContactAddPrincipal,q:string,limit:number,cursor:string|null):Promise<ContactManagementDirectory>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{data:ContactManagementDirectory}>('select factact.contact_add_directory_session($1,$2,$3,$4) data',[principal.sessionHash,q,limit,cursor]);
   return rows[0]!.data;
  },true);
 }
 async contactAddQueue(principal:ContactAddPrincipal,serviceId:string,organizationId:string,mode:'OWN'|'REVIEW',limit:number,cursor:string|null):Promise<ContactAddQueuePage>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{data:ContactAddQueuePage}>('select factact.contact_add_queue_session($1,$2,$3,$4,$5,$6) data',[principal.sessionHash,serviceId,organizationId,mode,limit,cursor]);
   return rows[0]!.data;
  },true);
 }
 async contactAddPropose(principal:ContactAddPrincipal,input:ContactAddInput):Promise<string>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{id:string}>('select factact.contact_add_propose_session($1,$2,$3,$4,$5,$6::text[],$7,$8) id',
    [principal.sessionHash,input.requestId,input.serviceId,input.owner.organizationId,input.owner.kind==='PERSON'?input.owner.personId:null,input.phones,input.sourceLabel,input.reason]);
   return rows[0]!.id;
  });
 }
 async contactAddConfirm(principal:ContactAddPrincipal,changeId:string,summary:string):Promise<string>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{id:string}>('select factact.contact_add_confirm_session($1,$2,$3) id',[principal.sessionHash,changeId,summary]);
   return rows[0]!.id;
  });
 }

 async registryContactPoints(tenantId:string,actorId:string,serviceId:string,organizationId:string,
  limit:number,cursor:string|null):Promise<ScopedContactPointPage|null>{
  if(![tenantId,actorId,serviceId,organizationId].every(id=>z.uuid().safeParse(id).success)||
   !Number.isInteger(limit)||limit<1||limit>50||(cursor!==null&&!z.uuid().safeParse(cursor).success))return null;
  const at=this.clock.now();if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   const {rows:contexts}=await db.query<{recipient_id:string;contract_id:string;organization_name:string}>(`
    select r.id as recipient_id,c.id as contract_id,o.name as organization_name
    from factact.service_recipients r
    join factact.organizations o on o.tenant_id=r.tenant_id and o.id=r.recipient_organization_id and o.status='ACTIVE'
    join factact.services s on s.tenant_id=r.tenant_id and s.id=r.service_id and s.status='ACTIVE'
    join factact.contract_profiles c on c.tenant_id=s.tenant_id and c.service_id=s.id
      and c.status='ACTIVE' and c.effective_from<=$4::timestamptz
      and (c.effective_to is null or c.effective_to>$4::timestamptz)
    where r.tenant_id=$1 and r.service_id=$2 and r.recipient_organization_id=$3
      and r.recipient_type='ORGANIZATION' and r.status='ACTIVE'`,[tenantId,serviceId,organizationId,at]);
   if(contexts.length!==1)return null;
   const context=contexts[0]!;
   if(!await this.authorizedInTransaction(db,actorId,{
    tenantId,serviceId,contractProfileId:context.contract_id,
    scope:{kind:'SERVICE_RECIPIENT',serviceRecipientId:context.recipient_id},
    objectKind:'REGISTRY',operation:'READ',
   },at))return null;
   const {rows}=await db.query<{id:string;person_id:string|null;person_name:string|null;display_phone:string;
    verification_state:'UNVERIFIED'|'VERIFIED';observed_at:Date;verified_at:Date|null;usage_state:'ACTIVE'|'RETIRED';contact_revision:number;usage_changed_at:Date|null;source_kind:'INITIAL_IMPORT'|'CONTACT_ADD'|'CONTACT_LIFECYCLE'|'OTHER'}>(`
    select cp.id,cp.person_id,p.display_name as person_name,cp.display_phone,cp.verification_state,
      cp.observed_at,cp.verified_at,cp.usage_state,cp.contact_revision,cp.usage_changed_at,case when cp.source like 'initial-import:%' then 'INITIAL_IMPORT' when cp.source like 'contact-add:%' then 'CONTACT_ADD' when cp.source like 'contact-lifecycle:%' then 'CONTACT_LIFECYCLE' else 'OTHER' end as source_kind
    from factact.contact_points cp
    left join factact.people p on p.tenant_id=cp.tenant_id and p.id=cp.person_id
    where cp.tenant_id=$1 and (cp.organization_id=$2 or (p.organization_id=$2 and p.lifecycle_status='ACTIVE'))
     and ($3::uuid is null or cp.id>$3::uuid)
    order by cp.id limit $4`,[tenantId,organizationId,cursor,limit+1]);
   const page=rows.slice(0,limit);
   return {organizationId,organizationName:context.organization_name,items:page.map(row=>({
    contactId:row.id,ownerType:row.person_id?'PERSON':'ORGANIZATION',personId:row.person_id,personName:row.person_name,
    phone:row.display_phone,verificationState:row.verification_state,observedAt:row.observed_at.toISOString(),
    verifiedAt:row.verified_at?.toISOString()??null,sourceKind:row.source_kind,
    usageState:row.usage_state,contactRevision:row.contact_revision,usageChangedAt:row.usage_changed_at?.toISOString()??null,
   })),nextCursor:rows.length>limit?page.at(-1)?.id??null:null};
  },true);
 }

 async registryPeople(tenantId:string,actorId:string,serviceId:string,organizationId:string,
  limit:number,cursor:ScopedRegistryPeopleCursor|null):Promise<ScopedRegistryPeoplePage|null>{
  if(![tenantId,actorId,serviceId,organizationId].every(id=>z.uuid().safeParse(id).success)||
    !Number.isInteger(limit)||limit<1||limit>50||
    (cursor&&(!cursor.displayName||cursor.displayName.length>200||!z.uuid().safeParse(cursor.personId).success)))return null;
  const at=this.clock.now();if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   const {rows:contexts}=await db.query<{recipient_id:string;contract_id:string;organization_name:string}>(`
    select r.id as recipient_id,c.id as contract_id,o.name as organization_name
    from factact.service_recipients r
    join factact.organizations o on o.tenant_id=r.tenant_id and o.id=r.recipient_organization_id
      and o.status='ACTIVE'
    join factact.services s on s.tenant_id=r.tenant_id and s.id=r.service_id and s.status='ACTIVE'
    join factact.contract_profiles c on c.tenant_id=s.tenant_id and c.service_id=s.id
      and c.status='ACTIVE' and c.effective_from<=$4::timestamptz
      and (c.effective_to is null or c.effective_to>$4::timestamptz)
    where r.tenant_id=$1 and r.service_id=$2 and r.recipient_organization_id=$3
      and r.recipient_type='ORGANIZATION' and r.status='ACTIVE'
    order by c.version desc`,[tenantId,serviceId,organizationId,at]);
   let organizationName:string|null=null,canPropose=false,selectedRecipientId:string|null=null;
   for(const context of contexts){
    if(await this.authorizedInTransaction(db,actorId,{
     tenantId,serviceId,contractProfileId:context.contract_id,
     scope:{kind:'SERVICE_RECIPIENT',serviceRecipientId:context.recipient_id},
     objectKind:'REGISTRY',operation:'READ',
    },at)){
     organizationName=context.organization_name;
     selectedRecipientId=context.recipient_id;
     canPropose=await this.authorizedInTransaction(db,actorId,{
      tenantId,serviceId,contractProfileId:context.contract_id,
      scope:{kind:'SERVICE_RECIPIENT',serviceRecipientId:context.recipient_id},
      objectKind:'REGISTRY',operation:'UPDATE',
     },at);
     break;
    }
   }
   if(organizationName===null||selectedRecipientId===null)return null;
   const {rows}=await db.query<{id:string;display_name:string;registry_revision:string;
    lifecycle_status:'JOINING'|'ACTIVE'|'INACTIVE';own_change_id:string|null;
    own_status:'PROPOSED'|'VERIFIED'|'COMMITTED'|'REJECTED'|null;
    own_proposed_display_name:string|null;own_rejection_reason:string|null}>(`
    select p.id,p.display_name,p.registry_revision,p.lifecycle_status,
      own.change_id as own_change_id,own.status as own_status,
      own.proposed_display_name as own_proposed_display_name,
      own.rejection_reason as own_rejection_reason
    from factact.people p
    left join lateral (
      select c.id as change_id,c.status,r.proposed_display_name,c.rejection_reason
      from factact.registry_edit_requests r
      join factact.changes c on c.tenant_id=r.tenant_id
        and c.registry_edit_request_id=r.id and c.subject_id=p.id
      where r.tenant_id=$1 and r.target_person_id=p.id
        and r.actor_operator_id=$6 and r.service_id=$7
        and r.service_recipient_id=$8
      order by r.created_at desc,r.id desc limit 1
    ) own on true
    where p.tenant_id=$1 and p.organization_id=$2
      and ($3::text is null or (p.display_name,p.id)>($3::text,$4::uuid))
    order by p.display_name,p.id limit $5`,
    [tenantId,organizationId,cursor?.displayName??null,cursor?.personId??null,limit,
      actorId,serviceId,selectedRecipientId]);
   const last=rows.at(-1);
   return {organizationId,organizationName,canPropose,
    items:rows.map(p=>({personId:p.id,displayName:p.display_name,
     registryRevision:Number(p.registry_revision),lifecycleStatus:p.lifecycle_status,
     latestOwnRequest:p.own_change_id&&p.own_status&&p.own_proposed_display_name?
      {changeId:p.own_change_id,status:p.own_status,
       proposedDisplayName:p.own_proposed_display_name,
       rejectionReason:p.own_rejection_reason}:null})),
    nextCursor:rows.length===limit&&last
     ?Buffer.from(JSON.stringify({displayName:last.display_name,personId:last.id})).toString('base64url')
     :null};
  },true);
 }

 /** Customer-scoped Device identification only. Raw source locator/Evidence is
  * deliberately excluded. Legacy organization-null rows and other customers
  * can neither affect pagination nor be inferred from result counts. */
 async registryDevices(tenantId:string,actorId:string,serviceId:string,organizationId:string,
  limit:number,cursor:ScopedRegistryDeviceCursor|null):Promise<ScopedRegistryDevicePage|null>{
  if(![tenantId,actorId,serviceId,organizationId].every(id=>z.uuid().safeParse(id).success)||
    !Number.isInteger(limit)||limit<1||limit>50||
    (cursor&&(!cursor.assetTag||cursor.assetTag.length>200||!z.uuid().safeParse(cursor.deviceId).success)))return null;
  const at=this.clock.now();if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   const {rows:contexts}=await db.query<{recipient_id:string;contract_id:string;organization_name:string}>(`
    select r.id as recipient_id,c.id as contract_id,o.name as organization_name
    from factact.service_recipients r
    join factact.organizations o on o.tenant_id=r.tenant_id and o.id=r.recipient_organization_id
      and o.status='ACTIVE'
    join factact.services s on s.tenant_id=r.tenant_id and s.id=r.service_id and s.status='ACTIVE'
    join factact.contract_profiles c on c.tenant_id=s.tenant_id and c.service_id=s.id
      and c.status='ACTIVE' and c.effective_from<=$4::timestamptz
      and (c.effective_to is null or c.effective_to>$4::timestamptz)
    where r.tenant_id=$1 and r.service_id=$2 and r.recipient_organization_id=$3
      and r.recipient_type='ORGANIZATION' and r.status='ACTIVE'
    order by c.version desc`,[tenantId,serviceId,organizationId,at]);
   let organizationName:string|null=null,selectedRecipient:string|null=null,selectedContract:string|null=null;
   for(const context of contexts){
    const exact=(await db.query(`select 1 from factact.scoped_actor_grants g
      where g.tenant_id=$1 and g.actor_operator_id=$2 and g.service_id=$3
        and g.contract_profile_id=$4 and g.scope_kind='SERVICE_RECIPIENT'
        and g.service_recipient_id=$5 and g.work_id is null
        and g.object_kind='REGISTRY' and 'READ'=any(g.operations)
        and g.status='ACTIVE' and g.effective_from<=$6::timestamptz
        and (g.effective_until is null or g.effective_until>$6::timestamptz) limit 1`,
      [tenantId,actorId,serviceId,context.contract_id,context.recipient_id,at])).rowCount===1;
    if(exact&&await this.authorizedInTransaction(db,actorId,{
     tenantId,serviceId,contractProfileId:context.contract_id,
     scope:{kind:'SERVICE_RECIPIENT',serviceRecipientId:context.recipient_id},
     objectKind:'REGISTRY',operation:'READ',
    },at)){organizationName=context.organization_name;selectedRecipient=context.recipient_id;
      selectedContract=context.contract_id;break;}
   }
   if(organizationName===null||selectedRecipient===null||selectedContract===null)return null;
   const {rows}=await db.query<{id:string;asset_tag:string;display_name:string;
    serial_number:string|null;device_status:'UNKNOWN'|'AVAILABLE'|'UNAVAILABLE'|'RETIRED';
    registry_revision:string;asset_verified_at:Date|null;status_verified_at:Date|null}>(`
    select d.id,d.asset_tag,d.display_name,d.serial_number,d.device_status,d.registry_revision,
      d.asset_verified_at,d.status_verified_at
    from factact.device_scoped_registry_read($1,$2,$3,$4,$5,$6,$7,$8,$9) d`,
    [tenantId,actorId,serviceId,selectedContract,selectedRecipient,organizationId,limit,
      cursor?.assetTag??null,cursor?.deviceId??null]);
   const last=rows.at(-1);
   return {organizationId,organizationName,items:rows.map(d=>({deviceId:d.id,
    assetTag:d.asset_tag,displayName:d.display_name,serialNumber:d.serial_number,
    operationalStatus:d.device_status,registryRevision:Number(d.registry_revision),
    assetTagVerifiedAt:d.asset_verified_at?.toISOString()??null,
    operationalStatusVerifiedAt:d.status_verified_at?.toISOString()??null,
    sourceState:d.asset_verified_at&&d.status_verified_at?'VERIFIED':
      d.asset_verified_at||d.status_verified_at?'PARTIALLY_VERIFIED':'SOURCE_BACKED_UNVERIFIED'})),
    nextCursor:rows.length===limit&&last?Buffer.from(JSON.stringify({
     assetTag:last.asset_tag,deviceId:last.id})).toString('base64url'):null};
  },true);
 }

 async authorized(actorId:string,target:ResolvedAccessTarget):Promise<boolean>{
  // The kernel is also a shape validator. Reject without querying a malformed scope.
  const at=this.clock.now();
  if(!target||!target.scope||!['SERVICE','SERVICE_RECIPIENT','WORK'].includes(target.scope.kind)||
     !Number.isFinite(Date.parse(at))||
     ![actorId,target.tenantId,target.serviceId,target.contractProfileId].every(id=>z.uuid().safeParse(id).success)||
     (target.scope.kind!=='SERVICE'&&!z.uuid().safeParse(target.scope.serviceRecipientId).success)||
     (target.scope.kind==='WORK'&&!z.uuid().safeParse(target.scope.workId).success))return false;
  return withTenant(this.pool,target.tenantId,db=>this.authorizedInTransaction(db,actorId,target,at),true);
 }

 /** Server-owned UPDATE transaction boundary, invoked only by validated
  * scoped SUPPORT application commands. Beneficiary, effective Grant and Actor
  * are resolved from the DB in the mutation/Audit transaction. Unauthorized
  * Work is never passed to the callback. */
 async scopedOwnerCandidates(tenantId:string,actorId:string,workId:string,limit:number,cursor:string|null):Promise<ScopedOwnerCandidates|null>{
  if(![tenantId,actorId,workId].every(id=>z.uuid().safeParse(id).success)||
   !Number.isInteger(limit)||limit<1||limit>20||(cursor&&!z.uuid().safeParse(cursor).success))return null;
  const at=this.clock.now();
  return withTenant(this.pool,tenantId,async db=>{
   const w=await this.authorizedSupportWork(db,tenantId,actorId,workId,at,'READ');
   if(!w||w.status==='COMPLETED'||!await this.authorizedSupportWork(db,tenantId,actorId,workId,at,'UPDATE')||
    !await this.authorizedSupportWork(db,tenantId,actorId,workId,at,'APPROVE'))return null;
   const current=await db.query<{id:string;name:string}>(`
    select o.id,o.display_name name from factact.work w
    join factact.operators o on o.tenant_id=w.tenant_id and o.id=w.work_owner_operator_id
    where w.tenant_id=$1 and w.id=$2`,[tenantId,workId]);
   const owner=current.rows[0];if(!owner)return null;
   const {rows}=await db.query<{id:string;name:string}>(`
    select o.id,o.display_name name from factact.operators o
    where o.tenant_id=$1 and o.status='ACTIVE' and o.id<>$2
      and ($7::uuid is null or o.id>$7)
      and not exists (
       select 1 from unnest(array['READ','UPDATE']::text[]) op
       where not exists(select 1 from factact.scoped_actor_grants g
        where g.tenant_id=o.tenant_id and g.actor_operator_id=o.id
        and g.service_id=$3 and g.contract_profile_id=$4 and g.object_kind='SUPPORT'
        and g.status='ACTIVE' and g.effective_from<=$6::timestamptz
        and (g.effective_until is null or g.effective_until>$6::timestamptz)
        and op=any(g.operations)
        and (g.scope_kind='SERVICE' or
         (g.service_recipient_id=$5 and (g.scope_kind='SERVICE_RECIPIENT' or (g.scope_kind='WORK' and g.work_id=$8)))))
      )
    order by o.id limit $9`,[tenantId,owner.id,w.service_id,w.contract_profile_id,w.confirmed_recipient_id,at,cursor,workId,limit+1]);
   const items:{id:string;name:string}[]=[];
   for(const row of rows.slice(0,limit)){
    if(await this.authorizedSupportWork(db,tenantId,row.id,workId,at,'READ')&&
     await this.authorizedSupportWork(db,tenantId,row.id,workId,at,'UPDATE'))items.push(row);
   }
   return {currentOwnerId:owner.id,currentOwnerName:owner.name,items,nextCursor:rows.length>limit?rows[limit-1]!.id:null};
  },true);
 }

 async runSupportOwnerTransfer<T>(tenantId:string,actorId:string,workId:string,newOwnerId:string,
  mutation:(context:ScopedSupportWorkUpdateContext & {transferOwner(previousOwnerId:string,revision:number,at:string):Promise<void>})=>Promise<T>):Promise<T|null>{
  if(![tenantId,actorId,workId,newOwnerId].every(id=>z.uuid().safeParse(id).success))return null;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   // Deterministic two-actor lock order prevents opposite-direction handoffs
   // from racing Grant revocation or each other.
   for(const id of [...new Set([actorId,newOwnerId])].sort())
    await db.query('select factact.lock_scoped_actor_authority($1::uuid,$2::uuid)',[tenantId,id]);
   const w=await this.authorizedSupportWork(db,tenantId,actorId,workId,at,'UPDATE',true);
   if(!w)return null;
   const allowed=async(time:string)=>
    !!await this.authorizedSupportWork(db,tenantId,actorId,workId,time,'UPDATE')&&
    !!await this.authorizedSupportWork(db,tenantId,actorId,workId,time,'APPROVE')&&
    !!await this.authorizedSupportWork(db,tenantId,newOwnerId,workId,time,'READ')&&
    !!await this.authorizedSupportWork(db,tenantId,newOwnerId,workId,time,'UPDATE');
   if(!await allowed(at))return null;
   const repo=new PgSupportRepository(db,tenantId);
   const deny=async():Promise<never>=>{throw Error('SCOPED_TRANSFER_PORT_DENIED');};
   const assertWork=(id:string)=>{if(id!==workId)throw Error('SCOPED_TRANSFER_TARGET_MISMATCH');};
   const audit:ScopedSupportWorkUpdateContext['audit']=async(eventType,metadata)=>repo.audit({
    id:randomUUID(),tenantId,aggregateType:'SUPPORT_EVENT',aggregateId:w.support_event_id,
    eventType,actorOperatorId:actorId,occurredAt:this.clock.now(),metadataJson:metadata});
   const response:SupportResponseRepository={
    core:{service:id=>{if(id!==w.service_id)throw Error('SCOPED_TRANSFER_TARGET_MISMATCH');return repo.core.service(id);},
     contract:id=>{if(id!==w.contract_profile_id)throw Error('SCOPED_TRANSFER_TARGET_MISMATCH');return repo.core.contract(id);}},
    work:id=>{assertWork(id);return repo.work(id,true);},
    event:id=>{if(id!==w.support_event_id)throw Error('SCOPED_TRANSFER_TARGET_MISMATCH');return repo.event(id);},
    lifecycleEvents:id=>{assertWork(id);return repo.lifecycleEvents(id);},
    records:deny,followUps:deny,closeDecisions:deny,insertRecord:deny,insertFollowUp:deny,insertCloseDecision:deny,verificationItems:deny,progress:deny,
    insertLifecycleEvent:row=>{
     assertWork(row.workId);
     if(row.kind!=='OWNER_TRANSFERRED'||row.tenantId!==tenantId||row.recordedByOperatorId!==actorId||
       row.commandPayload.newOwnerId!==newOwnerId)throw Error('SCOPED_TRANSFER_PORT_DENIED');
     return repo.insertLifecycleEvent(row);
    },
    audit:row=>{
     if(row.aggregateId!==w.support_event_id||row.actorOperatorId!==actorId||row.tenantId!==tenantId||
      row.aggregateType!=='SUPPORT_EVENT'||row.eventType!=='SUPPORT_OWNER_TRANSFERRED')throw Error('SCOPED_TRANSFER_PORT_DENIED');
     return audit(row.eventType,row.metadataJson);
    }
   };
   const result=await mutation({work:()=>repo.work(workId,true),progress:deny,audit:deny,response,
    transferOwner:async(previousOwnerId,revision,time)=>{
     const updated=await db.query(`update factact.work set work_owner_operator_id=$2,
       next_action_owner_operator_id=case when next_action_owner_operator_id=$3 then $2 else next_action_owner_operator_id end,
       lifecycle_revision=$4,updated_at=$5
       where id=$1 and tenant_id=$6 and work_owner_operator_id=$3 and lifecycle_revision=$4-1
       and lane='SUPPORT' and status<>'COMPLETED'`,[workId,newOwnerId,previousOwnerId,revision,time,tenantId]);
     if(updated.rowCount!==1)throw Error('SCOPED_TRANSFER_STALE');
    }});
   if(!await allowed(this.clock.now()))throw Error('SCOPED_TRANSFER_AUTHORITY_CHANGED');
   return result;
  });
 }

 async runSupportWorkUpdate<T>(tenantId:string,actorId:string,workId:string,
  mutation:(work:ScopedSupportWorkUpdateContext)=>Promise<T>,mode:'RESPONSE'|'CLOSE'|'REOPEN'|'ESCALATION'='RESPONSE'):Promise<T|null>{
  if(![tenantId,actorId,workId].every(id=>z.uuid().safeParse(id).success))return null;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   // Mandatory first lock: Grant INSERT/UPDATE/DELETE and Actor deactivation
   // acquire the identical actor-keyed transaction lock in DB triggers.
   // A revoke cannot commit between authorization and this Work's COMMIT.
   // This does not grant factact_runtime UPDATE rights on privileged tables.
   await db.query('select factact.lock_scoped_actor_authority($1::uuid,$2::uuid)',
    [tenantId,actorId]);
   const work=await this.authorizedSupportWork(db,tenantId,actorId,workId,at,'UPDATE',true);
   if(!work)return null;
   // Explicit approval is independent of ordinary UPDATE. Revalidate both
   // against the same confirmed beneficiary under the existing actor lock.
   if((mode==='CLOSE'||mode==='REOPEN')&&!await this.authorizedSupportWork(db,tenantId,actorId,workId,at,'APPROVE'))return null;
   const repository=new PgSupportRepository(db,tenantId);
   const assertWork=(id:string)=>{
    if(id!==workId)throw Error('SCOPED_UPDATE_TARGET_MISMATCH');
   };
   const assertEvent=(id:string)=>{
    if(id!==work.support_event_id)throw Error('SCOPED_UPDATE_TARGET_MISMATCH');
   };
   const assertRecord=(row:{tenantId:string;workId:string;recordedByOperatorId:string})=>{
    assertWork(row.workId);
    if(row.tenantId!==tenantId||row.recordedByOperatorId!==actorId)
     throw Error('SCOPED_UPDATE_ACTOR_MISMATCH');
   };
   const progress=async(updated:SupportWork)=>{
    assertWork(updated.id);
    if(updated.tenantId!==tenantId||
       updated.serviceId!==work.service_id||updated.contractProfileId!==work.contract_profile_id||
       updated.supportEventId!==work.support_event_id)
     throw Error('SCOPED_UPDATE_TARGET_MISMATCH');
    await repository.progress(updated);
   };
   const audit:ScopedSupportWorkUpdateContext['audit']=async(eventType,metadata)=>repository.audit({
    id:randomUUID(),tenantId,aggregateType:'SUPPORT_EVENT',aggregateId:work.support_event_id,
    eventType,actorOperatorId:actorId,occurredAt:this.clock.now(),metadataJson:metadata,
   });
   const response:SupportResponseRepository={
    core:{
     service:id=>{if(id!==work.service_id)throw Error('SCOPED_UPDATE_TARGET_MISMATCH');return repository.core.service(id);},
     contract:id=>{if(id!==work.contract_profile_id)throw Error('SCOPED_UPDATE_TARGET_MISMATCH');return repository.core.contract(id);},
    },
    work:(id)=>{assertWork(id);return repository.work(workId,true);},
    event:id=>{assertEvent(id);return repository.event(work.support_event_id);},
    records:id=>{assertWork(id);return repository.records(workId);},
    lifecycleEvents:id=>{assertWork(id);return repository.lifecycleEvents(workId);},
    followUps:id=>{assertWork(id);return repository.followUps(workId);},
    closeDecisions:id=>{assertWork(id);return repository.closeDecisions(workId);},
    insertRecord:row=>{
     assertRecord(row);
     if(mode==='ESCALATION'||(row.kind!=='RESPONSE'&&row.kind!=='RESPONSE_CORRECTION'))
      throw Error('SCOPED_UPDATE_RECORD_KIND_MISMATCH');
     return repository.insertRecord(row);
    },
    insertLifecycleEvent:row=>{
     assertRecord(row);
     if(mode==='ESCALATION'?!['ESCALATION_REQUESTED','ESCALATION_RESULT_RECORDED'].includes(row.kind):row.kind!==(mode==='REOPEN'?'REOPENED':'RESPONSE_RECORDED'))throw Error('SCOPED_UPDATE_LIFECYCLE_KIND_MISMATCH');
     return repository.insertLifecycleEvent(row);
    },
    insertFollowUp:row=>{
     assertRecord(row);
     if(mode==='ESCALATION'||row.kind!==(mode==='CLOSE'?'CLEARED':'SET'))throw Error('SCOPED_UPDATE_FOLLOW_UP_KIND_MISMATCH');
     return repository.insertFollowUp(row);
    },
    insertCloseDecision:async row=>{
     if(mode!=='CLOSE')throw Error('SCOPED_CLOSE_NOT_AUTHORIZED');
     assertWork(row.workId);
     if(row.tenantId!==tenantId||row.decidedByOperatorId!==actorId)throw Error('SCOPED_UPDATE_ACTOR_MISMATCH');
     await repository.insertCloseDecision(row);
    },
    verificationItems:async id=>{
     if(mode!=='CLOSE')throw Error('SCOPED_CLOSE_NOT_AUTHORIZED');
     assertWork(id);return repository.verificationItems(id);
    },
    progress,
    audit:row=>{
     if(row.tenantId!==tenantId||row.aggregateType!=='SUPPORT_EVENT'||
        row.aggregateId!==work.support_event_id||row.actorOperatorId!==actorId)
      throw Error('SCOPED_UPDATE_ACTOR_MISMATCH');
     return audit(row.eventType,row.metadataJson);
    },
   };
   const context:ScopedSupportWorkUpdateContext={
    work:()=>repository.work(workId,true),
    progress,audit,response,
   };
   const result=await mutation(context);
   // Still re-check time-bound eligibility before commit. The actor-keyed
   // transaction lock closes the Grant/Actor status change-to-COMMIT race.
   if(!await this.authorizedSupportWork(db,tenantId,actorId,workId,this.clock.now(),'UPDATE')||
      ((mode==='CLOSE'||mode==='REOPEN')&&!await this.authorizedSupportWork(db,tenantId,actorId,workId,this.clock.now(),'APPROVE')))
    throw Error('SCOPED_UPDATE_AUTHORITY_CHANGED');
   return result;
  });
 }

 /**
  * Resolve the Work and
  * latest confirmed beneficiary from the database, then authorize and project
  * inside the SAME repeatable-read tenant transaction. Never accept client-
  * supplied Service/Contract/Recipient/Grant context for this lookup.
  */
 /**
  * Entry point for the existing service-first SUPPORT intake.
  * Only an explicitly delegated SERVICE-level SUPPORT CREATE grant makes a
  * Service visible. No Organization, Person or Work data are projected here.
  * REGISTRY reads remain a separate independent gate in subsequent slices.
  */
 /** The only SCOPED intake write entry. Existing SUPPORT Commands produce the
  * Event, Observation, Human Evaluation, optional Work and Audit. Rejected
  * actors never receive a Repository nor observe customer rows. */
 async runSupportIntake<T>(tenantId:string,actorId:string,serviceId:string,
  mutation:(repository:PgSupportRepository)=>Promise<T>,webReceiptId?:string):Promise<T|null>{
  if(![tenantId,actorId,serviceId].every(id=>z.uuid().safeParse(id).success))return null;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   // Grant issue/revocation and Actor deactivation share this lock.
   await db.query('select factact.lock_scoped_actor_authority($1::uuid,$2::uuid)',
    [tenantId,actorId]);
   if(!await this.scopedCanCreateService(db,tenantId,actorId,serviceId,at))return null;
   if(webReceiptId&&
      !await this.scopedCanCreateService(
       db,tenantId,actorId,serviceId,this.clock.now(),'READ'
      ))return null;

   const result=await mutation(new PgSupportRepository(db,tenantId,async name=>{
    // Same independent SERVICE REGISTRY READ boundary as member search.
    // A hidden or non-enrolled Organization never changes reception behavior.
    const current=this.clock.now();
    const {rows}=await db.query<{contract_id:string}>(`
     select c.id as contract_id from factact.services s
     join factact.contract_profiles c on c.tenant_id=s.tenant_id and c.service_id=s.id
      and c.status='ACTIVE' and c.effective_from<=$3::timestamptz
      and (c.effective_to is null or c.effective_to>$3::timestamptz)
     where s.tenant_id=$1 and s.id=$2 and s.status='ACTIVE'`,[tenantId,serviceId,current]);
    if(rows.length!==1||!await this.authorizedInTransaction(db,actorId,{
     tenantId,serviceId,contractProfileId:rows[0]!.contract_id,scope:{kind:'SERVICE'},
     objectKind:'REGISTRY',operation:'READ',
    },current))return false;
    const candidates=await this.organizationContactCandidates(db,serviceId,name,'');
    return candidates.items.some(item=>item.nameEvidence==='EXACT');
   }));

   if(webReceiptId&&
      !await this.scopedCanCreateService(
       db,tenantId,actorId,serviceId,this.clock.now(),'READ'
      ))throw Error('SCOPED_WEB_RECEIPT_AUTHORITY_CHANGED');
   if(!await this.scopedCanCreateService(db,tenantId,actorId,serviceId,this.clock.now()))
    throw Error('SCOPED_INTAKE_AUTHORITY_CHANGED');
   return result;
  });
 }

 private async scopedCanCreateService(db:PoolClient,tenantId:string,actorId:string,
  serviceId:string,at:string,operation:'CREATE'|'READ'='CREATE'):Promise<boolean>{
  const {rows}=await db.query<{contract_id:string}>(`
   select c.id as contract_id from factact.services s
   join factact.tenants t on t.id=s.tenant_id and t.status='ACTIVE'
   join factact.operators a on a.tenant_id=s.tenant_id
      and a.id=$1 and a.status='ACTIVE' and a.read_authority_mode='SCOPED'
   join factact.contract_profiles c on c.tenant_id=s.tenant_id
      and c.service_id=s.id and c.status='ACTIVE'
      and c.effective_from<=$3::timestamptz
      and (c.effective_to is null or c.effective_to>$3::timestamptz)
      and c.configuration_json->'support'->>'enabled'='true'
   where s.id=$2 and s.status='ACTIVE'`,[actorId,serviceId,at]);
  if(rows.length!==1)return false;
  return this.authorizedInTransaction(db,actorId,{
   tenantId,serviceId,contractProfileId:rows[0]!.contract_id,
   scope:{kind:'SERVICE'},objectKind:'SUPPORT',operation,
  },at);
 }

 /** Reuse the common SUPPORT command for an EXISTING Person, but only
  * after resolving one active recipient company under the selected Service
  * and independent recipient-scoped REGISTRY READ. Caller status is not proof
  * of entitlement or a verified Fact; beneficiary remains a Human decision. */
 async runSupportExistingCallerIntake<T>(tenantId:string,actorId:string,
  serviceId:string,personId:string,
  mutation:(repository:PgSupportRepository)=>Promise<T>,webReceiptId?:string):Promise<T|null>{
  if(![tenantId,actorId,serviceId,personId].every(id=>z.uuid().safeParse(id).success))
   return null;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   await db.query('select factact.lock_scoped_actor_authority($1::uuid,$2::uuid)',
    [tenantId,actorId]);
   if(!await this.scopedCanCreateService(db,tenantId,actorId,serviceId,at))
    return null;
   const {rows}=await db.query<{service_recipient_id:string;contract_profile_id:string}>(`
    select recipient.id as service_recipient_id,c.id as contract_profile_id
    from factact.people p
    join factact.organizations org on org.tenant_id=p.tenant_id
      and org.id=p.organization_id and org.status='ACTIVE'
    join factact.service_recipients recipient on recipient.tenant_id=org.tenant_id
      and recipient.service_id=$2 and recipient.recipient_organization_id=org.id
      and recipient.recipient_type='ORGANIZATION' and recipient.status='ACTIVE'
    join factact.contract_profiles c on c.tenant_id=recipient.tenant_id
      and c.service_id=recipient.service_id and c.status='ACTIVE'
      and c.effective_from<=$4::timestamptz
      and (c.effective_to is null or c.effective_to>$4::timestamptz)
    where p.tenant_id=$1 and p.id=$3`,[tenantId,serviceId,personId,at]);
   if(rows.length!==1)return null;
   const target:ResolvedAccessTarget={
    tenantId,serviceId,contractProfileId:rows[0]!.contract_profile_id,
    scope:{kind:'SERVICE_RECIPIENT',
     serviceRecipientId:rows[0]!.service_recipient_id},
    objectKind:'REGISTRY',operation:'READ',
   };
   if(!await this.authorizedInTransaction(db,actorId,target,at))return null;
   if(webReceiptId&&
      !await this.scopedCanCreateService(
       db,tenantId,actorId,serviceId,this.clock.now(),'READ'
      ))return null;

   const result=await mutation(new PgSupportRepository(db,tenantId));

   if(webReceiptId&&
      !await this.scopedCanCreateService(
       db,tenantId,actorId,serviceId,this.clock.now(),'READ'
      ))throw Error('SCOPED_WEB_RECEIPT_AUTHORITY_CHANGED');
   // Restricted factact_runtime can SELECT but must not acquire blanket
   // UPDATE privileges just to lock Registry rows. Re-read the exact Person
   // -> Organization -> Recipient relation before commit (READ COMMITTED).
   const relation=await db.query(`
    select 1 from factact.people p
    join factact.organizations org on org.tenant_id=p.tenant_id
      and org.id=p.organization_id and org.status='ACTIVE'
    join factact.service_recipients recipient on recipient.tenant_id=org.tenant_id
      and recipient.id=$4 and recipient.service_id=$3
      and recipient.recipient_organization_id=org.id
      and recipient.recipient_type='ORGANIZATION' and recipient.status='ACTIVE'
    where p.tenant_id=$1 and p.id=$2`,
    [tenantId,personId,serviceId,rows[0]!.service_recipient_id]);
   if(relation.rowCount!==1||
      !await this.scopedCanCreateService(db,tenantId,actorId,serviceId,this.clock.now())||
      !await this.authorizedInTransaction(db,actorId,target,this.clock.now()))
    throw Error('SCOPED_EXISTING_CALLER_AUTHORITY_CHANGED');
   return result;
  });
 }

 /** Existing Organization selection and same-company name check require independent REGISTRY READ. */
 async runSupportNewCallerInOrganization<T>(tenantId:string,actorId:string,
  serviceId:string,organizationId:string,
  mutation:(repository:PgSupportRepository)=>Promise<T>,webReceiptId?:string):Promise<T|null>{
  if(![tenantId,actorId,serviceId,organizationId].every(id=>z.uuid().safeParse(id).success))
   return null;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   await db.query('select factact.lock_scoped_actor_authority($1::uuid,$2::uuid)',
    [tenantId,actorId]);
   if(!await this.scopedCanCreateService(db,tenantId,actorId,serviceId,at))
    return null;
   const {rows}=await db.query<{service_recipient_id:string;contract_profile_id:string}>(`
    select recipient.id as service_recipient_id,c.id as contract_profile_id
    from factact.organizations org
    join factact.service_recipients recipient on recipient.tenant_id=org.tenant_id
      and recipient.service_id=$2 and recipient.recipient_organization_id=org.id
      and recipient.recipient_type='ORGANIZATION' and recipient.status='ACTIVE'
    join factact.contract_profiles c on c.tenant_id=recipient.tenant_id
      and c.service_id=recipient.service_id and c.status='ACTIVE'
      and c.effective_from<=$4::timestamptz
      and (c.effective_to is null or c.effective_to>$4::timestamptz)
    where org.tenant_id=$1 and org.id=$3 and org.status='ACTIVE'`,[tenantId,serviceId,organizationId,at]);
   if(rows.length!==1)return null;
   const target:ResolvedAccessTarget={
    tenantId,serviceId,contractProfileId:rows[0]!.contract_profile_id,
    scope:{kind:'SERVICE_RECIPIENT',
     serviceRecipientId:rows[0]!.service_recipient_id},
    objectKind:'REGISTRY',operation:'READ',
   };
   if(!await this.authorizedInTransaction(db,actorId,target,at))return null;
   if(webReceiptId&&
      !await this.scopedCanCreateService(
       db,tenantId,actorId,serviceId,this.clock.now(),'READ'
      ))return null;

   const result=await mutation(new PgSupportRepository(db,tenantId));

   if(webReceiptId&&
      !await this.scopedCanCreateService(
       db,tenantId,actorId,serviceId,this.clock.now(),'READ'
      ))throw Error('SCOPED_WEB_RECEIPT_AUTHORITY_CHANGED');
   // Recheck the exact authorized Organization Recipient before commit.
   const relation=await db.query(`
    select 1 from factact.organizations org
    join factact.service_recipients recipient on recipient.tenant_id=org.tenant_id
      and recipient.id=$4 and recipient.service_id=$3
      and recipient.recipient_organization_id=org.id
      and recipient.recipient_type='ORGANIZATION' and recipient.status='ACTIVE'
    where org.tenant_id=$1 and org.id=$2 and org.status='ACTIVE'`,
    [tenantId,organizationId,serviceId,rows[0]!.service_recipient_id]);
   if(relation.rowCount!==1||
      !await this.scopedCanCreateService(db,tenantId,actorId,serviceId,this.clock.now())||
      !await this.authorizedInTransaction(db,actorId,target,this.clock.now()))
    throw Error('SCOPED_NEW_CALLER_ORG_AUTHORITY_CHANGED');
   return result;
  });
 }

 /** The own receipt is distinct from a tenant-wide SUPPORT detail.
  * The caller's recorded affiliation is shown only to its receiving
  * Actor. The selected beneficiary is not populated automatically. */
 async scopedPendingReceipts(tenantId:string,actorId:string,serviceId:string,limit:number,
  cursor:{createdAt:string;eventId:string}|null):Promise<ScopedPendingReceiptPage>{
  const empty={items:[],nextCursor:null};
  if(![tenantId,actorId,serviceId].every(id=>z.uuid().safeParse(id).success)||
    !Number.isInteger(limit)||limit<1||limit>20||
    (cursor&&(!z.uuid().safeParse(cursor.eventId).success||!Number.isFinite(Date.parse(cursor.createdAt)))))return empty;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return empty;
  return withTenant(this.pool,tenantId,async db=>{
   if(!await this.scopedCanCreateService(db,tenantId,actorId,serviceId,at))return empty;
   const {rows}=await db.query<{event_id:string;work_id:string|null;created_at:Date;caller_name:string;organization_name:string;symptom:string;contract_profile_id:string}>(`
    select e.id event_id,w.id work_id,e.created_at,e.contract_profile_id,p.display_name caller_name,o.name organization_name,obs.content_text symptom
    from factact.support_events e
    join factact.contract_profiles c on c.tenant_id=e.tenant_id and c.id=e.contract_profile_id
      and c.service_id=e.service_id and c.status='ACTIVE' and c.effective_from<=$4::timestamptz
      and (c.effective_to is null or c.effective_to>$4::timestamptz)
    join factact.service_recipients sr on sr.tenant_id=e.tenant_id and sr.id=e.service_recipient_id
      and sr.service_id=e.service_id and sr.recipient_type='PERSON'
    join factact.people p on p.tenant_id=sr.tenant_id and p.id=sr.recipient_id
    join factact.organizations o on o.tenant_id=p.tenant_id and o.id=p.organization_id and o.status='ACTIVE'
    join factact.recipient_observations obs on obs.tenant_id=e.tenant_id and obs.support_event_id=e.id
    left join factact.work w on w.tenant_id=e.tenant_id and w.support_event_id=e.id
      and w.service_id=e.service_id and w.contract_profile_id=e.contract_profile_id and w.lane='SUPPORT'
    where e.tenant_id=$1 and e.created_by_operator_id=$2 and e.service_id=$3
      and e.caller_input_snapshot->>'kind' in ('NEW','EXISTING')
      and (not exists(select 1 from factact.requirement_evaluations ev
        where ev.tenant_id=e.tenant_id and ev.support_event_id=e.id)
        or (w.id is not null and w.status<>'COMPLETED'
          and not exists(select 1 from factact.support_event_beneficiary_decisions d
            where d.tenant_id=e.tenant_id and d.support_event_id=e.id)))
      and ($5::timestamptz is null or (e.created_at,e.id)<($5::timestamptz,$6::uuid))
    order by e.created_at desc,e.id desc limit $7`,
    [tenantId,actorId,serviceId,at,cursor?.createdAt??null,cursor?.eventId??null,limit+1]);
   const items:ScopedPendingReceipt[]=[];
   for(const row of rows.slice(0,limit)){
    const canStart=await this.authorizedInTransaction(db,actorId,{
      tenantId,serviceId,contractProfileId:row.contract_profile_id,scope:{kind:'SERVICE'},objectKind:'SUPPORT',operation:'UPDATE'
    },at);
    items.push({eventId:row.event_id,workId:row.work_id,createdAt:row.created_at.toISOString(),callerName:row.caller_name,organizationName:row.organization_name,symptom:row.symptom,canStart});
   }
   const last=items.at(-1);
   return {items,nextCursor:rows.length>limit&&last?Buffer.from(JSON.stringify({createdAt:last.createdAt,eventId:last.eventId})).toString('base64url'):null};
  },true);
 }

 async scopedIntakeReceipt(tenantId:string,actorId:string,serviceId:string,
  eventId:string):Promise<ScopedIntakeReceipt|null>{
  if(![tenantId,actorId,serviceId,eventId].every(id=>z.uuid().safeParse(id).success))return null;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   if(!await this.scopedCanCreateService(db,tenantId,actorId,serviceId,at))return null;
   const receipt=await this.ownIntake(db,tenantId,actorId,serviceId,eventId,at);
   if(!receipt)return null;
   const canConfirm=await this.authorizedInTransaction(db,actorId,{
    tenantId,serviceId,contractProfileId:receipt.contractProfileId,
    scope:{kind:'SERVICE'},objectKind:'SUPPORT',operation:'UPDATE',
   },at);
   return {eventId:receipt.eventId,serviceId,workId:receipt.workId,
    callerOrganizationId:receipt.callerOrganizationId,
    callerOrganizationName:receipt.callerOrganizationName,
    beneficiaryRevision:receipt.beneficiaryRevision,
    beneficiaryKind:receipt.beneficiaryKind,canConfirm};
  },true);
 }

 private async ownIntake(db:PoolClient,tenantId:string,actorId:string,
  serviceId:string,eventId:string,at:string):Promise<{
   eventId:string;contractProfileId:string;callerOrganizationId:string;
   callerOrganizationName:string;beneficiaryRevision:number;
   beneficiaryKind:'CONFIRMED'|'CLEARED'|null;workId:string|null;
  }|null>{
  const {rows}=await db.query<{
   event_id:string;contract_profile_id:string;
   caller_organization_id:string;caller_organization_name:string;
   beneficiary_revision:number;beneficiary_kind:'CONFIRMED'|'CLEARED'|null;
   work_id:string|null;
  }>(`
   select e.id as event_id,e.contract_profile_id,
    org.id as caller_organization_id,org.name as caller_organization_name,
    coalesce(latest.revision,0)::integer as beneficiary_revision,
    latest.kind as beneficiary_kind,w.id as work_id
   from factact.support_events e
   join factact.contract_profiles c on c.tenant_id=e.tenant_id
     and c.id=e.contract_profile_id and c.service_id=e.service_id
     and c.status='ACTIVE' and c.effective_from<=$5::timestamptz
     and (c.effective_to is null or c.effective_to>$5::timestamptz)
   join factact.service_recipients caller on caller.tenant_id=e.tenant_id
     and caller.id=e.service_recipient_id and caller.recipient_type='PERSON'
   join factact.people person on person.tenant_id=caller.tenant_id
     and person.id=caller.recipient_id
   join factact.organizations org on org.tenant_id=person.tenant_id
     and org.id=person.organization_id and org.status='ACTIVE'
   left join factact.work w on w.tenant_id=e.tenant_id
     and w.support_event_id=e.id and w.lane='SUPPORT'
   left join lateral (
    select d.kind,d.revision
    from factact.support_event_beneficiary_decisions d
    where d.tenant_id=e.tenant_id and d.support_event_id=e.id
    order by d.revision desc limit 1
   ) latest on true
   where e.tenant_id=$1 and e.created_by_operator_id=$2
     and e.service_id=$3 and e.id=$4
     and e.caller_input_snapshot->>'kind' in ('NEW','EXISTING')`,
   [tenantId,actorId,serviceId,eventId,at]);
  const row=rows[0];
  if(!row)return null;
  return {eventId:row.event_id,contractProfileId:row.contract_profile_id,
   callerOrganizationId:row.caller_organization_id,
   callerOrganizationName:row.caller_organization_name,
   beneficiaryRevision:row.beneficiary_revision,
   beneficiaryKind:row.beneficiary_kind,workId:row.work_id};
 }

 /** All beneficiary changes are human-triggered, serialized with the Actor
  * grant lock and Event row lock used by the existing SupportCommands. */
 async runSupportReceivedEvaluation<T>(tenantId:string,actorId:string,serviceId:string,eventId:string,
  mutation:(repository:PgSupportRepository)=>Promise<T>):Promise<T|null>{
  if(![tenantId,actorId,serviceId,eventId].every(id=>z.uuid().safeParse(id).success))return null;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   await db.query('select factact.lock_scoped_actor_authority($1::uuid,$2::uuid)',[tenantId,actorId]);
   if(!await this.scopedCanCreateService(db,tenantId,actorId,serviceId,at))return null;
   const own=await this.ownIntake(db,tenantId,actorId,serviceId,eventId,at);
   if(!own)return null;
   const target:ResolvedAccessTarget={tenantId,serviceId,contractProfileId:own.contractProfileId,
    scope:{kind:'SERVICE'},objectKind:'SUPPORT',operation:'UPDATE'};
   if(!await this.authorizedInTransaction(db,actorId,target,at))return null;
   const result=await mutation(new PgSupportRepository(db,tenantId));
   const current=this.clock.now();
   if(!await this.scopedCanCreateService(db,tenantId,actorId,serviceId,current)||
      !await this.ownIntake(db,tenantId,actorId,serviceId,eventId,current)||
      !await this.authorizedInTransaction(db,actorId,target,current))
    throw Error('SCOPED_RECEIVED_EVALUATION_AUTHORITY_CHANGED');
   return result;
  });
 }

 async runSupportIntakeBeneficiary<T>(tenantId:string,actorId:string,serviceId:string,
  eventId:string,organizationId:string,
  mutation:(repository:PgSupportRepository)=>Promise<T>):Promise<T|null>{
  if(![tenantId,actorId,serviceId,eventId,organizationId]
    .every(id=>z.uuid().safeParse(id).success))return null;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   await db.query('select factact.lock_scoped_actor_authority($1::uuid,$2::uuid)',
    [tenantId,actorId]);
   if(!await this.scopedCanCreateService(db,tenantId,actorId,serviceId,at))return null;
   const own=await this.ownIntake(db,tenantId,actorId,serviceId,eventId,at);
   if(!own)return null;
   const mayUpdate=await this.authorizedInTransaction(db,actorId,{
    tenantId,serviceId,contractProfileId:own.contractProfileId,
    scope:{kind:'SERVICE'},objectKind:'SUPPORT',operation:'UPDATE',
   },at);
   if(!mayUpdate)return null;
   const ownAffiliation=organizationId===own.callerOrganizationId;
   if(!ownAffiliation){
    const registry=await this.authorizedInTransaction(db,actorId,{
     tenantId,serviceId,contractProfileId:own.contractProfileId,
     scope:{kind:'SERVICE'},objectKind:'REGISTRY',operation:'READ',
    },at);
    if(!registry)return null;
    const target=await db.query(`
      select 1 from factact.service_recipients recipient
      join factact.organizations org on org.tenant_id=recipient.tenant_id
        and org.id=recipient.recipient_organization_id
        and org.status='ACTIVE'
      where recipient.tenant_id=$1 and recipient.service_id=$2
        and recipient.recipient_type='ORGANIZATION'
        and recipient.status='ACTIVE'
        and recipient.recipient_organization_id=$3`,
     [tenantId,serviceId,organizationId]);
    if(!target.rowCount)return null;
   }
   const result=await mutation(new PgSupportRepository(db,tenantId));
   const current=this.clock.now();
   if(!await this.scopedCanCreateService(db,tenantId,actorId,serviceId,current)||
     !await this.authorizedInTransaction(db,actorId,{
      tenantId,serviceId,contractProfileId:own.contractProfileId,
      scope:{kind:'SERVICE'},objectKind:'SUPPORT',operation:'UPDATE',
     },current)||
     (!ownAffiliation&&!await this.authorizedInTransaction(db,actorId,{
      tenantId,serviceId,contractProfileId:own.contractProfileId,
      scope:{kind:'SERVICE'},objectKind:'REGISTRY',operation:'READ',
     },current)))
    throw Error('SCOPED_BENEFICIARY_AUTHORITY_CHANGED');
   return result;
  });
 }

 async scopedIntakeServices(tenantId:string,actorId:string,limit:number,
  cursor:ScopedIntakeServiceCursor|null):Promise<ScopedIntakeServicePage>{
  if(![tenantId,actorId].every(id=>z.uuid().safeParse(id).success)||
    !Number.isInteger(limit)||limit<1||limit>20||
    (cursor&&(!z.uuid().safeParse(cursor.id).success||!cursor.name||
      cursor.name.length>200)))return {items:[],nextCursor:null};
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return {items:[],nextCursor:null};
  return withTenant(this.pool,tenantId,async db=>{
   // Filter authorization before LIMIT. Never page a tenant-wide service list
   // and then hide unauthorized rows or return tenant-level total counts.
   const {rows}=await db.query<{id:string;name:string}>(`
    select s.id,s.name from factact.services s
    join factact.tenants t on t.id=s.tenant_id and t.status='ACTIVE'
    join factact.operators a on a.tenant_id=s.tenant_id
      and a.id=$1 and a.status='ACTIVE' and a.read_authority_mode='SCOPED'
    join factact.contract_profiles c on c.tenant_id=s.tenant_id
      and c.service_id=s.id and c.status='ACTIVE'
      and c.effective_from<=$2::timestamptz
      and (c.effective_to is null or c.effective_to>$2::timestamptz)
      and c.configuration_json->'support'->>'enabled'='true'
    where s.status='ACTIVE'
      and (select count(*) from factact.contract_profiles only_current
       where only_current.tenant_id=s.tenant_id and only_current.service_id=s.id
        and only_current.status='ACTIVE'
        and only_current.effective_from<=$2::timestamptz
        and (only_current.effective_to is null or only_current.effective_to>$2::timestamptz))=1
      and exists (
        select 1 from factact.scoped_actor_grants g
        where g.tenant_id=s.tenant_id
          and g.actor_operator_id=a.id and g.service_id=s.id
          and g.contract_profile_id=c.id and g.scope_kind='SERVICE'
          and g.object_kind='SUPPORT' and 'CREATE'=any(g.operations)
          and g.status='ACTIVE' and g.effective_from<=$2::timestamptz
          and (g.effective_until is null or g.effective_until>$2::timestamptz))
      and ($3::text is null or (s.name,s.id)>($3::text,$4::uuid))
    order by s.name,s.id limit $5`,
    [actorId,at,cursor?.name??null,cursor?.id??null,limit+1]);
   const items=rows.slice(0,limit);
   const last=items.at(-1);
   return {items,nextCursor:rows.length>limit&&last?
    {name:last.name,id:last.id}:null};
  },true);
 }

 /** Service navigation is not an authorization to receive or read a Work. */
 async scopedSupportServiceContexts(tenantId:string,actorId:string,limit:number,
  cursor:ScopedIntakeServiceCursor|null):Promise<ScopedSupportServiceContextPage>{
  if(![tenantId,actorId].every(id=>z.uuid().safeParse(id).success)||
    !Number.isInteger(limit)||limit<1||limit>20||
    (cursor&&(!z.uuid().safeParse(cursor.id).success||!cursor.name||
      cursor.name.length>200)))return {items:[],nextCursor:null};
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return {items:[],nextCursor:null};
  return withTenant(this.pool,tenantId,async db=>{
   // Navigation candidates only: independent READ and CREATE grants. Never page a tenant-wide service list
   // and then hide unauthorized rows or return tenant-level total counts.
   const {rows}=await db.query<ScopedSupportServiceContext>(`
    select s.id,s.name,exists (
        select 1 from factact.scoped_actor_grants g
        where g.tenant_id=s.tenant_id
          and g.actor_operator_id=a.id and g.service_id=s.id
          and g.contract_profile_id=c.id and g.scope_kind='SERVICE'
          and g.object_kind='SUPPORT' and 'CREATE'=any(g.operations)
          and g.status='ACTIVE' and g.effective_from<=$2::timestamptz
          and (g.effective_until is null or g.effective_until>$2::timestamptz)) as "canReceive" from factact.services s
    join factact.tenants t on t.id=s.tenant_id and t.status='ACTIVE'
    join factact.operators a on a.tenant_id=s.tenant_id
      and a.id=$1 and a.status='ACTIVE' and a.read_authority_mode='SCOPED'
    join factact.contract_profiles c on c.tenant_id=s.tenant_id
      and c.service_id=s.id and c.status='ACTIVE'
      and c.effective_from<=$2::timestamptz
      and (c.effective_to is null or c.effective_to>$2::timestamptz)
      and c.configuration_json->'support'->>'enabled'='true'
    where s.status='ACTIVE'
      and (select count(*) from factact.contract_profiles only_current
       where only_current.tenant_id=s.tenant_id and only_current.service_id=s.id
        and only_current.status='ACTIVE'
        and only_current.effective_from<=$2::timestamptz
        and (only_current.effective_to is null or only_current.effective_to>$2::timestamptz))=1
      and (exists (
        select 1 from factact.scoped_actor_grants g
        where g.tenant_id=s.tenant_id
          and g.actor_operator_id=a.id and g.service_id=s.id
          and g.contract_profile_id=c.id and g.scope_kind='SERVICE'
          and g.object_kind='SUPPORT' and 'CREATE'=any(g.operations)
          and g.status='ACTIVE' and g.effective_from<=$2::timestamptz
          and (g.effective_until is null or g.effective_until>$2::timestamptz)) or exists (
        select 1 from factact.scoped_actor_grants g
        where g.tenant_id=s.tenant_id and g.actor_operator_id=a.id
          and g.service_id=s.id and g.contract_profile_id=c.id
          and g.object_kind='SUPPORT' and 'READ'=any(g.operations)
          and g.status='ACTIVE' and g.effective_from<=$2::timestamptz
          and (g.effective_until is null or g.effective_until>$2::timestamptz)
          and (g.scope_kind='SERVICE'
           or exists(select 1 from factact.service_recipients sr
             join factact.organizations org on org.tenant_id=sr.tenant_id
               and org.id=sr.recipient_organization_id and org.status='ACTIVE'
             where sr.tenant_id=g.tenant_id and sr.service_id=g.service_id
               and sr.id=g.service_recipient_id and sr.status='ACTIVE'
               and sr.recipient_type='ORGANIZATION'
               and (g.scope_kind='SERVICE_RECIPIENT'
                 or (g.scope_kind='WORK' and exists(select 1 from factact.work w
                   join lateral (select d.kind,d.service_recipient_id
                    from factact.support_event_beneficiary_decisions d
                    where d.tenant_id=w.tenant_id and d.support_event_id=w.support_event_id
                    order by d.revision desc limit 1) b
                    on b.kind='CONFIRMED' and b.service_recipient_id=sr.id
                   where w.tenant_id=g.tenant_id and w.id=g.work_id
                     and w.service_id=g.service_id and w.contract_profile_id=g.contract_profile_id
                     and w.lane='SUPPORT'
                     and not exists(select 1 from factact.support_event_beneficiary_decisions prior
                       where prior.tenant_id=w.tenant_id and prior.support_event_id=w.support_event_id
                         and prior.kind='CONFIRMED' and prior.service_recipient_id is distinct from sr.id))))))
      ))
      and ($3::text is null or (s.name,s.id)>($3::text,$4::uuid))
    order by s.name,s.id limit $5`,
    [actorId,at,cursor?.name??null,cursor?.id??null,limit+1]);
   const items=rows.slice(0,limit);
   const last=items.at(-1);
   return {items,nextCursor:rows.length>limit&&last?
    {name:last.name,id:last.id}:null};
  },true);
 }

 /**
  * Read only registered Organization recipients of one explicitly allowed
  * Service. REGISTERED is not synonymous with membership/verified eligibility.
  * SUPPORT CREATE cannot unlock Registry browsing: REGISTRY READ is independent.
  */
 async linkPublicReceipt(tenantId:string,actorId:string,serviceId:string,receiptId:string,workId:string){
  const denied=()=>new DomainError('NOT_FOUND','Web受付を関連登録できません。',404);
  if(![tenantId,actorId,serviceId,receiptId,workId].every(id=>z.uuid().safeParse(id).success))throw denied();
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))throw denied();
  return withTenant(this.pool,tenantId,async db=>{
   await db.query('select factact.lock_scoped_actor_authority($1::uuid,$2::uuid)',[tenantId,actorId]);
   const context=await db.query<{id:string}>(`
    select c.id from factact.services s
    join factact.tenants t on t.id=s.tenant_id and t.status='ACTIVE'
    join factact.operators a on a.tenant_id=s.tenant_id
      and a.id=$1 and a.status='ACTIVE' and a.read_authority_mode='SCOPED'
    join factact.contract_profiles c on c.tenant_id=s.tenant_id
      and c.service_id=s.id and c.status='ACTIVE'
      and c.effective_from<=$3::timestamptz
      and (c.effective_to is null or c.effective_to>$3::timestamptz)
      and c.configuration_json->'support'->>'enabled'='true'
    where s.id=$2 and s.status='ACTIVE'`,[actorId,serviceId,at]);
   if(context.rows.length!==1)throw denied();
   const contractProfileId=context.rows[0]!.id;
   for(const [objectKind,operation] of [
    ['SUPPORT','CREATE'],['SUPPORT','READ'],
   ] as const){
    if(!await this.authorizedInTransaction(db,actorId,{
      tenantId,serviceId,contractProfileId,scope:{kind:'SERVICE'},
      objectKind,operation,
    },at))throw denied();
   }
   const work=await this.authorizedSupportWork(db,tenantId,actorId,workId,at,'UPDATE',true);
   if(!work||work.service_id!==serviceId||!await this.authorizedSupportWork(db,tenantId,actorId,workId,at,'READ'))throw denied();
   const receipt=await db.query('select id from factact.public_support_receipts where id=$1 and service_id=$2',[receiptId,serviceId]);
   if(receipt.rowCount!==1)throw denied();
   await db.query('insert into factact.public_support_receipt_links(tenant_id,receipt_id,event_id,actor_operator_id,recorded_at) values($1,$2,$3,$4,now()) on conflict(tenant_id,receipt_id) do nothing',[tenantId,receiptId,work.support_event_id,actorId]);
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[tenantId+':public-receipt:'+receiptId]);
   const linked=await db.query<{event_id:string}>(`select coalesce(c.target_event_id,l.event_id) as event_id
    from factact.public_support_receipt_links l
    left join lateral(select target_event_id from factact.public_support_receipt_corrections where tenant_id=l.tenant_id and receipt_id=l.receipt_id order by revision desc limit 1) c on true
    where l.tenant_id=$1 and l.receipt_id=$2`,[tenantId,receiptId]);
   if(linked.rows[0]?.event_id!==work.support_event_id)throw new DomainError('CONFLICT','このWeb受付は既に別の問い合わせに関連登録されています。',409);
   return {linked:true as const};
  });
 }

 /** Original public receipt: separate service-level authority plus Work READ.
  * Corrections append a destination revision, never edit original submission. */
 async workPublicReceipts(tenantId:string,actorId:string,workId:string,cursor:string|null){
  const at=this.clock.now();
  return withTenant(this.pool,tenantId,async db=>{
   const w=await this.authorizedSupportWork(db,tenantId,actorId,workId,at);
   if(!w)return null;
   for(const op of ['CREATE','READ'] as const)
    if(!await this.scopedCanCreateService(db,tenantId,actorId,w.service_id,at,op))return null;
   const q=await db.query<{id:string;received_at:Date;company_name:string;department:string;contact_name:string;email:string;phone:string;category:string;description:string;revision:number}>(`
    select r.id,r.received_at,r.company_name,r.department,r.contact_name,r.email,r.phone,r.category,r.description,coalesce(c.revision,0) as revision
    from factact.public_support_receipt_links l
    join factact.public_support_receipts r on r.tenant_id=l.tenant_id and r.id=l.receipt_id
    left join lateral(select revision,target_event_id from factact.public_support_receipt_corrections
      where tenant_id=l.tenant_id and receipt_id=l.receipt_id order by revision desc limit 1) c on true
    where l.tenant_id=$1 and r.service_id=$2 and coalesce(c.target_event_id,l.event_id)=$3
      and ($4::uuid is null or r.id>$4::uuid)
    order by r.id limit 21`,[tenantId,w.service_id,w.support_event_id,cursor]);
   const items=q.rows.slice(0,20).map(x=>({id:x.id,receivedAt:x.received_at.toISOString(),company:x.company_name,department:x.department,name:x.contact_name,email:x.email,phone:x.phone,category:x.category,description:x.description,revision:x.revision}));
   return {items,nextCursor:q.rows.length>20?items.at(-1)?.id??null:null,
    canCorrect:!!await this.authorizedSupportWork(db,tenantId,actorId,workId,at,'UPDATE')};
  },true);
 }

 async correctPublicReceipt(tenantId:string,actorId:string,workId:string,receiptId:string,targetEventId:string,commandId:string,expectedRevision:number,reason:string){
  const denied=()=>new DomainError('NOT_FOUND','Web受付の関連を訂正できません。',404);
  const conflict=()=>new DomainError('CONFLICT','Web受付の関連が変更されています。再取得してください。',409);
  if(![tenantId,actorId,workId,receiptId,targetEventId,commandId].every(x=>z.uuid().safeParse(x).success)
   ||!Number.isInteger(expectedRevision)||expectedRevision<0||expectedRevision>=2147483647||!reason.trim()||reason.length>1000)throw new DomainError('INVALID_INPUT','訂正内容を確認してください。',400);
  return withTenant(this.pool,tenantId,async db=>{
   await db.query('select factact.lock_scoped_actor_authority($1::uuid,$2::uuid)',[tenantId,actorId]);
   const at=this.clock.now();
   const source=await this.authorizedSupportWork(db,tenantId,actorId,workId,at);
   if(!source||source.support_event_id===targetEventId)throw denied();
   const target=await db.query<{id:string}>("select id from factact.work where tenant_id=$1 and support_event_id=$2 and lane='SUPPORT' and service_id=$3",[tenantId,targetEventId,source.service_id]);
   if(target.rows.length!==1)throw denied();
   const ids=[workId,target.rows[0]!.id].sort();
   for(const id of ids){
    const w=await this.authorizedSupportWork(db,tenantId,actorId,id,at,'UPDATE',true);
    if(!w||w.service_id!==source.service_id||!await this.authorizedSupportWork(db,tenantId,actorId,id,at,'READ'))throw denied();
   }
   for(const op of ['CREATE','READ'] as const)
    if(!await this.scopedCanCreateService(db,tenantId,actorId,source.service_id,at,op))throw denied();
   // Serialize corrections for a receipt even when actors or Works differ.
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[tenantId+':public-receipt:'+receiptId]);
   const original=await db.query<{event_id:string}>(`select l.event_id from factact.public_support_receipt_links l
    join factact.public_support_receipts r on r.tenant_id=l.tenant_id and r.id=l.receipt_id
    where l.tenant_id=$1 and l.receipt_id=$2 and r.service_id=$3`,[tenantId,receiptId,source.service_id]);
   if(original.rows.length!==1)throw denied();
   const replay=await db.query<{receipt_id:string;source_event_id:string;target_event_id:string;actor_operator_id:string;revision:number;reason:string}>(
    'select receipt_id,source_event_id,target_event_id,actor_operator_id,revision,reason from factact.public_support_receipt_corrections where tenant_id=$1 and command_id=$2',[tenantId,commandId]);
   const p=replay.rows[0];
   if(p){
    if(p.receipt_id!==receiptId||p.source_event_id!==source.support_event_id||p.target_event_id!==targetEventId||p.actor_operator_id!==actorId||p.revision!==expectedRevision+1||p.reason!==reason)throw conflict();
    return {revision:p.revision};
   }
   const current=await db.query<{revision:number;target_event_id:string}>('select revision,target_event_id from factact.public_support_receipt_corrections where tenant_id=$1 and receipt_id=$2 order by revision desc limit 1',[tenantId,receiptId]);
   const prev=current.rows[0];
   if((prev?.revision??0)!==expectedRevision||(prev?.target_event_id??original.rows[0]!.event_id)!==source.support_event_id)throw conflict();
   const revision=expectedRevision+1;
   const inserted=await db.query(`insert into factact.public_support_receipt_corrections
    (tenant_id,receipt_id,revision,source_event_id,target_event_id,command_id,actor_operator_id,reason,recorded_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp()) on conflict do nothing`,
    [tenantId,receiptId,revision,source.support_event_id,targetEventId,commandId,actorId,reason]);
   if(inserted.rowCount!==1)throw conflict();
   const after=this.clock.now();
   for(const id of ids){
    const w=await this.authorizedSupportWork(db,tenantId,actorId,id,after,'UPDATE');
    if(!w||w.service_id!==source.service_id||!await this.authorizedSupportWork(db,tenantId,actorId,id,after,'READ'))throw denied();
   }
   for(const op of ['CREATE','READ'] as const)
    if(!await this.scopedCanCreateService(db,tenantId,actorId,source.service_id,after,op))throw denied();
   return {revision};
  });
 }

 async publicReceiptPage(tenantId:string,actorId:string,serviceId:string,cursor:{receivedAt:string;id:string}|null):Promise<{items:PublicReceiptView[];nextCursor:{receivedAt:string;id:string}|null}>{
  const empty={items:[],nextCursor:null};
  if(![tenantId,actorId,serviceId].every(id=>z.uuid().safeParse(id).success))return empty;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return empty;
  return withTenant(this.pool,tenantId,async db=>{
   const context=await db.query<{id:string}>(`
    select c.id from factact.services s
    join factact.tenants t on t.id=s.tenant_id and t.status='ACTIVE'
    join factact.operators a on a.tenant_id=s.tenant_id
      and a.id=$1 and a.status='ACTIVE' and a.read_authority_mode='SCOPED'
    join factact.contract_profiles c on c.tenant_id=s.tenant_id
      and c.service_id=s.id and c.status='ACTIVE'
      and c.effective_from<=$3::timestamptz
      and (c.effective_to is null or c.effective_to>$3::timestamptz)
      and c.configuration_json->'support'->>'enabled'='true'
    where s.id=$2 and s.status='ACTIVE'`,[actorId,serviceId,at]);
   if(context.rows.length!==1)return empty;
   const contractProfileId=context.rows[0]!.id;
   for(const [objectKind,operation] of [
    ['SUPPORT','CREATE'],['SUPPORT','READ'],
   ] as const){
    if(!await this.authorizedInTransaction(db,actorId,{
      tenantId,serviceId,contractProfileId,scope:{kind:'SERVICE'},
      objectKind,operation,
    },at))return empty;
   }
   const {rows}=await db.query<{id:string;received_at:Date;company_name:string;department:string;contact_name:string;email:string;phone:string;category:string;description:string}>(`
    select id,received_at,company_name,department,contact_name,email,phone,category,description
    from factact.public_support_receipts receipt where service_id=$1
      and not exists(select 1 from factact.public_support_receipt_links l where l.tenant_id=receipt.tenant_id and l.receipt_id=receipt.id)
      and ($2::timestamptz is null or (received_at,id)<($2::timestamptz,$3::uuid))
    order by received_at desc,id desc limit 21`,[serviceId,cursor?.receivedAt??null,cursor?.id??null]);
   const items=rows.slice(0,20).map(x=>({id:x.id,receivedAt:x.received_at.toISOString(),company:x.company_name,department:x.department,name:x.contact_name,email:x.email,phone:x.phone,category:x.category,description:x.description}));
   const last=items.at(-1);
   return {items,nextCursor:rows.length>20&&last?{receivedAt:last.receivedAt,id:last.id}:null};
  },true);
 }

 async scopedMemberCandidates(tenantId:string,actorId:string,serviceId:string,company:string,phone:string):Promise<{items:MemberCandidate[];tooMany:boolean}>{
  const empty={items:[],tooMany:false};
  if(![tenantId,actorId,serviceId].every(id=>z.uuid().safeParse(id).success)||company.length>200||phone.length>80||(!company.trim()&&!normalizePhone(phone)))return empty;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return empty;
  return withTenant(this.pool,tenantId,async db=>{
   const context=await db.query<{id:string}>(`
    select c.id from factact.services s
    join factact.tenants t on t.id=s.tenant_id and t.status='ACTIVE'
    join factact.operators a on a.tenant_id=s.tenant_id
      and a.id=$1 and a.status='ACTIVE' and a.read_authority_mode='SCOPED'
    join factact.contract_profiles c on c.tenant_id=s.tenant_id
      and c.service_id=s.id and c.status='ACTIVE'
      and c.effective_from<=$3::timestamptz
      and (c.effective_to is null or c.effective_to>$3::timestamptz)
      and c.configuration_json->'support'->>'enabled'='true'
    where s.id=$2 and s.status='ACTIVE'`,[actorId,serviceId,at]);
   if(context.rows.length!==1)return empty;
   const contractProfileId=context.rows[0]!.id;
   for(const [objectKind,operation] of [
    ['SUPPORT','CREATE'],['REGISTRY','READ'],
   ] as const){
    if(!await this.authorizedInTransaction(db,actorId,{
      tenantId,serviceId,contractProfileId,scope:{kind:'SERVICE'},
      objectKind,operation,
    },at))return empty;
   }
   return this.organizationContactCandidates(db,serviceId,company,phone);
  },true);
 }

 /** Selected Organization only; never automatic identity or beneficiary. */
 async scopedPersonPhoneCandidates(tenantId:string,actorId:string,serviceId:string,organizationId:string,phone:string):Promise<PersonPhoneCandidates|null>{
  const normalized=phone.length<=80?normalizePhone(phone):null;
  if(!normalized||![tenantId,actorId,serviceId,organizationId].every(id=>z.uuid().safeParse(id).success))return null;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   const context=await db.query<{id:string}>(`
    select c.id from factact.services s
    join factact.tenants t on t.id=s.tenant_id and t.status='ACTIVE'
    join factact.operators a on a.tenant_id=s.tenant_id and a.id=$1 and a.status='ACTIVE' and a.read_authority_mode='SCOPED'
    join factact.contract_profiles c on c.tenant_id=s.tenant_id and c.service_id=s.id and c.status='ACTIVE'
     and c.effective_from<=$3::timestamptz and (c.effective_to is null or c.effective_to>$3::timestamptz)
     and c.configuration_json->'support'->>'enabled'='true'
    where s.id=$2 and s.status='ACTIVE'`,[actorId,serviceId,at]);
   if(context.rows.length!==1)return null;
   const contractProfileId=context.rows[0]!.id;
   for(const [objectKind,operation] of [['SUPPORT','CREATE'],['REGISTRY','READ']] as const){
    if(!await this.authorizedInTransaction(db,actorId,{tenantId,serviceId,contractProfileId,
     scope:{kind:'SERVICE'},objectKind,operation},at))return null;
   }
   const org=await db.query(`select o.id from factact.service_recipients r
    join factact.organizations o on o.tenant_id=r.tenant_id and o.id=r.recipient_organization_id and o.status='ACTIVE'
    where r.tenant_id=$1 and r.service_id=$2 and r.recipient_type='ORGANIZATION' and r.status='ACTIVE' and o.id=$3`,[tenantId,serviceId,organizationId]);
   if(org.rows.length!==1)return null;
   const common=await db.query<{matched:boolean}>(`select exists(select 1 from factact.contact_points
    where tenant_id=$1 and organization_id=$2 and normalized_phone=$3 and usage_state='ACTIVE') as matched`,[tenantId,organizationId,normalized]);
   const {rows}=await db.query<{person_id:string;display_name:string;verification_state:'UNVERIFIED'|'VERIFIED'}>(`
    select p.id as person_id,p.display_name,cp.verification_state
    from factact.people p join factact.contact_points cp on cp.tenant_id=p.tenant_id and cp.person_id=p.id
    where p.tenant_id=$1 and p.organization_id=$2 and p.lifecycle_status='ACTIVE'
     and cp.normalized_phone=$3 and cp.usage_state='ACTIVE'
    order by p.display_name,p.id limit 21`,[tenantId,organizationId,normalized]);
   return {organizationPhoneMatch:common.rows[0]!.matched,items:rows.slice(0,20).map(p=>({
    personId:p.person_id,displayName:p.display_name,verificationState:p.verification_state,
   })),tooMany:rows.length>20};
  },true);
 }

 private async organizationContactCandidates(db:PoolClient,serviceId:string,company:string,phone:string):Promise<{items:MemberCandidate[];tooMany:boolean}>{
   const normalized=normalizePhone(phone);
   const {rows}=await db.query<{id:string;name:string;phone_match:boolean}>(`
     select distinct o.id,o.name,exists(
       select 1 from factact.contact_points cp
       where cp.tenant_id=o.tenant_id and cp.normalized_phone=$2 and cp.usage_state='ACTIVE'
       and (cp.organization_id=o.id or exists(
        select 1 from factact.people p where p.tenant_id=o.tenant_id
        and p.id=cp.person_id and p.organization_id=o.id and p.lifecycle_status='ACTIVE'
       ))
     ) as phone_match
     from factact.service_recipients r
     join factact.organizations o on o.tenant_id=r.tenant_id
       and o.id=r.recipient_organization_id and o.status='ACTIVE'
     where r.service_id=$1 and r.status='ACTIVE' and r.recipient_type='ORGANIZATION'
     order by o.name,o.id limit 5001`,[serviceId,normalized]);
   // Do not silently omit possible candidates beyond the bounded initial directory.
   if(rows.length>5000)return {items:[],tooMany:true};
   const ranked=rankMemberCandidates({company,phone},rows.map(row=>({organizationId:row.id,name:row.name,phones:row.phone_match&&normalized?[normalized]:[]})),21);
   return {items:ranked.slice(0,20),tooMany:ranked.length>20};
 }

 /** Read-only initial import lookup. No fallback to internal reads, no implicit
  * enrollment or grant. CREATE is a conservative preview eligibility gate,
  * not an approval to execute a registry write. */
 async initialImportPropose(principal:InitialImportSession,serviceId:string,sourceLabel:string,rows:InitialImportProposalRow[]):Promise<{row:number;changeId:string}[]>{
  // Bounded page is atomic, including any replay. No partial success on a rejected row.
  if(rows.length<1||rows.length>10)throw new DomainError('INVALID_INPUT','申請件数を確認してください。',400);
  return withTenant(this.pool,principal.tenantId,async db=>{
   const results:{row:number;changeId:string}[]=[];
   for(const row of rows){
    const {rows:result}=await db.query<{id:string}>('select factact.initial_org_import_propose_session($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) id',
     [principal.sessionHash,row.requestId,serviceId,row.existingId,sourceLabel,row.row,row.name,row.phone,row.addPhone,row.enrollNew,row.reason]);
    results.push({row:row.row,changeId:result[0]!.id});
   }
   return results;
  });
 }
 async initialImportQueue(principal:InitialImportSession,serviceId:string,mode:'OWN'|'REVIEW',limit:number,cursor:string|null):Promise<InitialImportQueuePage>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{data:InitialImportQueuePage}>('select factact.initial_org_import_queue_session($1,$2,$3,$4,$5) data',
    [principal.sessionHash,serviceId,mode,limit,cursor]);
   return rows[0]!.data;
  },true);
 }
 async initialImportConfirmBatch(principal:InitialImportSession,serviceId:string,changeIds:string[],summary:string):Promise<string[]>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{ids:string[]}>('select factact.initial_org_import_confirm_batch_session($1,$2,$3::uuid[],$4) ids',
    [principal.sessionHash,serviceId,changeIds,summary]);
   return rows[0]!.ids;
  });
 }
 async initialImportReturn(principal:InitialImportSession,changeId:string,reason:string):Promise<string>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{id:string}>('select factact.initial_org_import_return_session($1,$2,$3) id',
    [principal.sessionHash,changeId,reason]);
   return rows[0]!.id;
  });
 }
 async initialImportConfirm(principal:InitialImportSession,changeId:string,summary:string):Promise<string>{
  return withTenant(this.pool,principal.tenantId,async db=>{
   const {rows}=await db.query<{id:string}>('select factact.initial_org_import_confirm_session($1,$2,$3) id',
    [principal.sessionHash,changeId,summary]);
   return rows[0]!.id;
  });
 }

 async initialImportOrganizationCandidates(tenantId:string,actorId:string,serviceId:string,inputs:readonly {row:number;company:string;phone:string}[]):Promise<{rows:{row:number;items:(MemberCandidate&{enrollRequired?:boolean})[];tooMany:boolean}[]}|null>{
  if(![tenantId,actorId,serviceId].every(id=>z.uuid().safeParse(id).success)||inputs.length>10)return null;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   const context=await db.query<{id:string}>(`
    select c.id from factact.services s
    join factact.tenants t on t.id=s.tenant_id and t.status='ACTIVE'
    join factact.operators a on a.tenant_id=s.tenant_id
      and a.id=$1 and a.status='ACTIVE' and a.read_authority_mode='SCOPED'
    join factact.contract_profiles c on c.tenant_id=s.tenant_id
      and c.service_id=s.id and c.status='ACTIVE'
      and c.effective_from<=$3::timestamptz
      and (c.effective_to is null or c.effective_to>$3::timestamptz)
    where s.id=$2 and s.status='ACTIVE'`,[actorId,serviceId,at]);
   if(context.rows.length!==1)return null;
   for(const operation of ['READ','CREATE'] as const){
    if(!await this.authorizedInTransaction(db,actorId,{
     tenantId,serviceId,contractProfileId:context.rows[0]!.id,
     scope:{kind:'SERVICE'},objectKind:'REGISTRY',operation,
    },at))return null;
   }
   // Own-receipt candidates require the same SERVICE SUPPORT CREATE boundary
   // used by own intake. No customer directory expansion across operators.
   const own=await this.scopedCanCreateService(db,tenantId,actorId,serviceId,at);
   const affiliations=own?(await db.query<{id:string;name:string}>(`
    select distinct o.id,o.name from factact.support_events e
    join factact.service_recipients r on r.tenant_id=e.tenant_id and r.id=e.service_recipient_id
      and r.service_id=e.service_id and r.recipient_type='PERSON'
    join factact.people p on p.tenant_id=r.tenant_id and p.id=r.recipient_id
    join factact.organizations o on o.tenant_id=p.tenant_id and o.id=p.organization_id and o.status='ACTIVE'
    where e.tenant_id=$1 and e.created_by_operator_id=$2 and e.service_id=$3 and e.contract_profile_id=$4
     and e.caller_input_snapshot->>'kind'='NEW' and e.caller_input_snapshot->>'organizationId'=''
     and e.caller_input_snapshot->>'organizationName'=o.name
     and not exists(select 1 from factact.service_recipients enrolled where enrolled.tenant_id=o.tenant_id
       and enrolled.service_id=$3 and enrolled.recipient_type='ORGANIZATION' and enrolled.recipient_organization_id=o.id)
    order by o.id limit 5001`,[tenantId,actorId,serviceId,context.rows[0]!.id])).rows:[];
   const rows:{row:number;items:(MemberCandidate&{enrollRequired?:boolean})[];tooMany:boolean}[]=[];
   for(const input of inputs){
    const result=await this.organizationContactCandidates(db,serviceId,input.company,input.phone);
    const key=normalizeCompany(input.company);
    const ownMatches=affiliations.length<=5000&&key?affiliations.filter(o=>normalizeCompany(o.name)===key).map(o=>({
     organizationId:o.id,name:o.name,nameEvidence:'EXACT' as const,phoneMatch:false,enrollRequired:true,
    })):[];
    const combined=[...result.items,...ownMatches.filter(o=>!result.items.some(x=>x.organizationId===o.organizationId))];
    rows.push({row:input.row,items:combined.slice(0,20),tooMany:result.tooMany||affiliations.length>5000||combined.length>20});
   }
   return {rows};
  },true);
 }

 async scopedIntakeOrganizations(tenantId:string,actorId:string,serviceId:string,
  limit:number,cursor:ScopedIntakeOrganizationCursor|null,q:string=''):Promise<ScopedIntakeOrganizationPage>{
  const empty:ScopedIntakeOrganizationPage={items:[],nextCursor:null};
  if(![tenantId,actorId,serviceId].every(id=>z.uuid().safeParse(id).success)||
    !Number.isInteger(limit)||limit<1||limit>20||typeof q!=='string'||q.length>100||
    (cursor&&(!z.uuid().safeParse(cursor.id).success||!cursor.name||
      cursor.name.length>200)))return empty;
  const query=q.trim().normalize('NFKC').toLocaleLowerCase();
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return empty;
  return withTenant(this.pool,tenantId,async db=>{
   const context=await db.query<{id:string}>(`
    select c.id from factact.services s
    join factact.tenants t on t.id=s.tenant_id and t.status='ACTIVE'
    join factact.operators a on a.tenant_id=s.tenant_id
      and a.id=$1 and a.status='ACTIVE' and a.read_authority_mode='SCOPED'
    join factact.contract_profiles c on c.tenant_id=s.tenant_id
      and c.service_id=s.id and c.status='ACTIVE'
      and c.effective_from<=$3::timestamptz
      and (c.effective_to is null or c.effective_to>$3::timestamptz)
      and c.configuration_json->'support'->>'enabled'='true'
    where s.id=$2 and s.status='ACTIVE'`,[actorId,serviceId,at]);
   if(context.rows.length!==1)return empty;
   const contractProfileId=context.rows[0]!.id;
   for(const [objectKind,operation] of [
    ['SUPPORT','CREATE'],['REGISTRY','READ'],
   ] as const){
    if(!await this.authorizedInTransaction(db,actorId,{
      tenantId,serviceId,contractProfileId,scope:{kind:'SERVICE'},
      objectKind,operation,
    },at))return empty;
   }
   const {rows}=await db.query<ScopedIntakeOrganization>(`
     select distinct o.id,o.name
     from factact.service_recipients r
     join factact.organizations o on o.tenant_id=r.tenant_id
       and o.id=r.recipient_organization_id and o.status='ACTIVE'
     where r.service_id=$1 and r.status='ACTIVE'
       and r.recipient_type='ORGANIZATION'
       and ($2::text is null or (o.name,o.id)>($2::text,$3::uuid))
       and ($4::text='' or strpos(lower(normalize(o.name,NFKC)),$4)>0)
     order by o.name,o.id limit $5`,
     [serviceId,cursor?.name??null,cursor?.id??null,query,limit+1]);
   const items=rows.slice(0,limit),last=items.at(-1);
   return {items,nextCursor:rows.length>limit&&last?
    {name:last.name,id:last.id}:null};
  },true);
 }

 /** Related inquiry references are independent of Work lifecycle. Both sides must
  * have current READ; mutation additionally requires UPDATE on both sides. */
 async relatedInquiries(tenantId:string,actorId:string,workId:string){
  const at=this.clock.now();
  return withTenant(this.pool,tenantId,async db=>{
   const source=await this.authorizedSupportWork(db,tenantId,actorId,workId,at);
   if(!source)return null;
   const {rows}=await db.query<{event_id:string;work_id:string}>(`
    select x.event_id,w.id as work_id from (
     select distinct on (left_event_id,right_event_id) left_event_id,right_event_id,kind
     from factact.support_inquiry_links where left_event_id=$1 or right_event_id=$1
     order by left_event_id,right_event_id,revision desc
    ) l cross join lateral (select case when l.left_event_id=$1 then l.right_event_id else l.left_event_id end as event_id) x
    join factact.work w on w.support_event_id=x.event_id and w.lane='SUPPORT'
    where l.kind='LINKED' order by x.event_id`,[source.support_event_id]);
   const items=[];
   for(const row of rows){
    const other=await this.authorizedSupportWork(db,tenantId,actorId,row.work_id,at);
    if(!other||other.service_id!==source.service_id)continue;
    items.push({eventId:row.event_id,workId:row.work_id,title:other.title,status:other.status});
   }
   const canEdit=!!await this.authorizedSupportWork(db,tenantId,actorId,workId,at,'UPDATE');
   return {eventId:source.support_event_id,items,canEdit};
  },true);
 }
 async changeRelatedInquiry(tenantId:string,actorId:string,workId:string,targetEventId:string,commandId:string,kind:'LINKED'|'UNLINKED'){
  const denied=()=>new DomainError('NOT_FOUND','関連問い合わせを操作できません。',404);
  if(![tenantId,actorId,workId,targetEventId,commandId].every(x=>z.uuid().safeParse(x).success))throw denied();
  return withTenant(this.pool,tenantId,async db=>{
   await db.query('select factact.lock_scoped_actor_authority($1::uuid,$2::uuid)',[tenantId,actorId]);
   const at=this.clock.now();
   const source=await this.authorizedSupportWork(db,tenantId,actorId,workId,at);
   if(!source||source.support_event_id===targetEventId)throw denied();
   const {rows}=await db.query<{id:string}>("select id from factact.work where support_event_id=$1 and lane='SUPPORT'",[targetEventId]);
   if(rows.length!==1)throw denied();
   const targetId=rows[0]!.id;
   const checked=[];
   for(const id of [workId,targetId].sort()){
    const w=await this.authorizedSupportWork(db,tenantId,actorId,id,at,'UPDATE',true);
    if(!w||!await this.authorizedSupportWork(db,tenantId,actorId,id,at,'READ'))throw denied();
    checked.push(w);
   }
   if(checked.some(w=>w.service_id!==source.service_id))throw denied();
   const [left,right]=[source.support_event_id,targetEventId].sort();
   const prior=await db.query<{left_event_id:string;right_event_id:string;kind:string;actor_operator_id:string;revision:number}>('select left_event_id,right_event_id,kind,actor_operator_id,revision from factact.support_inquiry_links where command_id=$1',[commandId]);
   if(prior.rows[0]){
    const p=prior.rows[0];
    if(p.left_event_id!==left||p.right_event_id!==right||p.kind!==kind||p.actor_operator_id!==actorId)throw new DomainError('CONFLICT','操作IDが重複しています。',409);
    return {revision:p.revision};
   }
   const latest=await db.query<{revision:number;kind:string}>('select revision,kind from factact.support_inquiry_links where left_event_id=$1 and right_event_id=$2 order by revision desc limit 1',[left,right]);
   const old=latest.rows[0];
   const revision=(old?.revision??0)+1;
   await db.query('insert into factact.support_inquiry_links(id,tenant_id,left_event_id,right_event_id,revision,kind,command_id,actor_operator_id,recorded_at) values($1,$2,$3,$4,$5,$6,$7,$8,now())',[randomUUID(),tenantId,left,right,revision,kind,commandId,actorId]);
   return {revision};
  });
 }

 async supportWorkSummary(tenantId:string,actorId:string,workId:string):Promise<ScopedSupportWorkSummary|null>{
  if(![tenantId,actorId,workId].every(id=>z.uuid().safeParse(id).success))return null;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   const work=await this.authorizedSupportWork(db,tenantId,actorId,workId,at);
   if(!work)return null;
   const canUpdate=await this.canUpdateWork(db,tenantId,actorId,work,at);
   const registryOrganizationId=await this.readableRegistryOrganization(db,tenantId,actorId,work,at);
   return this.projectLifecyclePermissions(db,tenantId,actorId,work,at,canUpdate,registryOrganizationId);
  },true);
 }

 /** Only Work-local recorded responses/corrections and metadata-only state transitions.
  * Drafts, raw command payloads, operator identities and other Work are excluded.
  * Authorization and history projection share one read-only tenant snapshot. */
 async supportWorkHistory(tenantId:string,actorId:string,workId:string,limit:number,
  cursor:ScopedSupportHistoryCursor|null):Promise<ScopedSupportWorkHistory|null>{
  if(![tenantId,actorId,workId].every(id=>z.uuid().safeParse(id).success)||
     !Number.isInteger(limit)||limit<1||limit>50||
     (cursor&&(!z.uuid().safeParse(cursor.id).success||!Number.isFinite(Date.parse(cursor.occurredAt)))))return null;
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   const work=await this.authorizedSupportWork(db,tenantId,actorId,workId,at);
   if(!work)return null;
   const canUpdate=await this.canUpdateWork(db,tenantId,actorId,work,at);
   const registryOrganizationId=await this.readableRegistryOrganization(db,tenantId,actorId,work,at);
   const {rows}=await db.query<StoredSupportHistoryEntry>(`
    with entries as (
     select r.id,r.revision,'RESPONSE'::text as kind,r.recorded_at as occurred_at,
      r.notes->>'responseText' as response_text,r.notes->>'disposition' as disposition,
      null::text as supersedes_record_id,null::text as correction_reason,
      (r.recorded_by_operator_id=$6::uuid) as own_record,
      exists(select 1 from factact.support_work_records newer
       where newer.tenant_id=r.tenant_id and newer.work_id=r.work_id
        and newer.kind='RESPONSE_CORRECTION' and newer.notes->>'supersedesRecordId'=r.id::text) as has_correction
     from factact.support_work_records r
     where r.tenant_id=$2 and r.work_id=$1 and r.kind='RESPONSE'
      and jsonb_typeof(r.notes->'responseText')='string'
      and r.notes->>'disposition' in ('CUSTOMER_WAIT','INVESTIGATING','MONITORING','COMPLETED')
     union all
     select r.id,r.revision,'RESPONSE_CORRECTION'::text,r.recorded_at,
      r.notes->>'responseText',null::text,r.notes->>'supersedesRecordId',r.correction_reason,
      (r.recorded_by_operator_id=$6::uuid),
      exists(select 1 from factact.support_work_records newer
       where newer.tenant_id=r.tenant_id and newer.work_id=r.work_id
        and newer.kind='RESPONSE_CORRECTION' and newer.notes->>'supersedesRecordId'=r.id::text)
     from factact.support_work_records r
     where r.tenant_id=$2 and r.work_id=$1 and r.kind='RESPONSE_CORRECTION'
      and jsonb_typeof(r.notes->'responseText')='string'
      and jsonb_typeof(r.notes->'supersedesRecordId')='string'
     union all
     select e.id,e.revision,e.kind,e.recorded_at,case when e.kind='ESCALATION_REQUESTED' then concat('依頼先：',e.command_payload->'input'->>'target',' / 依頼内容：',e.command_payload->'input'->>'requested',' / 理由：',e.command_payload->'input'->>'reason') when e.kind='ESCALATION_RESULT_RECORDED' then e.command_payload->'input'->>'reason' else null::text end,null::text,null::text,null::text,
      false::boolean,false::boolean
     from factact.support_work_lifecycle_events e
     where e.tenant_id=$2 and e.work_id=$1
      and e.kind in ('CONTINUATION_RECORDED','WAITING_SET','RESUMED','NEXT_ACTION_CLEARED','REOPENED','OWNER_TRANSFERRED','ESCALATION_REQUESTED','ESCALATION_RESULT_RECORDED')
    )
    select id,revision,kind,occurred_at,response_text,disposition,
     supersedes_record_id,correction_reason,own_record,has_correction from entries
    where ($3::timestamptz is null or (occurred_at,id)<($3::timestamptz,$4::uuid))
    order by occurred_at desc,id desc limit $5`,
    [workId,tenantId,cursor?.occurredAt??null,cursor?.id??null,limit,actorId]);
   const entries:ScopedSupportHistoryEntry[]=rows.map(row=>({
    id:row.id,revision:row.revision,kind:row.kind,occurredAt:row.occurred_at.toISOString(),
    responseText:row.response_text,disposition:row.disposition,
    canCorrect:canUpdate&&row.own_record&&!row.has_correction&&
      (row.kind==='RESPONSE_CORRECTION'||
       (row.kind==='RESPONSE'&&row.disposition!=='COMPLETED')),
    ...(row.kind==='RESPONSE_CORRECTION'?{
     supersedesRecordId:row.supersedes_record_id!,correctionReason:row.correction_reason!}:{}),
   }));
   const last=entries.at(-1);
   const nextCursor=entries.length===limit&&last
    ?Buffer.from(JSON.stringify({occurredAt:last.occurredAt,id:last.id})).toString('base64url')
    :null;
   return {work:await this.projectLifecyclePermissions(db,tenantId,actorId,work,at,canUpdate,registryOrganizationId),entries,nextCursor};
  },true);
 }

 private async authorizedSupportWork(db:PoolClient,tenantId:string,actorId:string,
  workId:string,at:string,operation:'READ'|'UPDATE'|'APPROVE'='READ',lockWork=false):Promise<StoredSupportWorkSummary|null>{
   if(lockWork){
    // Beneficiary decisions lock the parent Event FOR UPDATE. Pin it FOR SHARE
    // before locking Work to prevent a concurrent reassignment during mutation.
    const {rows:events}=await db.query<{support_event_id:string}>(
     "select support_event_id from factact.work where id=$1 and lane='SUPPORT'",[workId]);
    if(!events[0]?.support_event_id)return null;
    const parent=await db.query('select 1 from factact.support_events where id=$1 for share',
     [events[0].support_event_id]);
    if(!parent.rowCount)return null;
   }
   const {rows}=await db.query<StoredSupportWorkSummary>(`
    select w.id as work_id,w.service_id,w.contract_profile_id,w.support_event_id,w.title,w.status,
      w.next_action,w.waiting,w.follow_up_at,w.updated_at,w.lifecycle_revision,
      (select coalesce(max(r.revision),0)::integer from factact.support_work_records r
       where r.tenant_id=w.tenant_id and r.work_id=w.id) as record_revision,
      beneficiary.kind as beneficiary_kind,
      beneficiary.service_recipient_id as confirmed_recipient_id
    from factact.work w
    left join lateral (
      select d.kind,d.service_recipient_id
      from factact.support_event_beneficiary_decisions d
      where d.tenant_id=w.tenant_id and d.support_event_id=w.support_event_id
      order by d.revision desc limit 1
    ) beneficiary on true
    where w.id=$1 and w.lane='SUPPORT'
      and not exists (
       select 1 from factact.support_event_beneficiary_decisions prior
       where prior.tenant_id=w.tenant_id and prior.support_event_id=w.support_event_id
        and prior.kind='CONFIRMED'
        and prior.service_recipient_id is distinct from beneficiary.service_recipient_id
      ) ${lockWork?'for update of w':''}`,[workId]);
   const work=rows[0];
   if(!work||work.beneficiary_kind!=='CONFIRMED'||!work.confirmed_recipient_id)return null;
   const target:ResolvedAccessTarget={
    tenantId,serviceId:work.service_id,contractProfileId:work.contract_profile_id,
    scope:{kind:'WORK',serviceRecipientId:work.confirmed_recipient_id,workId},
    objectKind:'SUPPORT',operation,
   };
   if(!await this.authorizedInTransaction(db,actorId,target,at))return null;
   return work;
 }

 /**
  * Paged list of AUTHORIZED Work only. SQL filters grants/beneficiary before
  * LIMIT and the same policy kernel rechecks each projected Work. No total
  * tenant count or unauthorized candidate count leaves the transaction.
  */

 /** Service-level bulk export is deliberately stricter than individual Work READ.
  * Reuse the existing Work authority kernel in one read-only tenant snapshot.
  * The original caller's current directory data needs independent Registry READ
  * on that same beneficiary; do not infer a historical name or phone. */

 /** K1: explicit service-local Knowledge authority, independent of SUPPORT and PROCEDURE. */
 private async knowledgeContext(db:PoolClient,tenantId:string,actorId:string,serviceId:string,at:string){
  const {rows}=await db.query<{contract_id:string}>(`
   select c.id as contract_id from factact.services s
   join factact.tenants t on t.id=s.tenant_id and t.status='ACTIVE'
   join factact.operators a on a.tenant_id=s.tenant_id and a.id=$2 and a.status='ACTIVE'
    and a.read_authority_mode='SCOPED' and not a.request_portal_only
   join factact.contract_profiles c on c.tenant_id=s.tenant_id and c.service_id=s.id and c.status='ACTIVE'
    and c.effective_from<=$4::timestamptz and (c.effective_to is null or c.effective_to>$4::timestamptz)
   where s.tenant_id=$1 and s.id=$3 and s.status='ACTIVE'`,[tenantId,actorId,serviceId,at]);
  if(rows.length!==1)return null;
  const target:ResolvedAccessTarget={tenantId,serviceId,contractProfileId:rows[0]!.contract_id,
   scope:{kind:'SERVICE'},objectKind:'KNOWLEDGE',operation:'READ'};
  if(!await this.authorizedInTransaction(db,actorId,target,at))return null;
  const allowed=async(operation:'CREATE'|'REVIEW'|'APPROVE')=>this.authorizedInTransaction(db,actorId,{...target,operation},at);
  const support=await this.authorizedInTransaction(db,actorId,{...target,objectKind:'SUPPORT',operation:'READ'},at);
  return {contractId:target.contractProfileId,canCreate:support&&await allowed('CREATE'),canReview:support&&await allowed('REVIEW')&&await allowed('APPROVE'),support};
 }
 private async currentKnowledgeRecord(db:PoolClient,tenantId:string,workId:string,recordId:string){
  const q=await db.query(`select 1 from factact.support_work_records r where r.tenant_id=$1 and r.work_id=$2 and r.id=$3
   and r.kind in ('RESPONSE','RESPONSE_CORRECTION') and jsonb_typeof(r.notes->'responseText')='string'
   and not exists(select 1 from factact.support_work_records n where n.tenant_id=r.tenant_id and n.work_id=r.work_id
    and n.kind='RESPONSE_CORRECTION' and n.notes->>'supersedesRecordId'=r.id::text)`,[tenantId,workId,recordId]);
  return q.rowCount===1;
 }

 /** Independent Knowledge navigation; never infer SUPPORT access from a knowledge grant. */
 async knowledgeServices(tenantId:string,actorId:string,cursor:string|null):Promise<KnowledgeServicePage>{
  if(![tenantId,actorId].every(id=>z.uuid().safeParse(id).success)||(cursor&&!z.uuid().safeParse(cursor).success))
   return {items:[],nextCursor:null};
  const at=this.clock.now();
  return withTenant(this.pool,tenantId,async db=>{
   const {rows}=await db.query<{id:string;name:string}>(`
    select s.id,s.name from factact.services s
    join factact.tenants t on t.id=s.tenant_id and t.status='ACTIVE'
    join factact.operators a on a.tenant_id=s.tenant_id and a.id=$2 and a.status='ACTIVE'
      and a.read_authority_mode='SCOPED' and not a.request_portal_only
    join factact.contract_profiles c on c.tenant_id=s.tenant_id and c.service_id=s.id and c.status='ACTIVE'
      and c.effective_from<=$3::timestamptz and (c.effective_to is null or c.effective_to>$3::timestamptz)
    where s.tenant_id=$1 and s.status='ACTIVE' and ($4::uuid is null or s.id>$4)
      and (select count(*) from factact.contract_profiles c2 where c2.tenant_id=s.tenant_id and c2.service_id=s.id
       and c2.status='ACTIVE' and c2.effective_from<=$3::timestamptz and (c2.effective_to is null or c2.effective_to>$3::timestamptz))=1
      and exists(select 1 from factact.scoped_actor_grants g where g.tenant_id=s.tenant_id and g.actor_operator_id=a.id
       and g.service_id=s.id and g.contract_profile_id=c.id and g.scope_kind='SERVICE'
       and g.object_kind='KNOWLEDGE' and 'READ'=any(g.operations) and g.status='ACTIVE'
       and g.effective_from<=$3::timestamptz and (g.effective_until is null or g.effective_until>$3::timestamptz))
    order by s.id limit 21`,[tenantId,actorId,at,cursor]);
   const items=rows.slice(0,20);return {items,nextCursor:rows.length>20?items.at(-1)?.id??null:null};
  },true);
 }

 async knowledgeWorkCapability(tenantId:string,actorId:string,workId:string){
  const at=this.clock.now();
  return withTenant(this.pool,tenantId,async db=>{
   const w=await this.authorizedSupportWork(db,tenantId,actorId,workId,at);
   if(!w)return null;
   const ctx=await this.knowledgeContext(db,tenantId,actorId,w.service_id,at);
   return {canRead:!!ctx&&ctx.contractId===w.contract_profile_id,canCreate:!!ctx?.canCreate&&ctx.contractId===w.contract_profile_id};
  },true);
 }
 async knowledgePropose(tenantId:string,actorId:string,workId:string,input:KnowledgeDraft){
  const denied=()=>new DomainError('NOT_FOUND','ナレッジ候補を登録できません。',404);
  const clean=(s:string,max:number)=>!!s.trim()&&s.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(s);
  if(![tenantId,actorId,workId,input.requestId,input.sourceRecordId].every(id=>z.uuid().safeParse(id).success)||!clean(input.title,200)||!clean(input.content,4000))
   throw new DomainError('INVALID_INPUT','ナレッジ候補の内容を確認してください。',400);
  return withTenant(this.pool,tenantId,async db=>{
   await db.query('select factact.lock_scoped_actor_authority($1::uuid,$2::uuid)',[tenantId,actorId]);
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[tenantId+':knowledge:'+input.requestId]);
   const at=this.clock.now(),w=await this.authorizedSupportWork(db,tenantId,actorId,workId,at,'READ',true);
   if(!w||!w.confirmed_recipient_id)throw denied();
   const ctx=await this.knowledgeContext(db,tenantId,actorId,w.service_id,at);
   if(!ctx?.canCreate||ctx.contractId!==w.contract_profile_id)throw denied();
   const existing=(await db.query<{source_work_id:string;source_record_id:string|null;source_beneficiary_id:string|null;created_by_operator_id:string;title:string;content_text:string}>(
    'select source_work_id,source_record_id,source_beneficiary_id,created_by_operator_id,title,content_text from factact.knowledge_candidates where tenant_id=$1 and id=$2',[tenantId,input.requestId])).rows[0];
   if(existing){
    if(existing.source_work_id!==workId||existing.source_record_id!==input.sourceRecordId||existing.source_beneficiary_id!==w.confirmed_recipient_id||
      existing.created_by_operator_id!==actorId||existing.title!==input.title.trim()||existing.content_text!==input.content.trim())
     throw new DomainError('RETRY_CONFLICT','同じ登録番号の内容が異なります。',409);
    return {id:input.requestId};
   }
   if(!await this.currentKnowledgeRecord(db,tenantId,workId,input.sourceRecordId))throw new DomainError('KNOWLEDGE_SOURCE_CHANGED','対応記録の最新版を確認してください。',409);
   await db.query(`insert into factact.knowledge_candidates(id,tenant_id,source_work_id,source_record_id,source_beneficiary_id,title,content_text,status,topic,created_by_operator_id,created_at)
    values($1,$2,$3,$4,$5,$6,$7,'CANDIDATE','GENERAL_SUPPORT',$8,$9)`,[input.requestId,tenantId,workId,input.sourceRecordId,w.confirmed_recipient_id,input.title.trim(),input.content.trim(),actorId,at]);
   const finalAt=this.clock.now(),again=await this.knowledgeContext(db,tenantId,actorId,w.service_id,finalAt);
   if(!again?.canCreate||again.contractId!==w.contract_profile_id||!await this.authorizedSupportWork(db,tenantId,actorId,workId,finalAt))throw denied();
   await new PgSupportRepository(db,tenantId).audit({id:randomUUID(),tenantId,aggregateType:'SUPPORT_EVENT',aggregateId:w.support_event_id,
    eventType:'SUPPORT_KNOWLEDGE_SAVED',actorOperatorId:actorId,occurredAt:at,metadataJson:{workId,knowledgeId:input.requestId,sourceRecordId:input.sourceRecordId}});
   return {id:input.requestId};
  });
 }
 async knowledgePage(tenantId:string,actorId:string,serviceId:string,mode:KnowledgeMode,q:string,cursor:string|null):Promise<KnowledgePage|null>{
  const at=this.clock.now();
  return withTenant(this.pool,tenantId,async db=>{
   const ctx=await this.knowledgeContext(db,tenantId,actorId,serviceId,at);
   if(!ctx||mode==='OWN'&&!ctx.support||mode==='REVIEW'&&!ctx.canReview)return null;
   // Library only sees approved general text; pending/own histories require explicit SUPPORT service READ.
   const {rows}=await db.query<{id:string;title:string;content_text:string;created_at:Date;source_work_id:string;source_record_id:string;created_by_operator_id:string;decision:KnowledgeStatus;reviewed_at:Date|null;reason:string|null}>(`
    select k.id,k.title,k.content_text,k.created_at,k.source_work_id,k.source_record_id,k.created_by_operator_id,
     coalesce(review.decision,'CANDIDATE') as decision,review.reviewed_at,review.reason
    from factact.knowledge_candidates k
    join factact.work w on w.tenant_id=k.tenant_id and w.id=k.source_work_id and w.lane='SUPPORT'
    join lateral(select d.kind,d.service_recipient_id from factact.support_event_beneficiary_decisions d
     where d.tenant_id=w.tenant_id and d.support_event_id=w.support_event_id order by d.revision desc limit 1) beneficiary
      on beneficiary.kind='CONFIRMED' and beneficiary.service_recipient_id=k.source_beneficiary_id
    join factact.service_recipients sr on sr.tenant_id=k.tenant_id and sr.id=k.source_beneficiary_id and sr.service_id=w.service_id
     and sr.status='ACTIVE' and sr.recipient_type='ORGANIZATION'
    join factact.organizations o on o.tenant_id=sr.tenant_id and o.id=sr.recipient_organization_id and o.status='ACTIVE'
    left join lateral(select v.decision,v.reviewed_at,v.reason from factact.knowledge_candidate_reviews v where v.tenant_id=k.tenant_id and v.candidate_id=k.id
      order by case when v.decision='RETIRED' then 1 else 0 end desc,v.reviewed_at desc,v.id desc limit 1) review on true
    where k.tenant_id=$1 and w.service_id=$2 and w.contract_profile_id=$3 and k.source_record_id is not null
     and not exists(select 1 from factact.support_event_beneficiary_decisions prior where prior.tenant_id=w.tenant_id and prior.support_event_id=w.support_event_id
      and prior.kind='CONFIRMED' and prior.service_recipient_id is distinct from beneficiary.service_recipient_id)
     and (($4='OWN' and k.created_by_operator_id=$5) or ($4='REVIEW' and k.created_by_operator_id<>$5 and review.decision is null)
      or ($4='APPROVED' and review.decision='APPROVED' and not exists(select 1 from factact.support_work_records n
       where n.tenant_id=k.tenant_id and n.work_id=k.source_work_id and n.kind='RESPONSE_CORRECTION' and n.notes->>'supersedesRecordId'=k.source_record_id::text)))
     and ($6::uuid is null or k.id>$6)
     and (strpos(lower(k.title),lower($7))>0 or strpos(lower(k.content_text),lower($7))>0 or $7='')
    order by k.id limit 21`,[tenantId,serviceId,ctx.contractId,mode,actorId,cursor,q.trim()]);
   const items=rows.slice(0,20).map(r=>({id:r.id,title:r.title,content:r.content_text,status:r.decision,createdAt:r.created_at.toISOString(),
    reviewedAt:r.reviewed_at?.toISOString()??null,reviewReason:mode==='APPROVED'?null:r.reason,
    sourceWorkId:mode==='APPROVED'?null:r.source_work_id,sourceRecordId:mode==='APPROVED'?null:r.source_record_id,
    canReview:mode==='REVIEW'&&ctx.canReview,canRetire:mode==='APPROVED'&&ctx.canReview}));
   return {items,nextCursor:rows.length>20?items.at(-1)?.id??null:null,canReview:ctx.canReview,canOwn:ctx.support};
  },true);
 }
 async knowledgeReview(tenantId:string,actorId:string,candidateId:string,input:KnowledgeReviewInput){
  const denied=()=>new DomainError('NOT_FOUND','ナレッジを確認できません。',404);
  if(![tenantId,actorId,candidateId,input.requestId].every(id=>z.uuid().safeParse(id).success)||!input.reason.trim()||input.reason.length>1000||!['APPROVED','REJECTED','RETIRED'].includes(input.decision)||input.decision==='APPROVED'&&!input.safeForService)
   throw new DomainError('INVALID_INPUT','確認内容・理由を入力してください。',400);
  return withTenant(this.pool,tenantId,async db=>{
   const candidate=(await db.query<{source_work_id:string;source_record_id:string;source_beneficiary_id:string;created_by_operator_id:string}>(
    'select source_work_id,source_record_id,source_beneficiary_id,created_by_operator_id from factact.knowledge_candidates where tenant_id=$1 and id=$2 and source_record_id is not null',[tenantId,candidateId])).rows[0];
   if(!candidate)throw denied();
   for(const id of [...new Set([actorId,candidate.created_by_operator_id])].sort())await db.query('select factact.lock_scoped_actor_authority($1::uuid,$2::uuid)',[tenantId,id]);
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[tenantId+':knowledge:'+candidateId]);
   const at=this.clock.now(),w=await this.authorizedSupportWork(db,tenantId,actorId,candidate.source_work_id,at,'READ',true);
   if(!w||w.confirmed_recipient_id!==candidate.source_beneficiary_id)throw denied();
   const ctx=await this.knowledgeContext(db,tenantId,actorId,w.service_id,at);
   if(!ctx?.canReview||ctx.contractId!==w.contract_profile_id||input.decision!=='RETIRED'&&candidate.created_by_operator_id===actorId)throw denied();
   const existing=(await db.query<{candidate_id:string;reviewer_operator_id:string;decision:string;reason:string}>('select candidate_id,reviewer_operator_id,decision,reason from factact.knowledge_candidate_reviews where tenant_id=$1 and id=$2',[tenantId,input.requestId])).rows[0];
   if(existing){
    if(existing.candidate_id!==candidateId||existing.reviewer_operator_id!==actorId||existing.decision!==input.decision||existing.reason!==input.reason.trim())throw new DomainError('RETRY_CONFLICT','同じ確認番号の内容が異なります。',409);
    return {id:candidateId,decision:input.decision};
   }
   const reviews=(await db.query<{decision:string}>('select decision from factact.knowledge_candidate_reviews where tenant_id=$1 and candidate_id=$2',[tenantId,candidateId])).rows;
   if(input.decision==='RETIRED'?(!reviews.some(r=>r.decision==='APPROVED')||reviews.some(r=>r.decision==='RETIRED')):reviews.length!==0)
    throw new DomainError('KNOWLEDGE_STATE_CHANGED','ナレッジの確認状態が変わりました。',409);
   if(input.decision==='APPROVED'){
    const proposer=await this.knowledgeContext(db,tenantId,candidate.created_by_operator_id,w.service_id,at);
    if(!proposer?.canCreate||proposer.contractId!==w.contract_profile_id||!await this.authorizedSupportWork(db,tenantId,candidate.created_by_operator_id,w.work_id,at))throw denied();
    if(!await this.currentKnowledgeRecord(db,tenantId,w.work_id,candidate.source_record_id))throw new DomainError('KNOWLEDGE_SOURCE_CHANGED','対応記録の最新版を確認してください。',409);
   }
   await db.query('insert into factact.knowledge_candidate_reviews(id,tenant_id,candidate_id,reviewer_operator_id,decision,reason,reviewed_at) values($1,$2,$3,$4,$5,$6,$7)',
    [input.requestId,tenantId,candidateId,actorId,input.decision,input.reason.trim(),at]);
   const finalAt=this.clock.now(),again=await this.knowledgeContext(db,tenantId,actorId,w.service_id,finalAt);
   if(!again?.canReview||again.contractId!==w.contract_profile_id||!await this.authorizedSupportWork(db,tenantId,actorId,w.work_id,finalAt))throw denied();
   if(input.decision==='APPROVED'){
    const proposer=await this.knowledgeContext(db,tenantId,candidate.created_by_operator_id,w.service_id,finalAt);
    if(!proposer?.canCreate||proposer.contractId!==w.contract_profile_id||!await this.authorizedSupportWork(db,tenantId,candidate.created_by_operator_id,w.work_id,finalAt))throw denied();
   }
   await new PgSupportRepository(db,tenantId).audit({id:randomUUID(),tenantId,aggregateType:'SUPPORT_EVENT',aggregateId:w.support_event_id,
    eventType:'SUPPORT_KNOWLEDGE_SAVED',actorOperatorId:actorId,occurredAt:at,metadataJson:{knowledgeId:candidateId,reviewId:input.requestId,decision:input.decision}});
   return {id:candidateId,decision:input.decision};
  });
 }

 async supportReport(tenantId:string,actorId:string,filter:SupportReportFilter):Promise<SupportReport|null>{
  if(![tenantId,actorId,filter.serviceId].every(id=>z.uuid().safeParse(id).success)||
   !validSupportReportPeriod(filter.receivedFrom,filter.receivedUntil))
    throw new DomainError('INVALID_INPUT','出力期間を確認してください。',400);
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return null;
  return withTenant(this.pool,tenantId,async db=>{
   if(!await this.scopedCanCreateService(db,tenantId,actorId,filter.serviceId,at,'READ'))return null;
   // One candidate per Event; receipt-only records do not manufacture Work.
   // The same confirmed-beneficiary boundary applies before LIMIT.
   const {rows}=await db.query<{
    work_id:string|null;service_id:string;contract_profile_id:string;support_event_id:string;
    status:'OPEN'|'IN_PROGRESS'|'COMPLETED'|null;next_action:string|null;waiting:boolean|null;follow_up_at:Date|null;
    confirmed_recipient_id:string;organization_id:string;evaluation_result:'NOT_APPLICABLE'|'REQUIRED'|null;
    evaluated_at:Date|null;basis_summary:string|null;
   }>(`
    select w.id as work_id,event.service_id,event.contract_profile_id,event.id as support_event_id,w.status,
     w.next_action,w.waiting,w.follow_up_at,beneficiary.service_recipient_id as confirmed_recipient_id,
     org.id as organization_id,ev.result as evaluation_result,ev.evaluated_at,ev.basis_summary
    from factact.support_events event
    join factact.contract_profiles c on c.tenant_id=event.tenant_id and c.id=event.contract_profile_id
     and c.service_id=event.service_id and c.status='ACTIVE' and c.effective_from<=$3::timestamptz
     and (c.effective_to is null or c.effective_to>$3::timestamptz)
    join lateral(select d.kind,d.service_recipient_id from factact.support_event_beneficiary_decisions d
     where d.tenant_id=event.tenant_id and d.support_event_id=event.id
     order by d.revision desc limit 1) beneficiary on beneficiary.kind='CONFIRMED'
    join factact.service_recipients recipient on recipient.tenant_id=event.tenant_id and recipient.id=beneficiary.service_recipient_id
     and recipient.service_id=event.service_id and recipient.recipient_type='ORGANIZATION' and recipient.status='ACTIVE'
    join factact.organizations org on org.tenant_id=event.tenant_id and org.id=recipient.recipient_organization_id and org.status='ACTIVE'
    left join factact.requirement_evaluations ev on ev.tenant_id=event.tenant_id and ev.support_event_id=event.id
     and ev.requirement_code='SUPPORT_ASSISTANCE'
    left join factact.work w on w.tenant_id=event.tenant_id and w.support_event_id=event.id and w.lane='SUPPORT'
    where event.tenant_id=$1 and event.service_id=$2
     and event.created_at >= $4::timestamptz and event.created_at < $5::timestamptz
     and (w.id is not null or ev.id is null or ev.result='NOT_APPLICABLE')
     and not exists(select 1 from factact.support_event_beneficiary_decisions prior
      where prior.tenant_id=event.tenant_id and prior.support_event_id=event.id and prior.kind='CONFIRMED'
       and prior.service_recipient_id is distinct from beneficiary.service_recipient_id)
    order by event.created_at,event.id limit $6`,[tenantId,filter.serviceId,at,filter.receivedFrom,filter.receivedUntil,SUPPORT_REPORT_LIMIT+1]);
   if(rows.length>SUPPORT_REPORT_LIMIT)
    throw new DomainError('REPORT_LIMIT','出力件数が上限を超えました。期間を短くしてください。',409);
   const canReadWeb=await this.scopedCanCreateService(db,tenantId,actorId,filter.serviceId,at,'CREATE');
   const report:SupportReportRow[]=[];
   for(const work of rows){
    if(!work.confirmed_recipient_id||!await this.authorizedInTransaction(db,actorId,{
     tenantId,serviceId:work.service_id,contractProfileId:work.contract_profile_id,
     scope:work.work_id?{kind:'WORK',serviceRecipientId:work.confirmed_recipient_id,workId:work.work_id}
      :{kind:'SERVICE_RECIPIENT',serviceRecipientId:work.confirmed_recipient_id},objectKind:'SUPPORT',operation:'READ',
    },at))continue;
    const registryId=await this.authorizedInTransaction(db,actorId,{
     tenantId,serviceId:work.service_id,contractProfileId:work.contract_profile_id,
     scope:{kind:'SERVICE_RECIPIENT',serviceRecipientId:work.confirmed_recipient_id},objectKind:'REGISTRY',operation:'READ',
    },at)?work.organization_id:null;
    const {rows:details}=await db.query<{
     received_at:Date;owner_name:string;caller_name:string|null;caller_organization:string|null;beneficiary_organization:string|null;
     inquiry_text:string|null;latest_response:string|null;closed_at:Date|null;outcome:string|null;close_reason:string|null;
     latest_escalation:string|null;intake_channel:SupportReportRow['intakeChannel'];intake_category:SupportReportRow['intakeCategory'];intake_caller_phone:string|null;
    }>(`
     select e.created_at as received_at,owner.display_name as owner_name,e.intake_channel,e.intake_category,e.intake_caller_phone,
      p.display_name as caller_name,caller_org.name as caller_organization,beneficiary_org.name as beneficiary_organization,
      obs.content_text as inquiry_text,response.notes->>'responseText' as latest_response,
      w.closed_at,w.outcome,case when w.status='COMPLETED' then close_decision.close_reason end as close_reason,
      escalation.description as latest_escalation
     from factact.support_events e
     left join factact.work w on w.tenant_id=e.tenant_id and w.support_event_id=e.id and w.id=$4::uuid and w.lane='SUPPORT'
     join factact.operators owner on owner.tenant_id=e.tenant_id and owner.id=coalesce(w.work_owner_operator_id,e.created_by_operator_id)
     left join factact.recipient_observations obs on obs.tenant_id=e.tenant_id and obs.support_event_id=e.id
     left join factact.organizations beneficiary_org on beneficiary_org.tenant_id=e.tenant_id and beneficiary_org.id=$3
     left join factact.service_recipients caller on caller.tenant_id=e.tenant_id and caller.id=e.service_recipient_id and caller.recipient_type='PERSON'
     left join factact.people p on p.tenant_id=caller.tenant_id and p.id=caller.recipient_id and p.organization_id=$3
     left join factact.organizations caller_org on caller_org.tenant_id=p.tenant_id and caller_org.id=p.organization_id
     left join lateral(select r.notes from factact.support_work_records r
      where r.tenant_id=w.tenant_id and r.work_id=w.id and r.kind in ('RESPONSE','RESPONSE_CORRECTION')
       and jsonb_typeof(r.notes->'responseText')='string'
       and not exists(select 1 from factact.support_work_records newer where newer.tenant_id=r.tenant_id and newer.work_id=r.work_id
        and newer.kind='RESPONSE_CORRECTION' and newer.notes->>'supersedesRecordId'=r.id::text)
      order by r.revision desc limit 1) response on true
     left join lateral(select d.close_reason from factact.support_work_close_decisions d
      where d.tenant_id=w.tenant_id and d.work_id=w.id order by d.close_sequence desc limit 1) close_decision on true
     left join lateral(select case when l.kind='ESCALATION_REQUESTED' then
        concat('依頼先：',l.command_payload->'input'->>'target',' / 依頼内容：',l.command_payload->'input'->>'requested',
        ' / 理由：',l.command_payload->'input'->>'reason')
       else concat('回答：',l.command_payload->'input'->>'reason') end as description
      from factact.support_work_lifecycle_events l where l.tenant_id=w.tenant_id and l.work_id=w.id
       and l.kind in ('ESCALATION_REQUESTED','ESCALATION_RESULT_RECORDED') order by l.revision desc limit 1) escalation on true
     where e.tenant_id=$1 and e.id=$2`,[tenantId,work.support_event_id,registryId,work.work_id]);
    const d=details[0];if(!d)throw Error('Report source missing');
    let webReportedPhone:string|null=null,webReportedCategory:string|null=null;
    if(canReadWeb){
     const {rows:receipts}=await db.query<{phone:string;category:string}>(`
      select r.phone,r.category from factact.public_support_receipt_links l
      join factact.public_support_receipts r on r.tenant_id=l.tenant_id and r.id=l.receipt_id
      left join lateral(select target_event_id from factact.public_support_receipt_corrections
       where tenant_id=l.tenant_id and receipt_id=l.receipt_id order by revision desc limit 1) c on true
      where l.tenant_id=$1 and r.service_id=$2 and coalesce(c.target_event_id,l.event_id)=$3
      order by r.id limit 2`,[tenantId,work.service_id,work.support_event_id]);
     if(receipts.length===1){webReportedPhone=receipts[0]!.phone;webReportedCategory=receipts[0]!.category;}
    }
    report.push({inquiryId:work.support_event_id,workId:work.work_id,receivedAt:d.received_at.toISOString(),
     ownerName:d.owner_name,callerName:d.caller_name,callerOrganization:d.caller_organization,
     beneficiaryOrganization:d.beneficiary_organization,callerPhone:d.intake_caller_phone,intakeChannel:d.intake_channel,intakeCategory:d.intake_category,webReportedPhone,webReportedCategory,
     inquiryText:d.inquiry_text??'',latestResponse:d.latest_response,status:work.status??(work.evaluation_result==='NOT_APPLICABLE'?'NOT_APPLICABLE':'RECEIVED_ONLY'),waiting:work.waiting??false,
     triageAt:work.evaluated_at?.toISOString()??null,triageReason:work.basis_summary,
     nextAction:work.next_action??'',followUpAt:work.follow_up_at?.toISOString()??null,
     latestEscalation:d.latest_escalation,completedAt:work.status==='COMPLETED'?d.closed_at?.toISOString()??null:null,
     completionOutcome:work.status==='COMPLETED'?d.outcome:null,completionReason:d.close_reason});
   }
   return {...filter,asOf:at,rows:report};
  },true);
 }

 async supportWorkPage(tenantId:string,actorId:string,limit:number,cursor:ScopedSupportWorkCursor|null,serviceId?:string,organizationId?:string):Promise<ScopedSupportWorkPage>{
  if(![tenantId,actorId].every(id=>z.uuid().safeParse(id).success)||
     (serviceId!==undefined&&!z.uuid().safeParse(serviceId).success)||
     (organizationId!==undefined&&(!serviceId||!z.uuid().safeParse(organizationId).success))||
     !Number.isInteger(limit)||limit<1||limit>50||
     (cursor&&(!z.uuid().safeParse(cursor.workId).success||!Number.isFinite(Date.parse(cursor.updatedAt)))))
   return {items:[],nextCursor:null};
  const at=this.clock.now();
  if(!Number.isFinite(Date.parse(at)))return {items:[],nextCursor:null};
  return withTenant(this.pool,tenantId,async db=>{
   const {rows}=await db.query<StoredSupportWorkSummary>(`
    select w.id as work_id,w.service_id,w.contract_profile_id,w.support_event_id,w.title,w.status,
      w.next_action,w.waiting,w.follow_up_at,w.updated_at,w.lifecycle_revision,
      (select coalesce(max(r.revision),0)::integer from factact.support_work_records r
       where r.tenant_id=w.tenant_id and r.work_id=w.id) as record_revision,
      beneficiary.kind as beneficiary_kind,
      beneficiary.service_recipient_id as confirmed_recipient_id
    from factact.work w
    join factact.operators actor on actor.tenant_id=w.tenant_id and actor.id=$1 and actor.status='ACTIVE'
    join factact.tenants t on t.id=w.tenant_id and t.status='ACTIVE'
    join factact.services s on s.id=w.service_id and s.tenant_id=w.tenant_id and s.status='ACTIVE'
    join factact.contract_profiles c on c.id=w.contract_profile_id
      and c.tenant_id=w.tenant_id and c.service_id=w.service_id and c.status='ACTIVE'
      and c.effective_from<=$2::timestamptz
      and (c.effective_to is null or c.effective_to>$2::timestamptz)
    join lateral (
      select d.kind,d.service_recipient_id
      from factact.support_event_beneficiary_decisions d
      where d.tenant_id=w.tenant_id and d.support_event_id=w.support_event_id
      order by d.revision desc limit 1
    ) beneficiary on beneficiary.kind='CONFIRMED'
    join factact.service_recipients recipient
      on recipient.id=beneficiary.service_recipient_id and recipient.tenant_id=w.tenant_id
      and recipient.service_id=w.service_id and recipient.recipient_type='ORGANIZATION'
      and recipient.status='ACTIVE'
    join factact.organizations org
      on org.id=recipient.recipient_organization_id and org.tenant_id=w.tenant_id and org.status='ACTIVE'
    where w.lane='SUPPORT'
      and ($6::uuid is null or w.service_id=$6::uuid)
      and ($7::uuid is null or org.id=$7::uuid)
      and ($7::uuid is null or exists (
       select 1 from factact.scoped_actor_grants rg
       where rg.tenant_id=w.tenant_id and rg.actor_operator_id=$1
        and rg.service_id=w.service_id and rg.contract_profile_id=w.contract_profile_id
        and rg.object_kind='REGISTRY' and 'READ'=any(rg.operations)
        and rg.status='ACTIVE' and rg.effective_from<=$2::timestamptz
        and (rg.effective_until is null or rg.effective_until>$2::timestamptz)
        and (rg.scope_kind='SERVICE' or (rg.scope_kind='SERVICE_RECIPIENT' and rg.service_recipient_id=recipient.id))
      ))
      -- Authorization and data projection must deny previously reassigned
      -- Work BEFORE LIMIT, not trim an already paginated tenant-wide result.
      and not exists (
       select 1 from factact.support_event_beneficiary_decisions prior
       where prior.tenant_id=w.tenant_id and prior.support_event_id=w.support_event_id
        and prior.kind='CONFIRMED'
        and prior.service_recipient_id is distinct from beneficiary.service_recipient_id
      )
      and ($3::timestamptz is null or (w.updated_at,w.id)<($3::timestamptz,$4::uuid))
      and exists (
       select 1 from factact.scoped_actor_grants g
       where g.tenant_id=w.tenant_id and g.actor_operator_id=$1
        and g.service_id=w.service_id and g.contract_profile_id=w.contract_profile_id
        and g.object_kind='SUPPORT' and 'READ'=any(g.operations)
        and g.status='ACTIVE' and g.effective_from<=$2::timestamptz
        and (g.effective_until is null or g.effective_until>$2::timestamptz)
        and (g.scope_kind='SERVICE'
          or (g.scope_kind='SERVICE_RECIPIENT' and g.service_recipient_id=recipient.id)
          or (g.scope_kind='WORK' and g.service_recipient_id=recipient.id and g.work_id=w.id))
      )
    order by w.updated_at desc,w.id desc limit $5`,
    [actorId,at,cursor?.updatedAt??null,cursor?.workId??null,limit,serviceId??null,organizationId??null]);
   const items:ScopedSupportWorkSummary[]=[];
   for(const work of rows){
    if(work.beneficiary_kind!=='CONFIRMED'||!work.confirmed_recipient_id)continue;
    const target:ResolvedAccessTarget={tenantId,serviceId:work.service_id,
     contractProfileId:work.contract_profile_id,
     scope:{kind:'WORK',serviceRecipientId:work.confirmed_recipient_id,workId:work.work_id},
     objectKind:'SUPPORT',operation:'READ'};
    if(await this.authorizedInTransaction(db,actorId,target,at)){
     const canUpdate=await this.canUpdateWork(db,tenantId,actorId,work,at);
     const registryOrganizationId=await this.readableRegistryOrganization(db,tenantId,actorId,work,at);
     if(organizationId===undefined||registryOrganizationId===organizationId)items.push(this.projectSupportWork(work,canUpdate,registryOrganizationId));
    }
   }
   // No hasMore/total: pagination metadata cannot reveal hidden candidates.
   const last=items.at(-1);
   const nextCursor=items.length===limit&&last
    ?Buffer.from(JSON.stringify({updatedAt:last.updatedAt,workId:last.workId})).toString('base64url')
    :null;
   return {items,nextCursor};
  },true);
 }

 private async canUpdateWork(db:PoolClient,tenantId:string,actorId:string,
  work:StoredSupportWorkSummary,at:string):Promise<boolean>{
   if(work.status==='COMPLETED'||!work.confirmed_recipient_id)return false;
   return this.authorizedInTransaction(db,actorId,{
    tenantId,serviceId:work.service_id,contractProfileId:work.contract_profile_id,
    scope:{kind:'WORK',serviceRecipientId:work.confirmed_recipient_id,workId:work.work_id},
    objectKind:'SUPPORT',operation:'UPDATE',
   },at);
 }

 /** A link to an Organization directory is separately gated by REGISTRY READ
  * on this Work's latest confirmed beneficiary; SUPPORT READ alone gives no
  * Directory visibility. Resolve the current recipient and grant in the same
  * read-only tenant snapshot as the Work summary. */
 private async readableRegistryOrganization(db:PoolClient,tenantId:string,actorId:string,
  work:StoredSupportWorkSummary,at:string):Promise<string|null>{
  if(work.beneficiary_kind!=='CONFIRMED'||!work.confirmed_recipient_id)return null;
  const {rows}=await db.query<{organization_id:string}>(`
   select r.recipient_organization_id as organization_id
   from factact.service_recipients r
   join factact.organizations o on o.tenant_id=r.tenant_id
    and o.id=r.recipient_organization_id and o.status='ACTIVE'
   where r.tenant_id=$1 and r.id=$2 and r.service_id=$3
    and r.recipient_type='ORGANIZATION' and r.status='ACTIVE'`,
   [tenantId,work.confirmed_recipient_id,work.service_id]);
  if(!rows[0]?.organization_id)return null;
  const allowed=await this.authorizedInTransaction(db,actorId,{
   tenantId,serviceId:work.service_id,contractProfileId:work.contract_profile_id,
   scope:{kind:'SERVICE_RECIPIENT',serviceRecipientId:work.confirmed_recipient_id},
   objectKind:'REGISTRY',operation:'READ',
  },at);
  return allowed?rows[0].organization_id:null;
 }

 private async projectLifecyclePermissions(db:PoolClient,tenantId:string,actorId:string,
  work:StoredSupportWorkSummary,at:string,canUpdate:boolean,registryOrganizationId:string|null):Promise<ScopedSupportWorkSummary>{
  const summary=this.projectSupportWork(work,canUpdate,registryOrganizationId);
  const target:ResolvedAccessTarget={tenantId,serviceId:work.service_id,contractProfileId:work.contract_profile_id,
   scope:{kind:'WORK',serviceRecipientId:work.confirmed_recipient_id!,workId:work.work_id},objectKind:'SUPPORT',operation:'APPROVE'};
  const approve=await this.authorizedInTransaction(db,actorId,target,at);
  const update=approve&&(canUpdate||await this.authorizedInTransaction(db,actorId,{...target,operation:'UPDATE'},at));
  const close=work.status==='COMPLETED'&&update
   ?await new PgSupportRepository(db,tenantId).closeDecision(work.work_id):null;
  return {...summary,canClose:work.status!=='COMPLETED'&&update,
   canReopen:work.status==='COMPLETED'&&update,latestCloseDecisionId:close?.id??null};
 }

 private projectSupportWork(work:StoredSupportWorkSummary,canUpdate=false,
  registryOrganizationId:string|null=null):ScopedSupportWorkSummary{
  return {workId:work.work_id,serviceId:work.service_id,contractProfileId:work.contract_profile_id,
   serviceRecipientId:work.confirmed_recipient_id!,title:work.title,status:work.status,
   nextAction:work.next_action,waiting:work.waiting,
   followUpAt:work.follow_up_at?.toISOString()??null,updatedAt:work.updated_at.toISOString(),
   lifecycleRevision:work.lifecycle_revision,recordRevision:work.record_revision,canUpdate,
   registryOrganizationId};
 }

 private async authorizedInTransaction(db:PoolClient,actorId:string,target:ResolvedAccessTarget,at:string):Promise<boolean>{
   if(!await this.targetIsCurrent(db,actorId,target,at))return false;
   const {rows}=await db.query<StoredGrant>(`select actor_operator_id,tenant_id,service_id,contract_profile_id,
      scope_kind,service_recipient_id,work_id,object_kind,operations,status,effective_from,effective_until
     from factact.scoped_actor_grants
     where actor_operator_id=$1 and service_id=$2 and contract_profile_id=$3 and object_kind=$4`,
    [actorId,target.serviceId,target.contractProfileId,target.objectKind]);
   const grants:ExplicitAccessGrant[]=rows.map(row=>({
    actorId:row.actor_operator_id,tenantId:row.tenant_id,serviceId:row.service_id,
    contractProfileId:row.contract_profile_id,
    scope:this.scope(row),objectKind:row.object_kind,operations:row.operations,
    status:row.status,effectiveFrom:row.effective_from.toISOString(),effectiveUntil:row.effective_until?.toISOString()??null,
   }));
   return isExplicitlyAuthorized({actorId,contractIsEffective:true,target,grants,at});
 }

 private scope(g:StoredGrant):ExplicitAccessScope{
  if(g.scope_kind==='SERVICE')return {kind:'SERVICE'};
  if(g.scope_kind==='SERVICE_RECIPIENT')return {kind:'SERVICE_RECIPIENT',serviceRecipientId:g.service_recipient_id!};
  return {kind:'WORK',serviceRecipientId:g.service_recipient_id!,workId:g.work_id!};
 }

 private async targetIsCurrent(db:PoolClient,actorId:string,target:ResolvedAccessTarget,at:string):Promise<boolean>{
  // Active identity, Service and Contract must be checked on every request,
  // not copied from an existing session, role or grant.
  const context=await db.query(`select 1 from factact.operators a
    join factact.tenants t on t.id=a.tenant_id and t.status='ACTIVE'
    join factact.services s on s.tenant_id=a.tenant_id and s.id=$2 and s.status='ACTIVE'
    join factact.contract_profiles c on c.tenant_id=s.tenant_id and c.service_id=s.id and c.id=$3
    where a.id=$1 and a.status='ACTIVE' and c.status='ACTIVE'
      and c.effective_from<=$4::timestamptz and (c.effective_to is null or c.effective_to>$4::timestamptz)`,
   [actorId,target.serviceId,target.contractProfileId,at]);
  if(!context.rowCount)return false;
  if(target.scope.kind==='SERVICE')return Object.keys(target.scope).length===1;
  if(!target.scope.serviceRecipientId)return false;
  const recipient=await db.query(`select 1 from factact.service_recipients r
    left join factact.organizations o
      on o.tenant_id=r.tenant_id and o.id=r.recipient_organization_id
    where r.id=$1 and r.service_id=$2 and r.status='ACTIVE'
      and (r.recipient_type<>'ORGANIZATION' or o.status='ACTIVE')`,
   [target.scope.serviceRecipientId,target.serviceId]);
  if(!recipient.rowCount)return false;
  if(target.scope.kind==='SERVICE_RECIPIENT')return Object.keys(target.scope).length===2;
  if(target.scope.kind!=='WORK'||!target.scope.workId||Object.keys(target.scope).length!==3)return false;
  const {rows:works}=await db.query<{lane:string;service_recipient_id:string;support_event_id:string|null}>(`
    select lane,service_recipient_id,support_event_id from factact.work
    where id=$1 and service_id=$2 and contract_profile_id=$3`,
   [target.scope.workId,target.serviceId,target.contractProfileId]);
  const work=works[0];if(!work)return false;
  if(work.lane!=='SUPPORT')return work.service_recipient_id===target.scope.serviceRecipientId;
  // Legacy SUPPORT work.service_recipient_id points to the Caller Person.
  // Only the *latest confirmed* beneficiary can bind an external Work scope.
  if(!work.support_event_id)return false;
  const {rows:history}=await db.query<{kind:'CONFIRMED'|'CLEARED';service_recipient_id:string|null}>(`
    select kind,service_recipient_id from factact.support_event_beneficiary_decisions
    where support_event_id=$1 order by revision desc limit 1`,[work.support_event_id]);
  return history[0]?.kind==='CONFIRMED'&&history[0].service_recipient_id===target.scope.serviceRecipientId;
 }
}
