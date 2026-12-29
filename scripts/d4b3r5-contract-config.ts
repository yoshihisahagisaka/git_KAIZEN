import type {ContractConfiguration} from '../packages/domain/src/join.js';
export const r5Approval='PO-D4B3-R5-CONTRACT-20261214';
export const oldContract='d4b00000-0000-4000-8000-000000000302';
export const newContract='d4b00000-0000-4000-8000-000000000303';
export function sonixSyntheticContract():ContractConfiguration {
 return {support:{enabled:true,executeRoles:['OPERATOR']},requirements:{COMPANY_PC:{policy:'NOT_APPLICABLE',basis:'D4-B3 synthetic helpdesk only; company PC provisioning is outside scope'}},deviceAssignment:{executeRoles:['OPERATOR'],reviewRoles:['REVIEWER'],allowSelfReview:false}};
}
