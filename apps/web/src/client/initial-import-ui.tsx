import {useEffect,useRef,useState} from 'react';
import {api} from './api.js';
import {previewCustomerImport,type CustomerImportPreview} from '../../../../packages/application/src/customer-import-preview.js';
import {previewPersonImport,type PersonImportPreview} from '../../../../packages/application/src/person-import-preview.js';
import {buildInitialImportPlan,type ImportChoice} from '../../../../packages/application/src/initial-import-plan.js';
import type {MemberCandidate} from '../../../../packages/domain/src/contact-match.js';

type Preview={kind:'ORGANIZATION';result:CustomerImportPreview}|{kind:'PERSON';result:PersonImportPreview};
type Match={row:number;items:MemberCandidate[];tooMany:boolean};
const PAGE=10;
const fileIssues={FILE_SIZE:'ファイル容量が上限を超えています。',CSV_SYNTAX:'CSVの形式が正しくありません。',HEADER:'取込種類とヘッダーが一致しません。',ROW_LIMIT:'5000行を超えています。',EMPTY:'データ行がありません。'};
const rowIssues={COLUMN_COUNT:'列数不一致',COMPANY_REQUIRED:'企業名必須',COMPANY_INVALID:'企業名不正',NAME_REQUIRED:'氏名必須',NAME_INVALID:'氏名不正',EMAIL_INVALID:'メールアドレス不正',PHONE_INVALID:'電話番号不正'};
const matchLabel={EXACT:'企業名一致',PARTIAL:'企業名部分一致',SIMILAR:'企業名類似',NONE:''};

/** Local file content stays in component memory; only explicit, paged hints
 * go to the authorized API. Nothing here commits or verifies a record. */
