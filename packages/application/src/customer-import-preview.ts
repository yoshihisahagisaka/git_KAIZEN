import {normalizeCompany,normalizePhone} from '../../domain/src/contact-match.js';
import {readImportRecords,addIndex,relatedRows,hasSourceControls,type ImportFileIssue} from './initial-import-csv.js';

/** Standardized source template, not a SONIX vendor schema or a write command. */
export const CUSTOMER_IMPORT_HEADERS = ['企業名','電話番号'] as const;
export type ImportIssue='COLUMN_COUNT'|'COMPANY_REQUIRED'|'COMPANY_INVALID'|'PHONE_INVALID';
export type {ImportFileIssue} from './initial-import-csv.js';
export interface CustomerImportRow {
 row:number;
 company:string;
 phone:string|null;
 normalizedPhone:string|null;
 sameNameRows:number[];
 sharedPhoneRows:number[];
}
export type CustomerImportPreview =
 | {ok:false;issue:ImportFileIssue}
 | {ok:true;rows:CustomerImportRow[];errors:{row:number;issues:ImportIssue[]}[]};

/** Pure preview. Names and phone matches are hints, never identity or Authority.
 * Does not read/write Registry, create Work, or verify source claims. */
export function previewCustomerImport(text:string):CustomerImportPreview {
 const records=readImportRecords(text,CUSTOMER_IMPORT_HEADERS);
 if(typeof records==='string')return {ok:false,issue:records};
 const rows:CustomerImportRow[]=[],errors:{row:number;issues:ImportIssue[]}[]=[];
 const names=new Map<string,number[]>(),phones=new Map<string,number[]>();
 for(let i=1;i<records.length;i++){
  const record=records[i]!, row=i+1;
  if(record.length!==2){errors.push({row,issues:['COLUMN_COUNT']});continue;}
  const company=record[0]!.trim(),phone=record[1]!.trim(),key=normalizeCompany(company);
  const normalizedPhone=phone?normalizePhone(phone):null;
  const issues:ImportIssue[]=[];
  if(!company||!key)issues.push('COMPANY_REQUIRED');
  else if(company.length>200||hasSourceControls(record[0]!))issues.push('COMPANY_INVALID');
  if(phone.length>80||hasSourceControls(record[1]!)||(phone&&!normalizedPhone))issues.push('PHONE_INVALID');
  if(issues.length){errors.push({row,issues});continue;}
  addIndex(names,key,row);
  if(normalizedPhone)addIndex(phones,normalizedPhone,row);
  rows.push({row,company,phone:phone||null,normalizedPhone,sameNameRows:[],sharedPhoneRows:[]});
 }
 // Keep references bounded: expose up to 20 other row numbers per hint.
 for(const r of rows){
  r.sameNameRows=relatedRows(names,normalizeCompany(r.company),r.row);
  if(r.normalizedPhone)r.sharedPhoneRows=relatedRows(phones,r.normalizedPhone,r.row);
 }
 return {ok:true,rows,errors};
}
