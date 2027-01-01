export interface AffiliatedPersonInput {
 requestId:string;serviceId:string;contractProfileId?:string|undefined;organizationId:string;displayName:string;email:string|null;
 lifecycleStatus:'JOINING'|'ACTIVE';distinctPersonConfirmed:boolean;sourceLabel:string;reason:string;
}
export interface AffiliatedPersonQueueItem {
 changeId:string;status:'PROPOSED'|'VERIFIED'|'COMMITTED'|'REJECTED';personId:string|null;
 displayName:string;email:string|null;lifecycleStatus:'JOINING'|'ACTIVE';distinctPersonConfirmed:boolean;
 sourceLabel:string;reason:string;createdAt:string;
}
export interface AffiliatedPersonQueuePage {
 canPropose:boolean;canReview:boolean;items:AffiliatedPersonQueueItem[];nextCursor:string|null;
}
