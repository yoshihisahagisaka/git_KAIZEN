export interface InitialImportProposalRow {
 requestId:string;row:number;name:string;phone:string|null;existingId:string|null;
 addPhone:boolean;enrollNew:boolean;reason:string;
}
export interface InitialImportQueueItem {
 changeId:string;status:'PROPOSED'|'VERIFIED'|'COMMITTED'|'REJECTED';
 sourceLabel:string;row:number;name:string;phone:string|null;decision:'NEW'|'REUSE';
 existingName:string|null;rejectionReason:string|null;addPhone:boolean;enrollNew:boolean;reason:string;createdAt:string;organizationId:string|null;
}
export interface InitialImportQueuePage {
 canPropose:boolean;canReview:boolean;items:InitialImportQueueItem[];nextCursor:string|null;
}
export interface InitialImportSession {tenantId:string;sessionHash:string}
