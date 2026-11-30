import type {Pool,PoolClient} from 'pg';
import {DomainError} from '../../../../../packages/domain/src/join.js';
import {withTenant} from './database.js';
import {PgJoinRepository} from './join-repository.js';
import type {SupportRepository,SupportUnitOfWork} from '../../../../../packages/application/src/support-ports.js';
import type {SupportEvent,SupportWork,SupportEvaluation,RecipientObservation,DiagnosticEvidence,SupportDecision,KnowledgeCandidate,SupportAudit,SupportTargetObservation,SupportLifecycleEvent,SupportFollowUp,SupportCloseDecision,SupportBeneficiaryDecision} from '../../../../../packages/domain/src/support.js';
import type {Action} from '../../../../../packages/domain/src/join.js';
export class PgSupportUnitOfWork implements SupportUnitOfWork {
 constructor(private pool:Pool){}
 run<T>(tenant:string,fn:(r:SupportRepository)=>Promise<T>,readOnly=false){return withTenant(this.pool,tenant,db=>fn(new PgSupportRepository(db,tenant)),readOnly);}
}
export class PgSupportRepository implements SupportRepository {
 async publicReceiptIdsForEvent(eventId:string):Promise<string[]>{
  const result=await this.db.query<{receipt_id:string}>(
   `select receipt_id
    from factact.public_support_receipt_links
    where tenant_id=$1 and event_id=$2
    order by receipt_id`,
   [this.tenant,eventId]
  );
  return result.rows.map(row=>row.receipt_id);
 }

 async linkPublicReceiptForNewIntake(
  receiptId:string,
  serviceId:string,
  eventId:string,
  actorId:string
 ):Promise<void>{
  const denied=()=>new DomainError(
   'NOT_FOUND',
   'Web受付を関連登録できません。',
   404
  );

  const receipt=await this.db.query(
   `select id
    from factact.public_support_receipts
    where tenant_id=$1
      and id=$2
      and service_id=$3`,
   [this.tenant,receiptId,serviceId]
  );

  if(receipt.rowCount!==1)throw denied();

  const event=await this.db.query(
   `select id
    from factact.support_events
    where tenant_id=$1
      and id=$2
      and service_id=$3
      and created_by_operator_id=$4`,
   [this.tenant,eventId,serviceId,actorId]
  );

  if(event.rowCount!==1)throw denied();

  await this.db.query(
   `insert into factact.public_support_receipt_links
    (tenant_id,receipt_id,event_id,
     actor_operator_id,recorded_at)
    values($1,$2,$3,$4,now())
    on conflict(tenant_id,receipt_id) do nothing`,
   [this.tenant,receiptId,eventId,actorId]
  );

  const linked=await this.db.query<{
   event_id:string
  }>(
   `select event_id
    from factact.public_support_receipt_links
    where tenant_id=$1
      and receipt_id=$2`,
   [this.tenant,receiptId]
  );

  if(linked.rows[0]?.event_id!==eventId){
   throw new DomainError(
    'CONFLICT',
    'このWeb受付は既に関連登録されています。',
    409
   );
  }
 }

