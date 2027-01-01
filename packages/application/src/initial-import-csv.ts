/** Shared bounded CSV source preview, independent of entity, service and persistence. */
const MAX_ROWS=5000, MAX_BYTES=2*1024*1024;
export type ImportFileIssue='FILE_SIZE'|'CSV_SYNTAX'|'HEADER'|'ROW_LIMIT'|'EMPTY';
/** Strict comma-separated records; quoted fields and escaped quotes, CRLF/LF.
 * No source data in errors. A logical record number includes the header. */
export function parseCsv(text:string):string[][]|ImportFileIssue {
 return parseRecords(text,',');
}

function parseRecords(text:string,delimiter:','|'\t'):string[][]|ImportFileIssue {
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
  if(c===delimiter){endField();continue;}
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

export function excelPasteToCsv(text:string,headers:readonly string[]):
 {ok:true;csv:string}|{ok:false;issue:ImportFileIssue} {
 const records=parseRecords(text,'\t');
 if(typeof records==='string')return {ok:false,issue:records};
 const header=records[0];
 if(!header||header.length!==headers.length||header.some((value,i)=>value!==headers[i]))
  return {ok:false,issue:'HEADER'};
 if(records.length===1)return {ok:false,issue:'EMPTY'};
 if(records.some(row=>row.length!==headers.length||row.some(hasSourceControls)))
  return {ok:false,issue:'CSV_SYNTAX'};
 const csv=encodeImportCsv(records);
 if(csv.length>MAX_BYTES||new TextEncoder().encode(csv).length>MAX_BYTES)
  return {ok:false,issue:'FILE_SIZE'};
 return {ok:true,csv};
}

export function encodeImportCsv(records:readonly (readonly string[])[]):string {
 return records.map(row=>row.map(value=>'"'+value.replaceAll('"','""')+'"').join(',')).join('\n');
}

export function addIndex(map:Map<string,number[]>,key:string,row:number){
 const list=map.get(key);
 if(list)list.push(row);else map.set(key,[row]);
}


export function readImportRecords(text:string,headers:readonly string[]):string[][]|ImportFileIssue {
 const records=parseCsv(text);
 if(typeof records==='string')return records;
 const header=records[0];
 if(!header||header.length!==headers.length||header.some((v,i)=>v!==headers[i]))return 'HEADER';
 if(records.length===1)return 'EMPTY';
 return records;
}

export const hasSourceControls=(text:string)=>/[\u0000-\u001F\u007F-\u009F]/u.test(text);
export function relatedRows(map:Map<string,number[]>,key:string,row:number):number[]{
 return (map.get(key)??[]).slice(0,21).filter(n=>n!==row).slice(0,20);
}
