export type KnowledgeStatus='CANDIDATE'|'APPROVED'|'REJECTED'|'RETIRED';
export interface KnowledgeDraft {requestId:string;sourceRecordId:string;title:string;content:string}
export interface KnowledgeReviewInput {requestId:string;decision:'APPROVED'|'REJECTED'|'RETIRED';reason:string;safeForService:boolean}
export interface KnowledgeItem {id:string;title:string;content:string;status:KnowledgeStatus;createdAt:string;reviewedAt:string|null;reviewReason:string|null;sourceWorkId:string|null;sourceRecordId:string|null;canReview:boolean;canRetire:boolean}
export interface KnowledgePage {items:KnowledgeItem[];nextCursor:string|null;canReview:boolean;canOwn:boolean}
export const knowledgeModes=['APPROVED','OWN','REVIEW'] as const;
export type KnowledgeMode=typeof knowledgeModes[number];

export interface KnowledgeServicePage {items:{id:string;name:string}[];nextCursor:string|null}
