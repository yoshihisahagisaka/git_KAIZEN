import type {SupportIntakeChannel,SupportIntakeCategory} from '../../domain/src/support.js';
/** Bounded service-level inquiry report. No second ticket store or inferred phone data. */
export const SUPPORT_REPORT_LIMIT=500;
export interface SupportReportFilter {serviceId:string;receivedFrom:string;receivedUntil:string}
export interface SupportReportRow {
 inquiryId:string;workId:string|null;receivedAt:string;ownerName:string;callerName:string|null;callerOrganization:string|null;
 beneficiaryOrganization:string|null;callerPhone:string|null;intakeChannel:SupportIntakeChannel|null;intakeCategory:SupportIntakeCategory|null;webReportedPhone:string|null;webReportedCategory:string|null;
 inquiryText:string;latestResponse:string|null;status:'OPEN'|'IN_PROGRESS'|'COMPLETED'|'RECEIVED_ONLY'|'NOT_APPLICABLE';waiting:boolean;
 triageAt:string|null;triageReason:string|null;nextAction:string;followUpAt:string|null;latestEscalation:string|null;completedAt:string|null;
 completionOutcome:string|null;completionReason:string|null;
}
export interface SupportReport {serviceId:string;receivedFrom:string;receivedUntil:string;asOf:string;rows:SupportReportRow[]}
export function validSupportReportPeriod(from:string,until:string):boolean {
 const a=Date.parse(from),b=Date.parse(until);
 return Number.isFinite(a)&&Number.isFinite(b)&&b>a&&b-a<=31*86400000;
}
