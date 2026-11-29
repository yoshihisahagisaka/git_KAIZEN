import {normalizeCompany,normalizePhone} from '../../domain/src/contact-match.js';

/** Standardized source template, not a SONIX vendor schema or a write command. */
export const CUSTOMER_IMPORT_HEADERS = ['企業名','電話番号'] as const;
const MAX_ROWS=5000, MAX_BYTES=2*1024*1024;
export type ImportIssue='COLUMN_COUNT'|'COMPANY_REQUIRED'|'COMPANY_INVALID'|'PHONE_INVALID';
export type ImportFileIssue='FILE_SIZE'|'CSV_SYNTAX'|'HEADER'|'ROW_LIMIT'|'EMPTY';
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

/** Strict comma-separated records; quoted fields and escaped quotes, CRLF/LF.
 * No source data in errors. A logical record number includes the header. */
function parseCsv(text:string):string[][]|ImportFileIssue {
 if(text.length>MAX_BYTES||new TextEncoder().encode(text).length>MAX_BYTES)return 'FILE_SIZE';
 const records:string[][]=[];
 let fields:string[]=[], field='',state:'START'|'BARE'|'QUOTED'|'CLOSED'='START';
 const endField=()=>{fields.push(field);field='';state='START';};
 const endRecord=()=>{endField();records.push(fields);fields=[];};
 const input=text.replace(/^\uFEFF/u,'');
 for(let i=0;i<input.length;i++){
  const c=input[i]!;
  if(state==='QUOTED'){
   if(c==='"'){
    if(input[i+1]==='"'){field+='"';i++;}
    else state='CLOSED';
   }else field+=c;
   continue;
  }
  if(c===','){endField();continue;}
  if(c==='\n'||c==='\r'){
   if(c==='\r'){if(input[i+1]!=='\n')return 'CSV_SYNTAX';i++;}
   endRecord();
   if(records.length>MAX_ROWS+1)return 'ROW_LIMIT';
   continue;
  }
  if(state==='CLOSED')return 'CSV_SYNTAX';
  if(c==='"'){
   if(state!=='START')return 'CSV_SYNTAX';
   state='QUOTED';continue;
  }
  field+=c;state='BARE';
 }
 if(state==='QUOTED')return 'CSV_SYNTAX';
 if(fields.length||field.length||state==='CLOSED')endRecord();
 if(records.length>MAX_ROWS+1)return 'ROW_LIMIT';
 return records;
}

function addIndex(map:Map<string,number[]>,key:string,row:number){
 const list=map.get(key);
 if(list)list.push(row);else map.set(key,[row]);
}

/** Pure preview. Names and phone matches are hints, never identity or Authority.
 * Does not read/write Registry, create Work, or verify source claims. */
export function previewCustomerImport(text:string):CustomerImportPreview {
 const records=parseCsv(text);
 if(typeof records==='string')return {ok:false,issue:records};
 const header=records[0];
 if(!header||header.length!==2||header.some((v,i)=>v!==CUSTOMER_IMPORT_HEADERS[i]))return {ok:false,issue:'HEADER'};
 if(records.length===1)return {ok:false,issue:'EMPTY'};
 const rows:CustomerImportRow[]=[],errors:{row:number;issues:ImportIssue[]}[]=[];
 const names=new Map<string,number[]>(),phones=new Map<string,number[]>();
 const controls=/[\u0000-\u001F\u007F-\u009F]/u;
 for(let i=1;i<records.length;i++){
  const record=records[i]!, row=i+1;
  if(record.length!==2){errors.push({row,issues:['COLUMN_COUNT']});continue;}
  const company=record[0]!.trim(),phone=record[1]!.trim(),key=normalizeCompany(company);
  const normalizedPhone=phone?normalizePhone(phone):null;
  const issues:ImportIssue[]=[];
  if(!company||!key)issues.push('COMPANY_REQUIRED');
  else if(company.length>200||controls.test(record[0]!))issues.push('COMPANY_INVALID');
  if(phone.length>80||controls.test(record[1]!)||(phone&&!normalizedPhone))issues.push('PHONE_INVALID');
  if(issues.length){errors.push({row,issues});continue;}
  addIndex(names,key,row);
  if(normalizedPhone)addIndex(phones,normalizedPhone,row);
  rows.push({row,company,phone:phone||null,normalizedPhone,sameNameRows:[],sharedPhoneRows:[]});
 }
 // Keep references bounded: expose up to 20 other row numbers per hint.
 for(const r of rows){
  r.sameNameRows=(names.get(normalizeCompany(r.company))??[]).slice(0,21).filter(n=>n!==r.row).slice(0,20);
  if(r.normalizedPhone)r.sharedPhoneRows=(phones.get(r.normalizedPhone)??[]).slice(0,21).filter(n=>n!==r.row).slice(0,20);
 }
 return {ok:true,rows,errors};
}