export function InitialImportEntry({csrf,serviceId}:{csrf:string;serviceId:string}){
 const [eligible,setEligible]=useState(false),[open,setOpen]=useState(false);
 const base='/api/scoped/initial-import/services/'+encodeURIComponent(serviceId);
 useEffect(()=>{
  let live=true;setEligible(false);setOpen(false);
  api<{eligible:true}>(base+'/eligibility').then(r=>{if(live)setEligible(r.eligible===true);}).catch(()=>{if(live)setEligible(false);});
  return()=>{live=false;};
 },[base,csrf]);
 if(!eligible)return null;
 return <section className="card" aria-label="初期情報インポート">
  <button type="button" className="secondary" onClick={()=>setOpen(!open)}>{open?'初期情報インポートを閉じる':'初期情報インポート'}</button>
  {open&&<InitialImportPreviewPanel csrf={csrf} base={base}/>}
 </section>;
}
function InitialImportPreviewPanel({csrf,base}:{csrf:string;base:string}){
 const [kind,setKind]=useState<'ORGANIZATION'|'PERSON'>('ORGANIZATION');
 const [preview,setPreview]=useState<Preview|null>(null),[page,setPage]=useState(0);
 const [matches,setMatches]=useState<Match[]|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [reviewMatches,setReviewMatches]=useState<Record<number,Match>>({}),[choices,setChoices]=useState<Record<number,ImportChoice>>({});
 const revision=useRef(0),input=useRef<HTMLInputElement>(null);
 useEffect(()=>()=>{revision.current++;},[]);
 function clear(){
  revision.current++;setPreview(null);setMatches(null);setReviewMatches({});setChoices({});setPage(0);setError('');setBusy(false);
  if(input.current)input.current.value='';
 }
 async function read(file:File|undefined){
  const token=++revision.current;setPreview(null);setMatches(null);setReviewMatches({});setChoices({});setPage(0);setError('');setBusy(false);
  if(!file)return;
  if(file.size>2*1024*1024){setError(fileIssues.FILE_SIZE);return;}
  setBusy(true);
  try{
   const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
   if(revision.current!==token)return;
   setPreview(kind==='ORGANIZATION'?{kind,result:previewCustomerImport(text)}:{kind,result:previewPersonImport(text)});
  }catch{if(revision.current===token)setError('UTF-8のCSVファイルを読み込めませんでした。');}
  finally{if(revision.current===token)setBusy(false);}
 }
 const valid=preview?.result.ok?preview.result:null;
 const rows=valid?.rows.slice(page*PAGE,(page+1)*PAGE)??[];
 async function lookup(){
  if(busy||preview?.kind!=='ORGANIZATION'||!preview.result.ok)return;
  const selected=preview.result.rows.slice(page*PAGE,(page+1)*PAGE);
  if(!selected.length)return;
  const token=++revision.current;setBusy(true);setMatches(null);setError('');
  try{
   const result=await api<{rows:Match[]}>(base+'/organization-candidates',csrf,{rows:selected.map(r=>({row:r.row,company:r.company,phone:r.phone??''}))});
   if(revision.current!==token)return;
   if(result.rows.length!==selected.length||result.rows.some((r,i)=>r.row!==selected[i]?.row))throw Error('Unexpected match rows');
   setMatches(result.rows);
   setReviewMatches(old=>({...old,...Object.fromEntries(result.rows.map(r=>[r.row,r]))}));
   setChoices(old=>{const next={...old};for(const r of result.rows)delete next[r.row];return next;});
  }catch{if(revision.current===token)setError('既存企業を照合できませんでした。権限とサービスを確認してください。');}
  finally{if(revision.current===token)setBusy(false);}
 }
 function move(next:number){revision.current++;setPage(next);setMatches(null);setError('');setBusy(false);}
 const plan=preview?.kind==='ORGANIZATION'&&preview.result.ok?buildInitialImportPlan({kind:'ORGANIZATION',preview:preview.result},Object.entries(choices).map(([row,choice])=>({row:Number(row),choice})),Object.values(reviewMatches).map(m=>({row:m.row,candidateIds:m.items.map(c=>c.organizationId),tooMany:m.tooMany}))):null;
 function choose(row:number,value:string){setChoices(old=>{const next={...old};if(value==='')delete next[row];else if(value==='HOLD')next[row]={kind:'HOLD'};else if(value==='NEW')next[row]={kind:'NEW',reason:''};else if(value.startsWith('REUSE:'))next[row]={kind:'REUSE',entityId:value.slice(6)};return next;});}
 return <div>
  <h2>初期情報インポート</h2>
  <p>取込内容の確認のみです。登録・本人確認・サービス加入・権限付与は行いません。</p>
  <label>情報の種類 <select value={kind} onChange={e=>{clear();setKind(e.target.value==='PERSON'?'PERSON':'ORGANIZATION');}}>
   <option value="ORGANIZATION">企業情報</option><option value="PERSON">人物・社員情報</option>
  </select></label>
  <p>CSV（UTF-8、最大5000行・2MiB） ヘッダー: {kind==='ORGANIZATION'?'企業名,電話番号':'氏名,メールアドレス,電話番号'}</p>
  <label>取込ファイル <input ref={input} type="file" accept=".csv,text/csv" onChange={e=>void read(e.currentTarget.files?.[0])}/></label>
  <button type="button" className="secondary" onClick={clear}>内容をクリア</button>
  {busy&&<p role="status">確認しています…</p>}{error&&<p role="alert">{error}</p>}
  {preview&&!preview.result.ok&&<p role="alert">{fileIssues[preview.result.issue]}</p>}
  {valid&&<>
   <p role="status">確認対象 {valid.rows.length} 行 / 入力エラー {valid.errors.length} 行</p>
   {!!valid.errors.length&&<details><summary>入力エラー（先頭100件）</summary><ul>{valid.errors.slice(0,100).map(r=><li key={r.row}>{r.row} 行: {r.issues.map(i=>rowIssues[i]).join('、')}</li>)}</ul></details>}
   <p>同名・同一連絡先は候補です。自動統合しません。関連行番号は各最大20件です。</p>
   {kind==='PERSON'&&<p>社員の既存登録情報との照合・登録は未対応です。所属企業・権限の選択は次の段階で実装します。</p>}
   {plan&&<section aria-label="登録候補の確認結果"><h3>登録候補の確認状況</h3>{plan.ok?<p>登録候補 {plan.rows.length} 行 / 保留 {plan.heldRows.length} 行 / 未確認 {plan.unreviewedRows.length} 行 / 入力エラー {plan.invalidRows.length} 行</p>:<p role="alert">確認内容を見直してください（{plan.row??'—'} 行）。同じ対象への重複登録候補や理由未入力は確定できません。</p>}<p>ここでは登録候補を整理するだけです。既存の企業情報は変更されません。</p></section>}
   {!!rows.length&&<>
    {kind==='ORGANIZATION'&&<button type="button" disabled={busy} onClick={()=>void lookup()}>表示中の企業を既存顧客と照合</button>}
    <div style={{overflowX:'auto'}}><table><thead><tr><th>行</th><th>名称</th><th>連絡先</th><th>ファイル内候補</th>{kind==='ORGANIZATION'&&<><th>既存企業候補</th><th>登録候補の確認</th></>}</tr></thead>
    <tbody>{rows.map(r=>{
     const m=matches?.find(x=>x.row===r.row)??reviewMatches[r.row];
     const choice=choices[r.row];
     return <tr key={r.row}><td>{r.row}</td><td>{'company' in r?r.company:r.name}</td>
      <td>{'email' in r&&<div>{r.email??'未入力'}</div>}{r.phone??'未入力'}</td>
      <td>{r.sameNameRows.length>0&&<div>同名: {r.sameNameRows.join(', ')}</div>}
       {'sameEmailRows' in r&&r.sameEmailRows.length>0&&<div>メール: {r.sameEmailRows.join(', ')}</div>}
       {r.sharedPhoneRows.length>0&&<div>電話: {r.sharedPhoneRows.join(', ')}</div>}</td>
      {kind==='ORGANIZATION'&&<td>{!m?'未照合':<>{m.tooMany&&<p>候補上限超過・追加確認が必要</p>}
       {!m.items.length&&!m.tooMany&&<p>許可された提供先に候補なし（未登録とは限りません）</p>}
       <ul>{m.items.map(c=><li key={c.organizationId}>{c.name} {matchLabel[c.nameEvidence]}{c.phoneMatch?' 電話番号一致':''}</li>)}</ul></>}</td>}
      {kind==='ORGANIZATION'&&<td>
       <label>{r.row} 行の確認<select disabled={busy} value={choice?.kind==='REUSE'?'REUSE:'+choice.entityId:choice?.kind??''} onChange={e=>choose(r.row,e.target.value)}>
        <option value="">未確認</option><option value="HOLD">保留</option>
        {m&&!m.tooMany&&<><option value="NEW">新規登録候補（要確認）</option>{m.items.map(c=><option key={c.organizationId} value={'REUSE:'+c.organizationId}>既存企業を再利用：{c.name}</option>)}</>}
       </select></label>
       {choice?.kind==='NEW'&&<label>新規と判断する理由<input maxLength={1000} value={choice.reason} disabled={busy} onChange={e=>setChoices(old=>({...old,[r.row]:{kind:'NEW',reason:e.target.value}}))}/></label>}
      </td>}
     </tr>;
    })}</tbody></table></div>
    <button type="button" className="secondary" disabled={busy||page===0} onClick={()=>move(page-1)}>前へ</button>
    <span> {page+1} / {Math.ceil(valid.rows.length/PAGE)} </span>
    <button type="button" className="secondary" disabled={busy||(page+1)*PAGE>=valid.rows.length} onClick={()=>move(page+1)}>次へ</button>
   </>}
  </>}
 </div>;
}
