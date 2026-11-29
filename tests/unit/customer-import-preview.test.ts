import {describe,it,expect} from 'vitest';
import {previewCustomerImport} from '../../packages/application/src/customer-import-preview.js';

const header='企業名,電話番号';
describe('customer import source preview',()=>{
 it('preserves original label and phone while normalizing hints; missing phone stays unknown',()=>{
  const result=previewCustomerImport('\uFEFF'+header+'\r\n"株式会社 A, B",０３－１２３４－５６７８\r\nC社,\r\n');
  expect(result).toEqual({ok:true,errors:[],rows:[
   {row:2,company:'株式会社 A, B',phone:'０３－１２３４－５６７８',normalizedPhone:'0312345678',sameNameRows:[],sharedPhoneRows:[]},
   {row:3,company:'C社',phone:null,normalizedPhone:null,sameNameRows:[],sharedPhoneRows:[]}
  ]});
 });
 it('keeps name and shared phone ambiguity, without choosing or merging organizations',()=>{
  const r=previewCustomerImport(header+'\n株式会社山田,03-1234-5678\n山田株式会社,+81 3 1234 5678\n別会社,0312345678');
  if(!r.ok)throw Error('unexpected file failure');
  expect(r.rows).toHaveLength(3);
  expect(r.rows[0]).toMatchObject({sameNameRows:[3],sharedPhoneRows:[3,4]});
  expect(r.rows[2]).toMatchObject({sameNameRows:[],sharedPhoneRows:[2,3]});
 });
 it('reports invalid row numbers without source values in errors',()=>{
  const r=previewCustomerImport(header+'\n,\nA,invalid\nB,03-1234-5678,extra\nC,\n');
  if(!r.ok)throw Error('unexpected file failure');
  expect(r.errors).toEqual([{row:2,issues:['COMPANY_REQUIRED']},{row:3,issues:['PHONE_INVALID']},{row:4,issues:['COLUMN_COUNT']}]);
  expect(r.rows.map(x=>x.row)).toEqual([5]);
 });
 it('supports escaped quotes and rejects ambiguous or malformed CSV',()=>{
  const r=previewCustomerImport(header+'\n"A""B",');
  if(!r.ok)throw Error('unexpected file failure');
  expect(r.rows[0]?.company).toBe('A"B');
  for(const input of ['A"X,','"A,','"A"X,','A,\rB,'])expect(previewCustomerImport(header+'\n'+input)).toEqual({ok:false,issue:'CSV_SYNTAX'});
  expect(previewCustomerImport('会社,電話\nA,')).toEqual({ok:false,issue:'HEADER'});
  expect(previewCustomerImport(header+'\n')).toEqual({ok:false,issue:'EMPTY'});
 });
 it('bounds file size, records and hint references',()=>{
  expect(previewCustomerImport(header+'\n'+'A,\n'.repeat(5001))).toEqual({ok:false,issue:'ROW_LIMIT'});
  expect(previewCustomerImport('x'.repeat(2*1024*1024+1))).toEqual({ok:false,issue:'FILE_SIZE'});
  const r=previewCustomerImport(header+'\n'+'A,0312345678\n'.repeat(30));
  if(!r.ok)throw Error('unexpected file failure');
  expect(r.rows[29]?.sameNameRows).toHaveLength(20);
  expect(r.rows[29]?.sharedPhoneRows).toHaveLength(20);
 });
 it('does not accept control characters or invalid phone as known contact data',()=>{
  const r=previewCustomerImport(header+'\n"A\nB",\nC,非通知\n株式会社,');
  if(!r.ok)throw Error('unexpected file failure');
  expect(r.rows).toEqual([]);
  expect(r.errors.map(x=>x.issues)).toEqual([['COMPANY_INVALID'],['PHONE_INVALID'],['COMPANY_REQUIRED']]);
 });
});