 beneficiaryDecisions(eventId:string){return this.many<SupportBeneficiaryDecision>(`select d.*,o.name as organization_name
  from factact.support_event_beneficiary_decisions d
  left join factact.service_recipients r on r.tenant_id=d.tenant_id and r.id=d.service_recipient_id
  left join factact.organizations o on o.tenant_id=r.tenant_id and o.id=r.recipient_organization_id
  where d.support_event_id=$1 order by d.revision`,[eventId]);}
 insertBeneficiaryDecision(decision:SupportBeneficiaryDecision){const {organizationName:_name,...row}=decision;return this.insert('support_event_beneficiary_decisions',row);}
 organizations(){return this.many<{id:string;name:string;status:string}>("select id,name,status from factact.organizations where status='ACTIVE' order by name,id");}
 insertCallerOrganization(id:string,name:string){return this.insert('organizations',{id,tenantId:this.tenant,name,status:'ACTIVE'});}
 callerNamesInOrganization(organizationId:string){return this.many<{displayName:string}>('select display_name from factact.people where tenant_id=$1 and organization_id=$2',[this.tenant,organizationId]);}
 insertCallerPerson(id:string,organizationId:string,name:string,email:string|null){return this.insert('people',{id,tenantId:this.tenant,organizationId,displayName:name,email,lifecycleStatus:'ACTIVE'});}
 async lockCallerKey(key:string){
  // Same tenant lock and ordering as initial Organization import. Acquire it
  // before the existing caller name lock and any duplicate lookup/INSERT.
  if(key.startsWith('org:'))await this.db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['factact:initial-org-import:'+this.tenant]);
  await this.db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[this.tenant+':caller:'+key]);
 }
 managementRows(){return this.many<import('../../../../../packages/application/src/support-ports.js').SupportManagementRow>(`select w.*,e.id as support_event_id,p.display_name as person_name,s.name as service_name,
  o.display_name as owner_name,o.status as owner_status
  from factact.work w
  join factact.support_events e on e.id=w.support_event_id and e.tenant_id=w.tenant_id
  join factact.service_recipients r on r.id=w.service_recipient_id and r.tenant_id=w.tenant_id
  join factact.people p on p.id=r.recipient_id and p.tenant_id=w.tenant_id
  join factact.services s on s.id=w.service_id and s.tenant_id=w.tenant_id
  left join factact.operators o on o.id=w.work_owner_operator_id and o.tenant_id=w.tenant_id
  where w.lane='SUPPORT' and w.status<>'COMPLETED'
  order by w.updated_at,w.id`);}
 deviceContexts(id:string){return this.many<import('../../../../../packages/domain/src/support.js').SupportDeviceContext>('select * from factact.support_work_device_contexts where work_id=$1 order by revision',[id]);}
 insertDeviceContext(context:import('../../../../../packages/domain/src/support.js').SupportDeviceContext){return this.insert('support_work_device_contexts',context);}
 targetObservations(id:string){return this.many<SupportTargetObservation>('select * from factact.support_work_target_observations where work_id=$1 order by revision',[id]);}
 insertTargetObservation(observation:SupportTargetObservation){return this.insert('support_work_target_observations',observation);}
 lifecycleEvents(id:string){return this.many<SupportLifecycleEvent>('select * from factact.support_work_lifecycle_events where work_id=$1 order by revision',[id]);}
 insertLifecycleEvent(event:SupportLifecycleEvent){return this.insert('support_work_lifecycle_events',event);}
 followUps(id:string){return this.many<SupportFollowUp>('select * from factact.support_work_follow_ups where work_id=$1 order by revision',[id]);}
 insertFollowUp(followUp:SupportFollowUp){return this.insert('support_work_follow_ups',followUp);}
 closeDecision(id:string){return this.one<SupportCloseDecision>('select * from factact.support_work_close_decisions where work_id=$1 order by close_sequence desc',[id]);}
 closeDecisions(id:string){return this.many<SupportCloseDecision>('select * from factact.support_work_close_decisions where work_id=$1 order by close_sequence',[id]);}
 insertCloseDecision(decision:SupportCloseDecision){return this.insert('support_work_close_decisions',decision);}
 verificationItems(workId:string){return this.many<{actionType:string;changeStatus:string|null}>(`select a.action_type,c.status as change_status from factact.actions a left join factact.changes c on c.tenant_id=a.tenant_id and c.action_id=a.id where a.work_id=$1 order by a.started_at,a.id`,[workId]);}
 records(id:string){return this.many<import('../../../../../packages/domain/src/support.js').SupportRecord>('select * from factact.support_work_records where work_id=$1 order by revision',[id]);}
 insertRecord(record:import('../../../../../packages/domain/src/support.js').SupportRecord){return this.insert('support_work_records',record);}
 core:PgJoinRepository;
 constructor(private db:PoolClient,private tenant:string,private readonly visibleOrganizationCheck?:(name:string)=>Promise<boolean>){this.core=new PgJoinRepository(db,tenant);}
 async hasVisibleCallerOrganization(name:string){return this.visibleOrganizationCheck?this.visibleOrganizationCheck(name):false;}
 private async many<T>(sql:string,args:unknown[]=[]):Promise<T[]>{return (await this.db.query(sql,args)).rows.map(raw=>Object.fromEntries(Object.entries(raw).map(([k,v])=>[k.replace(/_([a-z])/g,(_,c:string)=>c.toUpperCase()),v instanceof Date?v.toISOString():v])) as T);}
 private async one<T>(sql:string,args:unknown[]=[]):Promise<T|null>{return (await this.many<T>(sql,args))[0]??null;}
 private async insert(table:string,data:object){const entries=Object.entries(data);await this.db.query(`insert into factact.${table} (${entries.map(([k])=>k.replace(/[A-Z]/g,c=>'_'+c.toLowerCase())).join(',')}) values (${entries.map((_,i)=>'$'+(i+1)).join(',')})`,entries.map(([,v])=>v));}
 async lockRequest(id:string){await this.db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[this.tenant+':support:'+id]);}
 byRequest(id:string){return this.one<SupportEvent>('select * from factact.support_events where request_id=$1',[id]);}
 event(id:string,lock=false){return this.one<SupportEvent>(`select * from factact.support_events where id=$1 ${lock?'for update':''}`,[id]);}
 events(){return this.many<SupportEvent>('select * from factact.support_events order by created_at desc,id');}
 async insertEvent(e:SupportEvent,o:RecipientObservation){await this.insert('support_events',e);await this.insert('recipient_observations',o);}
 observation(id:string){return this.one<RecipientObservation>('select * from factact.recipient_observations where support_event_id=$1',[id]);}
 evaluation(id:string){return this.one<SupportEvaluation>('select * from factact.requirement_evaluations where support_event_id=$1',[id]);}
 insertEvaluation(e:SupportEvaluation){return this.insert('requirement_evaluations',{...e,evaluatedByType:'HUMAN'});}
 work(id:string,lock=false){return this.one<SupportWork>(`select * from factact.work where lane='SUPPORT' and id=$1 ${lock?'for update':''}`,[id]);}
 workForEvent(id:string){return this.one<SupportWork>("select * from factact.work where lane='SUPPORT' and support_event_id=$1",[id]);}
 insertWork(w:SupportWork){return this.insert('work',{...w,workType:'INCIDENT',lane:'SUPPORT'});}
 async progress(w:SupportWork){await this.db.query('update factact.work set status=$2,outcome=$3,next_action=$4,updated_at=$5,closed_at=$6,lifecycle_version=$7,waiting=$8,waiting_party=$9,waiting_reason=$10,next_action_open=$11,follow_up_at=$12,lifecycle_revision=$13 where id=$1',[w.id,w.status,w.outcome,w.nextAction,w.updatedAt,w.closedAt,w.lifecycleVersion,w.waiting,w.waitingParty,w.waitingReason,w.nextActionOpen,w.followUpAt,w.lifecycleRevision]);}
 decision(id:string){return this.one<SupportDecision>('select * from factact.support_decisions where work_id=$1',[id]);}
 evidence(id:string){return this.one<DiagnosticEvidence>("select * from factact.evidence where evidence_type='DIAGNOSTIC' and id=$1",[id]);}
 async insertResolution(e:DiagnosticEvidence,a:Action,d:SupportDecision){await this.insert('evidence',e);await this.insert('actions',{...a,actionType:'INVESTIGATE_GUIDE',status:'COMPLETED',inputJson:{decisionMode:d.mode,evidenceId:e.id}});await this.insert('support_decisions',d);}
 knowledge(id:string){return this.one<KnowledgeCandidate>('select id,tenant_id,source_work_id,source_decision_id,source_evidence_id,title,content_text,status,topic,created_by_operator_id,created_at from factact.knowledge_candidates where source_work_id=$1 and source_record_id is null',[id]);}
 candidates(serviceId:string){return this.many<KnowledgeCandidate>("select k.id,k.tenant_id,k.source_work_id,k.source_decision_id,k.source_evidence_id,k.title,k.content_text,k.status,k.topic,k.created_by_operator_id,k.created_at from factact.knowledge_candidates k join factact.work w on w.id=k.source_work_id and w.tenant_id=k.tenant_id where w.service_id=$1 and k.source_record_id is null order by k.created_at desc,k.id",[serviceId]);}
 insertKnowledge(k:KnowledgeCandidate){return this.insert('knowledge_candidates',k);}
 audit(e:SupportAudit){return this.insert('audit_events',e);}
}
