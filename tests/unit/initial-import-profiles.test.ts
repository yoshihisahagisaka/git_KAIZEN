import {readFileSync} from 'node:fs';
import {describe,it,expect} from 'vitest';
import {previewCustomerImport} from '../../packages/application/src/customer-import-preview.js';
import {previewPersonImport} from '../../packages/application/src/person-import-preview.js';

const fixture=(name:string)=>readFileSync(new URL('../fixtures/initial-import/'+name,import.meta.url),'utf8');
describe('shared initial import previews with synthetic files',()=>{
 it('previews the company fixture, retaining ambiguous hints and unknown values',()=>{
  const r=previewCustomerImport(fixture('organizations.csv'));
  if(!r.ok)throw Error('unexpected file failure');
  expect(r.errors).toEqual([]);
  expect(r.rows).toHaveLength(4);
  expect(r.rows[0]).toMatchObject({sameNameRows:[3],sharedPhoneRows:[3,4]});
  expect(r.rows[3]).toMatchObject({phone:null,normalizedPhone:null});
 });
 it('previews the person fixture without merging identical names or shared contact data',()=>{
  const r=previewPersonImport(fixture('people.csv'));
  if(!r.ok)throw Error('unexpected file failure');
  expect(r.errors).toEqual([]);
  expect(r.rows).toHaveLength(4);
  expect(r.rows[0]).toMatchObject({sameNameRows:[3],sameEmailRows:[4],sharedPhoneRows:[3]});
  expect(r.rows[3]).toMatchObject({email:null,phone:null});
 });
 it('requires explicit template; does not infer entity kind from a different source',()=>{
  expect(previewPersonImport(fixture('organizations.csv'))).toEqual({ok:false,issue:'HEADER'});
  expect(previewCustomerImport(fixture('people.csv'))).toEqual({ok:false,issue:'HEADER'});
 });
 it('validates person fields and preserves unknowns',()=>{
  const r=previewPersonImport('氏名,メールアドレス,電話番号\n,,\nテスト,invalid,123\n"名\n前",,\n正常,,');
  if(!r.ok)throw Error('unexpected file failure');
  expect(r.errors).toEqual([{row:2,issues:['NAME_REQUIRED']},{row:3,issues:['EMAIL_INVALID','PHONE_INVALID']},{row:4,issues:['NAME_INVALID']}]);
  expect(r.rows[0]).toMatchObject({row:5,name:'正常',email:null,phone:null});
 });
 it('shares size, record and syntax limits',()=>{
  const h='氏名,メールアドレス,電話番号\n';
  expect(previewPersonImport(h+'A,,\n'.repeat(5001))).toEqual({ok:false,issue:'ROW_LIMIT'});
  expect(previewPersonImport(h+'"A,,')).toEqual({ok:false,issue:'CSV_SYNTAX'});
  expect(previewPersonImport('x'.repeat(2*1024*1024+1))).toEqual({ok:false,issue:'FILE_SIZE'});
 });
});
import {excelPasteToCsv,parseCsv} from '../../packages/application/src/initial-import-csv.js';

describe('Excel paste',()=>{
 it('preserves quoted values and CRLF when converting to the CSV preview format',()=>{
  const result=excelPasteToCsv('Name\tPhone\r\n"A ""quoted"", Inc."\t0123\r\n',['Name','Phone']);
  expect(result.ok&&parseCsv(result.csv)).toEqual([['Name','Phone'],['A "quoted", Inc.','0123']]);
 });
 it('rejects wrong headers, malformed rows and multiline cells',()=>{
  expect(excelPasteToCsv('Other\tPhone\nx\t0123',['Name','Phone'])).toEqual({ok:false,issue:'HEADER'});
  expect(excelPasteToCsv('Name\tPhone\nx',['Name','Phone'])).toEqual({ok:false,issue:'CSV_SYNTAX'});
  expect(excelPasteToCsv('Name\tPhone\n"x\ny"\t0123',['Name','Phone'])).toEqual({ok:false,issue:'CSV_SYNTAX'});
 });
});
