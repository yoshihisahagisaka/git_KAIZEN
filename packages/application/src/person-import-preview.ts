import {normalizePhone} from '../../domain/src/contact-match.js';
import {readImportRecords,addIndex,relatedRows,hasSourceControls,type ImportFileIssue} from './initial-import-csv.js';

/** Person template. Organization is selected and authorized separately at the server.
 * No role, membership, lifecycle or enrollment decision is inferred from the file. */
export const PERSON_IMPORT_HEADERS=['氏名','メールアドレス','電話番号'] as const;
export type PersonImportIssue='COLUMN_COUNT'|'NAME_REQUIRED'|'NAME_INVALID'|'EMAIL_INVALID'|'PHONE_INVALID';
export interface PersonImportRow {
 row:number; name:string; email:string|null; phone:string|null; normalizedPhone:string|null;
 sameNameRows:number[]; sameEmailRows:number[]; sharedPhoneRows:number[];
}
export type PersonImportPreview=
 | {ok:false;issue:ImportFileIssue}
 | {ok:true;rows:PersonImportRow[];errors:{row:number;issues:PersonImportIssue[]}[]};
const nameKey=(name:string)=>name.normalize('NFKC').replace(/\s/gu,'').toLowerCase();
// Basic source syntax only, not verification or proof of mailbox ownership.
const emailSyntax=/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u;
const emailKey=(email:string)=>email.toLowerCase();

export function previewPersonImport(text:string):PersonImportPreview {
 const records=readImportRecords(text,PERSON_IMPORT_HEADERS);
 if(typeof records==='string')return {ok:false,issue:records};
 const rows:PersonImportRow[]=[],errors:{row:number;issues:PersonImportIssue[]}[]=[];
 const names=new Map<string,number[]>(),emails=new Map<string,number[]>(),phones=new Map<string,number[]>();
 for(let i=1;i<records.length;i++){
  const record=records[i]!,row=i+1;
  if(record.length!==3){errors.push({row,issues:['COLUMN_COUNT']});continue;}
  const name=record[0]!.trim(),email=record[1]!.trim(),phone=record[2]!.trim();
  const normalizedPhone=phone?normalizePhone(phone):null;
  const issues:PersonImportIssue[]=[];
  if(!nameKey(name))issues.push('NAME_REQUIRED');
  else if(name.length>200||hasSourceControls(record[0]!))issues.push('NAME_INVALID');
  if(email.length>254||hasSourceControls(record[1]!)||(email&&!emailSyntax.test(email)))issues.push('EMAIL_INVALID');
  if(phone.length>80||hasSourceControls(record[2]!)||(phone&&!normalizedPhone))issues.push('PHONE_INVALID');
  if(issues.length){errors.push({row,issues});continue;}
  addIndex(names,nameKey(name),row);
  if(email)addIndex(emails,emailKey(email),row);
  if(normalizedPhone)addIndex(phones,normalizedPhone,row);
  rows.push({row,name,email:email||null,phone:phone||null,normalizedPhone,sameNameRows:[],sameEmailRows:[],sharedPhoneRows:[]});
 }
 for(const r of rows){
  r.sameNameRows=relatedRows(names,nameKey(r.name),r.row);
  if(r.email)r.sameEmailRows=relatedRows(emails,emailKey(r.email),r.row);
  if(r.normalizedPhone)r.sharedPhoneRows=relatedRows(phones,r.normalizedPhone,r.row);
 }
 return {ok:true,rows,errors};
}
