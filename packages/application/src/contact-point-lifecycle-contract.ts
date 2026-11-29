export type ContactLifecycleOperation='VERIFY'|'RETIRE'|'REINSTATE'|'REPLACE';
export interface ContactLifecycleInput {
 requestId:string;serviceId:string;organizationId:string;contactId:string;
 operation:ContactLifecycleOperation;expectedRevision:number;evidenceAt:string|null;
 replacementPhone:string|null;sourceLabel:string;reason:string;
}
export interface ContactLifecycleQueueItem {
 changeId:string;status:'PROPOSED'|'VERIFIED'|'COMMITTED'|'REJECTED';
 contactId:string;phone:string;personId:string|null;personName:string|null;operation:ContactLifecycleOperation;
 expectedRevision:number;previousUsageState:'ACTIVE'|'RETIRED';previousVerificationState:'UNVERIFIED'|'VERIFIED';
 previousVerifiedAt:string|null;evidenceAt:string|null;replacementPhone:string|null;sourceLabel:string;reason:string;createdAt:string;
}
export interface ContactLifecycleQueuePage {
 canPropose:boolean;canUpdate:boolean;canReplace:boolean;canReview:boolean;
 items:ContactLifecycleQueueItem[];nextCursor:string|null;
}
