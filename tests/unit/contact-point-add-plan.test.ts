import {describe,expect,it} from 'vitest';
import {planContactPointAddition,type ContactPointAddDraft,type ContactOwner} from '../../packages/application/src/contact-point-add-plan.js';
const org='30000000-0000-4000-8000-000000000001',person='40000000-0000-4000-8000-000000000001';
const company:ContactOwner={kind:'ORGANIZATION',organizationId:org};
const caller:ContactOwner={kind:'PERSON',organizationId:org,personId:person};
const draft=(owner:ContactOwner,phones:string[]):ContactPointAddDraft=>({
 requestId:'90000000-0000-4000-8000-000000000001',
 serviceId:'60000000-0000-4000-8000-000000000001',owner,phones,sourceLabel:'顧客提供資料',reason:'電話番号の追加申請',
});
describe('Contact Point addition plan',()=>{
 it('accepts several independent numbers for a company or one person, always unverified',()=>{
  for(const owner of [company,caller]){
   expect(planContactPointAddition(draft(owner,['03-0000-0000','０９０－００００－００００']),[])).toMatchObject({
    ok:true,owner,phones:[{normalizedPhone:'0300000000',verificationState:'UNVERIFIED'},{normalizedPhone:'09000000000',verificationState:'UNVERIFIED'}],
   });
  }
 });
 it('rejects equivalent numbers inside the draft or already stored for this owner',()=>{
  expect(planContactPointAddition(draft(company,['03-0000-0000','+81 3 0000 0000']),[])).toEqual({ok:false,issue:'DUPLICATE_INPUT',row:2});
  expect(planContactPointAddition(draft(caller,['03-0000-0000']),[{owner:caller,normalizedPhone:'0300000000'}])).toEqual({ok:false,issue:'ALREADY_REGISTERED',row:1});
 });
 it('allows shared numbers between separate owners, without identity inference',()=>{
  expect(planContactPointAddition(draft(caller,['03-0000-0000']),[{owner:company,normalizedPhone:'0300000000'}])).toMatchObject({ok:true});
  expect(planContactPointAddition(draft(company,['03-0000-0000']),[{owner:{kind:'ORGANIZATION',organizationId:'30000000-0000-4000-8000-000000000002'},normalizedPhone:'0300000000'}])).toMatchObject({ok:true});
 });
 it('rejects invalid entire batch, missing reason/source, controls and unsupported extension notation',()=>{
  expect(planContactPointAddition(draft(company,['03-0000-0000','03-0000-0000 ext 12']),[])).toEqual({ok:false,issue:'INVALID_PHONE',row:2});
  expect(planContactPointAddition(draft(caller,['03-\n0000-0000']),[])).toEqual({ok:false,issue:'INVALID_PHONE',row:1});
  expect(planContactPointAddition({...draft(company,['03-0000-0000']),reason:' '},[])).toEqual({ok:false,issue:'INVALID_REASON'});
  expect(planContactPointAddition({...draft(company,['03-0000-0000']),sourceLabel:''},[])).toEqual({ok:false,issue:'INVALID_SOURCE'});
 });
 it('requires explicit valid owner and bounded batch',()=>{
  expect(planContactPointAddition(draft({kind:'PERSON',organizationId:org,personId:''},['03-0000-0000']),[])).toEqual({ok:false,issue:'INVALID_TARGET'});
  expect(planContactPointAddition(draft(company,[]),[])).toEqual({ok:false,issue:'NUMBER_LIMIT'});
  expect(planContactPointAddition(draft(company,Array(11).fill('03-0000-0000')),[])).toEqual({ok:false,issue:'NUMBER_LIMIT'});
 });
});
