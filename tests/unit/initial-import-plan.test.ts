import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {previewCustomerImport} from '../../packages/application/src/customer-import-preview.js';
import {previewPersonImport} from '../../packages/application/src/person-import-preview.js';
import {buildInitialImportPlan,type ImportMatch,type ImportChoice} from '../../packages/application/src/initial-import-plan.js';
const fixture=(name:string)=>readFileSync(new URL('../fixtures/initial-import/'+name,import.meta.url),'utf8');
const org={kind:'ORGANIZATION' as const,preview:previewCustomerImport(fixture('organizations.csv'))};
const candidates:ImportMatch[]=[{row:2,candidateIds:['existing'],tooMany:false},{row:3,candidateIds:['existing'],tooMany:false},{row:4,candidateIds:[],tooMany:false},{row:5,candidateIds:[],tooMany:false}];
const choose=(row:number,choice:ImportChoice)=>({row,choice});
describe('initial import human review plan',()=>{
 it('never auto-registers even when candidate is unique or absent',()=>{
  expect(buildInitialImportPlan(org,[],candidates)).toMatchObject({ok:true,rows:[],heldRows:[],unreviewedRows:[2,3,4,5]});
 });
 it('separates reuse, hold and distinct new proposal; source phone stays unverified',()=>{
  const r=buildInitialImportPlan(org,[choose(2,{kind:'REUSE',entityId:'existing'}),choose(3,{kind:'HOLD'}),choose(4,{kind:'NEW',reason:'別企業として確認候補'}),choose(5,{kind:'HOLD'})],candidates);
  expect(r).toMatchObject({ok:true,heldRows:[3,5],unreviewedRows:[],rows:[{row:2,kind:'REUSE',entityId:'existing',verification:'UNVERIFIED'},{row:4,kind:'NEW',entityId:null,normalizedPhone:'0300000000',verification:'UNVERIFIED'}]});
 });
 it('denies missing or truncated lookup and unknown existing target',()=>{
  const choice=[choose(2,{kind:'REUSE',entityId:'existing'})];
  expect(buildInitialImportPlan(org,choice,[])).toEqual({ok:false,issue:'LOOKUP_REQUIRED',row:2});
  expect(buildInitialImportPlan(org,choice,[{row:2,candidateIds:['existing'],tooMany:true}])).toEqual({ok:false,issue:'AMBIGUOUS_LOOKUP',row:2});
  expect(buildInitialImportPlan(org,[choose(2,{kind:'REUSE',entityId:'other'})],candidates)).toEqual({ok:false,issue:'INVALID_TARGET',row:2});
 });
 it('does not allow multiple reviewed rows targeting the same entity or duplicate new name',()=>{
  expect(buildInitialImportPlan(org,[choose(2,{kind:'REUSE',entityId:'existing'}),choose(3,{kind:'REUSE',entityId:'existing'})],candidates)).toEqual({ok:false,issue:'DUPLICATE_TARGET',row:3});
  expect(buildInitialImportPlan(org,[choose(2,{kind:'NEW',reason:'確認'}),choose(3,{kind:'NEW',reason:'確認'})],candidates)).toEqual({ok:false,issue:'DUPLICATE_NEW_NAME',row:3});
  expect(buildInitialImportPlan(org,[choose(4,{kind:'NEW',reason:' '})],candidates)).toEqual({ok:false,issue:'NEW_REASON_REQUIRED',row:4});
 });
 it('requires explicit person organization and preserves missing fields',()=>{
  const preview=previewPersonImport(fixture('people.csv'));
  expect(buildInitialImportPlan({kind:'PERSON',preview,organizationId:null},[],[])).toEqual({ok:false,issue:'MISSING_ORGANIZATION'});
  expect(buildInitialImportPlan({kind:'PERSON',preview,organizationId:'org'},[choose(5,{kind:'NEW',reason:'所属確認候補'})],[{row:5,candidateIds:[],tooMany:false}])).toMatchObject({ok:true,organizationId:'org',rows:[{row:5,sourceEmail:null,sourcePhone:null,verification:'UNVERIFIED'}]});
 });
 it('does not turn invalid source rows or duplicate decisions into registration',()=>{
  const source={kind:'ORGANIZATION' as const,preview:previewCustomerImport('企業名,電話番号\n,\n正常,')};
  expect(buildInitialImportPlan(source,[],[])).toMatchObject({ok:true,invalidRows:[2],unreviewedRows:[3]});
  expect(buildInitialImportPlan(source,[choose(2,{kind:'HOLD'})],[])).toEqual({ok:false,issue:'INVALID_ROW',row:2});
  expect(buildInitialImportPlan(org,[choose(2,{kind:'HOLD'}),choose(2,{kind:'HOLD'})],[])).toEqual({ok:false,issue:'DUPLICATE_CHOICE',row:2});
 });
});
