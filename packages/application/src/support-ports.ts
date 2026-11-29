import type { JoinRepository, JoinRuntime } from './join-ports.js';
import type { Action } from '../../domain/src/join.js';
import type { SupportEvent,SupportWork,SupportEvaluation,RecipientObservation,DiagnosticEvidence,SupportDecision,KnowledgeCandidate,SupportAudit,SupportTargetObservation,SupportLifecycleEvent,SupportFollowUp,SupportCloseDecision,SupportBeneficiaryDecision } from '../../domain/src/support.js';
export interface SupportRepository {
 publicReceiptIdsForEvent?(eventId:string):Promise<string[]>;
 linkPublicReceiptForNewIntake?(
  receiptId:string,
  serviceId:string,
  eventId:string,
  actorId:string
 ):Promise<void>;
 beneficiaryDecisions(eventId:string):Promise<SupportBeneficiaryDecision[]>;
 insertBeneficiaryDecision(decision:SupportBeneficiaryDecision):Promise<void>;
 organizations():Promise<{id:string;name:string;status:string}[]>;
 hasVisibleCallerOrganization?(name:string):Promise<boolean>;
 callerNamesInOrganization?(organizationId:string):Promise<{displayName:string}[]>;
 insertCallerOrganization(id:string,name:string):Promise<void>;
 insertCallerPerson(id:string,organizationId:string,name:string,email:string|null):Promise<void>;
 lockCallerKey(key:string):Promise<void>;
 managementRows():Promise<SupportManagementRow[]>;
 deviceContexts(workId:string):Promise<import('../../domain/src/support.js').SupportDeviceContext[]>;
 insertDeviceContext(context:import('../../domain/src/support.js').SupportDeviceContext):Promise<void>;
 targetObservations(workId:string):Promise<SupportTargetObservation[]>;
 insertTargetObservation(observation:SupportTargetObservation):Promise<void>;
 lifecycleEvents(workId:string):Promise<SupportLifecycleEvent[]>;
 insertLifecycleEvent(event:SupportLifecycleEvent):Promise<void>;
 followUps(workId:string):Promise<SupportFollowUp[]>;
 insertFollowUp(followUp:SupportFollowUp):Promise<void>;
 closeDecision(workId:string):Promise<SupportCloseDecision|null>;
 closeDecisions(workId:string):Promise<SupportCloseDecision[]>;
 insertCloseDecision(decision:SupportCloseDecision):Promise<void>;
 verificationItems(workId:string):Promise<{actionType:string;changeStatus:string|null}[]>;
 records(workId:string):Promise<import('../../domain/src/support.js').SupportRecord[]>;
 insertRecord(record:import('../../domain/src/support.js').SupportRecord):Promise<void>;
 core:JoinRepository;
 lockRequest(id:string):Promise<void>;
 byRequest(id:string):Promise<SupportEvent|null>;
 event(id:string,lock?:boolean):Promise<SupportEvent|null>;
 events():Promise<SupportEvent[]>;
 insertEvent(e:SupportEvent,o:RecipientObservation):Promise<void>;
 observation(eventId:string):Promise<RecipientObservation|null>;
 evaluation(eventId:string):Promise<SupportEvaluation|null>;
 insertEvaluation(e:SupportEvaluation):Promise<void>;
 work(id:string,lock?:boolean):Promise<SupportWork|null>;
 workForEvent(id:string):Promise<SupportWork|null>;
 insertWork(w:SupportWork):Promise<void>;
 progress(w:SupportWork):Promise<void>;
 decision(workId:string):Promise<SupportDecision|null>;
 evidence(id:string):Promise<DiagnosticEvidence|null>;
 insertResolution(e:DiagnosticEvidence,a:Action,d:SupportDecision):Promise<void>;
 knowledge(workId:string):Promise<KnowledgeCandidate|null>;
 candidates(serviceId:string):Promise<KnowledgeCandidate[]>;
 insertKnowledge(k:KnowledgeCandidate):Promise<void>;
 audit(e:SupportAudit):Promise<void>;
}
export interface SupportManagementRow extends SupportWork {
 supportEventId:string;
 personName:string;
 serviceName:string;
 ownerName:string|null;
 ownerStatus:'ACTIVE'|'INACTIVE'|null;
}
export interface SupportUnitOfWork {run<T>(tenantId:string,fn:(r:SupportRepository)=>Promise<T>,readOnly?:boolean):Promise<T>}
/** Only operations needed by the existing response command, bound to one Work
 * by the persistence adapter for an external Actor. */
export type SupportResponseRepository=Pick<SupportRepository,
 'work'|'event'|'records'|'lifecycleEvents'|'followUps'|'closeDecisions'|
 'insertRecord'|'insertLifecycleEvent'|'insertFollowUp'|'insertCloseDecision'|
 'verificationItems'|'progress'|'audit'> & {
 core:Pick<JoinRepository,'service'|'contract'>;
};
export interface ScopedSupportWorkUpdateContext {
 work():Promise<SupportWork|null>;
 progress(work:SupportWork):Promise<void>;
 audit(eventType:string,metadata:Record<string,unknown>):Promise<void>;
 response:SupportResponseRepository;
}
export interface ScopedSupportUpdateBoundary {
 runSupportOwnerTransfer?<T>(tenantId:string,actorId:string,workId:string,newOwnerId:string,
  mutation:(context:ScopedSupportWorkUpdateContext & {transferOwner(previousOwnerId:string,revision:number,at:string):Promise<void>})=>Promise<T>):Promise<T|null>;
 runSupportWorkUpdate<T>(tenantId:string,actorId:string,workId:string,
  mutation:(context:ScopedSupportWorkUpdateContext)=>Promise<T>,mode?:'RESPONSE'|'CLOSE'|'REOPEN'|'ESCALATION'):Promise<T|null>;
 /** Separate single-Service CREATE boundary for an explicitly submitted intake.
  * The caller never provides any Tenant/Actor/Contract authorization input.
  * No callback runs until live Grant and Contract checks succeed. */
 runSupportIntake?<T>(tenantId:string,actorId:string,serviceId:string,
  mutation:(repository:SupportRepository)=>Promise<T>,webReceiptId?:string):Promise<T|null>;
 /** Registered Caller identity is *not* service eligibility. Resolve an
  * already registered Person under a current, explicitly authorized
  * Organization ServiceRecipient before invoking the common Event path. */
 runSupportNewCallerInOrganization?<T>(tenantId:string,actorId:string,serviceId:string,organizationId:string,
  mutation:(repository:SupportRepository)=>Promise<T>,webReceiptId?:string):Promise<T|null>;
 runSupportExistingCallerIntake?<T>(tenantId:string,actorId:string,
  serviceId:string,personId:string,
  mutation:(repository:SupportRepository)=>Promise<T>,webReceiptId?:string):Promise<T|null>;
 /** Own received Event only. This read/write gate checks live SUPPORT UPDATE,
  * the caller's source affiliation or a separately authorized Registry
  * recipient, and revalidates before COMMIT. Never auto-confirms by Caller. */
 runSupportReceivedEvaluation?<T>(tenantId:string,actorId:string,serviceId:string,eventId:string,
  mutation:(repository:SupportRepository)=>Promise<T>):Promise<T|null>;
 runSupportIntakeBeneficiary?<T>(tenantId:string,actorId:string,serviceId:string,
  eventId:string,organizationId:string,
  mutation:(repository:SupportRepository)=>Promise<T>):Promise<T|null>;
}
export type SupportRuntime=JoinRuntime;
