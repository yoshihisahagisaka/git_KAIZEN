/** New acceptance attempt; preserve R4 history and request IDs. */
import {buildD4B3GrantPlan,d4b3RequestIds,type D4B3GrantPlan} from './d4b3-grant-plan.js';
import {grantIssueInput,grantRevokeInput} from '../apps/web/src/server/persistence/scoped-grant-manager.js';
import {newContract} from './d4b3r5-contract-config.js';
const id=(suffix:string)=>`d4b00000-0000-4000-8000-00000000${suffix}`;
export const r5RequestIds={T01:{issue:id('0811'),revoke:id('0821')},T02:{issue:id('0812'),revoke:id('0822')},T03:{issue:id('0813'),revoke:id('0823')},R01:{issue:id('0801'),revoke:id('0802')}} as const;
export function buildD4B3R5GrantPlan(from:string,until:string):D4B3GrantPlan{
 const old=buildD4B3GrantPlan(from,until);
 const issue=(key:keyof typeof r5RequestIds,g:D4B3GrantPlan['isolation'])=>{
  if(g.requestId!==d4b3RequestIds[key].issue)throw Error('STOP: OLD_PLAN_MISMATCH');
  return grantIssueInput.parse({...g,contractProfileId:newContract,requestId:r5RequestIds[key].issue});
 };
 const revoke=(key:keyof typeof r5RequestIds,r:D4B3GrantPlan['revocations']['isolation'])=>{
  if(r.grantId!==d4b3RequestIds[key].issue||r.payload.requestId!==d4b3RequestIds[key].revoke)throw Error('STOP: OLD_PLAN_MISMATCH');
  return {grantId:r5RequestIds[key].issue,payload:grantRevokeInput.parse({...r.payload,requestId:r5RequestIds[key].revoke})};
 };
 return {preparation:[issue('T01',old.preparation[0]),issue('T02',old.preparation[1]),issue('T03',old.preparation[2])],isolation:issue('R01',old.isolation),revocations:{preparation:[revoke('T01',old.revocations.preparation[0]),revoke('T02',old.revocations.preparation[1]),revoke('T03',old.revocations.preparation[2])],isolation:revoke('R01',old.revocations.isolation)}};
}
