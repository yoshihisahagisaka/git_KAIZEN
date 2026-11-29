import {normalizeCompany} from '../../domain/src/contact-match.js';
import type {CustomerImportPreview,CustomerImportRow} from './customer-import-preview.js';
import type {PersonImportPreview,PersonImportRow} from './person-import-preview.js';

/** A human review plan, never a permission or an executable mutation payload. */
export type ImportChoice=
 | {kind:'HOLD'}
 | {kind:'REUSE';entityId:string}
 | {kind:'NEW';reason:string};
export interface ImportMatch {row:number;candidateIds:readonly string[];tooMany:boolean}
export type ImportReviewSource=
 | {kind:'ORGANIZATION';preview:CustomerImportPreview}
 | {kind:'PERSON';preview:PersonImportPreview;organizationId:string|null};
export type PlanIssue='INVALID_SOURCE'|'INVALID_ROW'|'DUPLICATE_CHOICE'|'MISSING_ORGANIZATION'|'LOOKUP_REQUIRED'|'AMBIGUOUS_LOOKUP'|'INVALID_TARGET'|'NEW_REASON_REQUIRED'|'DUPLICATE_NEW_NAME'|'DUPLICATE_TARGET';
export interface PlannedRow {
 row:number; kind:'NEW'|'REUSE'; entityId:string|null; name:string;
 sourceEmail:string|null; sourcePhone:string|null; normalizedPhone:string|null;
 reason:string|null;
 // New records are proposals; no contact fact is verified by the upload.
 verification:'UNVERIFIED';
}
export type InitialImportPlan={ok:false;issue:PlanIssue;row?:number}
 | {ok:true;kind:'ORGANIZATION'|'PERSON';organizationId:string|null;
    rows:PlannedRow[];heldRows:number[];invalidRows:number[];unreviewedRows:number[]};

const keyFor=(kind:ImportReviewSource['kind'],row:CustomerImportRow|PersonImportRow)=>
 kind==='ORGANIZATION'&&'company' in row?normalizeCompany(row.company):
 'name' in row?row.name.normalize('NFKC').replace(/\s/gu,'').toLowerCase():'';
const fail=(issue:PlanIssue,row?:number):InitialImportPlan=>row===undefined?{ok:false,issue}:{ok:false,issue,row};

/** Choices are explicit; missing is not HOLD or NEW. Candidate IDs are
 * UI hints only. A future server commit must re-parse, re-resolve and authorize. */
export function buildInitialImportPlan(source:ImportReviewSource,
 choices:readonly {row:number;choice:ImportChoice}[],matches:readonly ImportMatch[]):InitialImportPlan {
 if(!source.preview.ok)return fail('INVALID_SOURCE');
 const org=source.kind==='PERSON'?source.organizationId:null;
 if(source.kind==='PERSON'&&!org)return fail('MISSING_ORGANIZATION');
 const rows=source.preview.rows;
 const byRow=new Map(rows.map(r=>[r.row,r] as const));
 const byChoice=new Map<number,ImportChoice>();
 for(const entry of choices){
  if(!byRow.has(entry.row))return fail('INVALID_ROW',entry.row);
  if(byChoice.has(entry.row))return fail('DUPLICATE_CHOICE',entry.row);
  byChoice.set(entry.row,entry.choice);
 }
 const byMatch=new Map<number,ImportMatch>();
 for(const m of matches){
  if(!byRow.has(m.row)||byMatch.has(m.row))return fail('INVALID_ROW',m.row);
  byMatch.set(m.row,m);
 }
 const planned:PlannedRow[]=[],heldRows:number[]=[],unreviewedRows:number[]=[];
 const newNames=new Set<string>(),targets=new Set<string>();
 for(const r of rows){
  const choice=byChoice.get(r.row);
  if(!choice){unreviewedRows.push(r.row);continue;}
  if(choice.kind==='HOLD'){heldRows.push(r.row);continue;}
  const match=byMatch.get(r.row);
  if(!match)return fail('LOOKUP_REQUIRED',r.row);
  if(match.tooMany)return fail('AMBIGUOUS_LOOKUP',r.row);
  if(choice.kind==='REUSE'){
   if(!choice.entityId||!match.candidateIds.includes(choice.entityId))return fail('INVALID_TARGET',r.row);
   if(targets.has(choice.entityId))return fail('DUPLICATE_TARGET',r.row);
   targets.add(choice.entityId);
  }else{
   if(!choice.reason.trim()||choice.reason.length>1000)return fail('NEW_REASON_REQUIRED',r.row);
   const key=keyFor(source.kind,r);
   if(newNames.has(key))return fail('DUPLICATE_NEW_NAME',r.row);
   newNames.add(key);
  }
  planned.push({row:r.row,kind:choice.kind,entityId:choice.kind==='REUSE'?choice.entityId:null,
   name:'company' in r?r.company:r.name,sourceEmail:'email' in r?r.email:null,
   sourcePhone:r.phone,normalizedPhone:r.normalizedPhone,reason:choice.kind==='NEW'?choice.reason.trim():null,
   verification:'UNVERIFIED'});
 }
 return {ok:true,kind:source.kind,organizationId:org,rows:planned,heldRows,
  invalidRows:source.preview.errors.map(r=>r.row),unreviewedRows};
}
