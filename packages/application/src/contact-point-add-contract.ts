import type {ContactPointAddDraft} from './contact-point-add-plan.js';
export type ContactAddInput=ContactPointAddDraft;
export interface ContactAddPrincipal {tenantId:string;sessionHash:string}
export interface ContactManagementTarget {
 recipientId:string;serviceId:string;serviceName:string;organizationId:string;organizationName:string;
 canPropose:boolean;canUpdate:boolean;canReview:boolean;
}
export interface ContactManagementDirectory {items:ContactManagementTarget[];nextCursor:string|null}
export interface ContactAddQueueItem {
 changeId:string;status:'PROPOSED'|'VERIFIED'|'COMMITTED'|'REJECTED';
 personId:string|null;personName:string|null;
 numbers:{displayPhone:string;normalizedPhone:string}[];
 sourceLabel:string;reason:string;createdAt:string;
}
export interface ContactAddQueuePage {
 canPropose:boolean;canReview:boolean;items:ContactAddQueueItem[];nextCursor:string|null;
}
