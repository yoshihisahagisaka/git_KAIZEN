import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api,ApiError} from './api.js';
import {previewCustomerImport,CUSTOMER_IMPORT_HEADERS,type CustomerImportPreview} from '../../../../packages/application/src/customer-import-preview.js';
import {previewPersonImport,PERSON_IMPORT_HEADERS,type PersonImportPreview,type PersonImportRow} from '../../../../packages/application/src/person-import-preview.js';
import {excelPasteToCsv,encodeImportCsv,parseCsv} from '../../../../packages/application/src/initial-import-csv.js';
import type {AffiliatedPersonInput,AffiliatedPersonQueuePage} from '../../../../packages/application/src/affiliated-person-contract.js';
import {PersonQueue} from './affiliated-person-management.js';
import {buildInitialImportPlan,type ImportChoice} from '../../../../packages/application/src/initial-import-plan.js';
import type {InitialImportQueuePage,InitialImportProposalRow} from '../../../../packages/application/src/initial-import-contract.js';
import {InitialImportQueue} from './initial-import-queue.js';
import type {MemberCandidate} from '../../../../packages/domain/src/contact-match.js';

type Preview={kind:'ORGANIZATION';result:CustomerImportPreview}|{kind:'PERSON';result:PersonImportPreview};
type Match={row:number;items:(MemberCandidate&{enrollRequired?:boolean})[];tooMany:boolean};
const PAGE=10;
const personBase='/api/scoped/registry/contact-management/people';
const extendedHeaders={ORGANIZATION:['企業名','電話番号','担当者名','メールアドレス'],
 PERSON:['氏名','社員番号','電話番号','メールアドレス']};
type ContractOrganization={id:string;name:string;contractProfileId:string};

function PersonImportProposals({csrf,serviceId,organization,rows,extras,onRegistryChanged}:{
 csrf:string;serviceId:string;organization:ContractOrganization;rows:PersonImportRow[];extras:Record<number,string[]>;
 onRegistryChanged:()=>void;
}){
 const [selection,setSelection]=useState<number[]>([]),[source,setSource]=useState(''),[reason,setReason]=useState('');
 const [revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[allowed,setAllowed]=useState(false);
 const [result,setResult]=useState<Record<number,string>>({});
 const [uncertainRow,setUncertainRow]=useState<number|null>(null);
 const pending=useRef<Map<number,AffiliatedPersonInput>>(new Map());
 const queueUrl=personBase+'/queue?'+new URLSearchParams({serviceId,organizationId:organization.id});
 useEffect(()=>{
  let live=true;
  void api<AffiliatedPersonQueuePage>(queueUrl+'&mode=OWN&limit=1').then(page=>{
   if(live)setAllowed(page.canPropose);
  }).catch(()=>{if(live)setAllowed(false);});
  return()=>{live=false;};
 },[queueUrl]);
 async function submit(){
  if(!allowed||busy||uncertainRow!==null||!source.trim()||!reason.trim()||!selection.length)return;
  const targets=rows.filter(row=>selection.includes(row.row)&&!result[row.row]);
  if(!targets.length||!window.confirm(`${organization.name}への${targets.length}件の新規人物登録を申請しますか？`))return;
  setBusy(true);
  try{
   for(const row of targets){
    const input:AffiliatedPersonInput=pending.current.get(row.row)??{
     requestId:crypto.randomUUID(),serviceId,contractProfileId:organization.contractProfileId,
     organizationId:organization.id,displayName:row.name,email:row.email,
     lifecycleStatus:'ACTIVE',distinctPersonConfirmed:false,sourceLabel:source.trim(),reason:reason.trim(),
    };
    pending.current.set(row.row,input);
    try{
     const reply=await api<{changeId:string;status:string}>(personBase+'/proposals',csrf,input);
     if(!reply.changeId||reply.status!=='PROPOSED')throw Error('Unexpected proposal response');
     setResult(value=>({...value,[row.row]:'確認待ち'}));
    }catch(error){
     const status=error instanceof ApiError&&error.status<500?'登録候補・権限を再確認':'結果不明・申請履歴を確認';
     setResult(value=>({...value,[row.row]:status}));
     if(status==='結果不明・申請履歴を確認')setUncertainRow(row.row);
     break;
    }
   }
  }finally{setBusy(false);setRevision(value=>value+1);}
 }
 return <section aria-label="個人取込の登録申請">
  <p>所属企業：{organization.name}。新規として選んだ行だけを申請し、別担当者が確認します。</p>
  {!allowed&&<p>この契約先企業に対する個人の登録申請権限がありません。</p>}
  <label>情報の出所<input maxLength={200} value={source} onChange={event=>setSource(event.target.value)}/></label>
  <label>登録理由<input maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)}/></label>
  <ul>{rows.map(row=><li key={row.row}>
   <label><input type="checkbox" disabled={!allowed||busy||!!result[row.row]} checked={selection.includes(row.row)}
    onChange={event=>setSelection(value=>event.target.checked?[...value,row.row]:value.filter(item=>item!==row.row))}/>
    {row.name}を新規登録として申請</label>
   {result[row.row]&&<span>／{result[row.row]}</span>}
   {row.phone&&<span>／追加連絡先確認待ち</span>}
   {extras[row.row]?.[0]&&<span>／社員番号：利用システムの指定待ち</span>}
  </li>)}</ul>
  {uncertainRow!==null&&<p role="alert">{uncertainRow}行の申請結果を下の申請履歴で照合してください。
   <button type="button" onClick={()=>{
    if(window.confirm('申請履歴で結果を確認しましたか？ この行を再送せず、未実行の行だけを続けます。'))setUncertainRow(null);
   }}>履歴確認済み</button></p>}
  <button type="button" disabled={!allowed||busy||uncertainRow!==null||!source.trim()||!reason.trim()||
   !rows.some(row=>selection.includes(row.row)&&!result[row.row])} onClick={()=>void submit()}>選択した個人を申請</button>
  <PersonQueue csrf={csrf} url={queueUrl} mode="OWN" revision={revision} disabled={busy}
   onBusy={()=>{}} onChanged={()=>setRevision(value=>value+1)} onAttach={async item=>{
    const result=await api<{id:string}>('/api/admin/operational-setup/person-recipient',csrf,
     {serviceId,personId:item.personId,recipientId:crypto.randomUUID(),reason:'確認済みの個人取込を利用者候補に追加'});
    if(!result.id)throw Error('Missing recipient read-back');
    onRegistryChanged();
   }}/>
 </section>;
}
const fileIssues={FILE_SIZE:'ファイル容量が上限を超えています。',CSV_SYNTAX:'CSVの形式が正しくありません。',HEADER:'取込種類とヘッダーが一致しません。',ROW_LIMIT:'5000行を超えています。',EMPTY:'データ行がありません。'};
const rowIssues={COLUMN_COUNT:'列数不一致',COMPANY_REQUIRED:'企業名必須',COMPANY_INVALID:'企業名不正',NAME_REQUIRED:'氏名必須',NAME_INVALID:'氏名不正',EMAIL_INVALID:'メールアドレス不正',PHONE_INVALID:'電話番号不正'};
const matchLabel={EXACT:'企業名一致',PARTIAL:'企業名部分一致',SIMILAR:'企業名類似',NONE:''};

/** Local file content stays in component memory; only explicit, paged hints
 * go to the authorized API. Nothing here commits or verifies a record. */
export function InitialImportEntry({csrf,serviceId,contractOrganization,onRegistryChanged}:{
 csrf:string;serviceId:string;contractOrganization?:ContractOrganization;onRegistryChanged?:()=>void;
}){
 const [permission,setPermission]=useState<{canPropose:boolean;canReview:boolean}|null>(null),[open,setOpen]=useState(false);
 const [queueRevision,setQueueRevision]=useState(0);
 const base='/api/scoped/initial-import/services/'+encodeURIComponent(serviceId);
 useEffect(()=>{
  let live=true;setPermission(null);setOpen(false);
  api<InitialImportQueuePage>(base+'/queue?mode=OWN&limit=1').then(r=>{if(live)setPermission({canPropose:r.canPropose,canReview:r.canReview});}).catch(()=>{if(live)setPermission(null);});
  return()=>{live=false;};
 },[base,csrf]);
 if(!permission?.canPropose&&!permission?.canReview)return null;
 return <section className="card" aria-label="初期情報インポート">
  {permission.canPropose&&<><button type="button" className="secondary" onClick={()=>{if(!open||window.confirm('取込画面を閉じますか？未送信の入力や結果不明の申請は失われます。送信済みの申請は申請履歴で確認できます。'))setOpen(!open);}}>{open?'会員企業登録・CSV取込を閉じる':'会員企業登録・CSV取込'}</button>
   {open&&<InitialImportPreviewPanel csrf={csrf} base={base} serviceId={serviceId}
    contractOrganization={contractOrganization} onRegistryChanged={()=>onRegistryChanged?.()}
    onSubmitted={()=>setQueueRevision(v=>v+1)}/>}
   <InitialImportQueue csrf={csrf} base={base} mode="OWN" revision={queueRevision}/>
  </>}
  {permission.canReview&&<InitialImportQueue csrf={csrf} base={base} mode="REVIEW" revision={queueRevision}
   onConfirmed={()=>onRegistryChanged?.()}/>}
  {contractOrganization&&<PersonQueue csrf={csrf} url={personBase+'/queue?'+new URLSearchParams({
   serviceId,organizationId:contractOrganization.id,
  })} mode="REVIEW" revision={queueRevision} disabled={false} onBusy={()=>{}} onChanged={()=>setQueueRevision(v=>v+1)}/>}
 </section>;
}

function InitialImportPreviewPanel({csrf,base,serviceId,contractOrganization,onSubmitted,onRegistryChanged}:{
 csrf:string;base:string;serviceId:string;contractOrganization:ContractOrganization|undefined;
 onSubmitted:()=>void;onRegistryChanged:()=>void;
}){
 const [kind,setKind]=useState<'ORGANIZATION'|'PERSON'>('ORGANIZATION');
 const [excelPaste,setExcelPaste]=useState('');
 const [extended,setExtended]=useState(false);
 const [extras,setExtras]=useState<Record<number,string[]>>({});
 const [personName,setPersonName]=useState(''),[personMail,setPersonMail]=useState('');
 const [manualCompany,setManualCompany]=useState(''),[manualPhone,setManualPhone]=useState('');
 const [preview,setPreview]=useState<Preview|null>(null),[page,setPage]=useState(0);
 const [sourceRevision,setSourceRevision]=useState(0);
 const [matches,setMatches]=useState<Match[]|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [reviewMatches,setReviewMatches]=useState<Record<number,Match>>({}),[choices,setChoices]=useState<Record<number,ImportChoice>>({});
 const [sourceLabel,setSourceLabel]=useState(''),[phoneChoices,setPhoneChoices]=useState<Record<number,boolean>>({});
 const [submitted,setSubmitted]=useState<Record<number,string>>({}),[notice,setNotice]=useState('');
 const [retryPending,setRetryPending]=useState(false);
 const pending=useRef<{sourceLabel:string;rows:InitialImportProposalRow[]}|null>(null);
 const inFlight=useRef(false);
 const revision=useRef(0),input=useRef<HTMLInputElement>(null);
 useEffect(()=>()=>{revision.current++;},[]);
 function clear(){
  if(inFlight.current||retryPending)return;
  pending.current=null;setSourceLabel('');setPhoneChoices({});setSubmitted({});setNotice('');
  revision.current++;setPreview(null);setMatches(null);setReviewMatches({});setChoices({});setPage(0);setError('');setBusy(false);
  if(input.current)input.current.value='';
  setManualCompany('');setManualPhone('');
  setExcelPaste('');
  setExtras({});
 }
 function previewText(text:string){
  setSourceRevision(value=>value+1);
  const headers=kind==='ORGANIZATION'?CUSTOMER_IMPORT_HEADERS:PERSON_IMPORT_HEADERS;
  if(extended){
   const records=parseCsv(text);
   if(typeof records==='string'){setError(fileIssues[records]);return;}
   const expected=extendedHeaders[kind];
   if(!records[0]||records[0].length!==expected.length||records[0].some((value,i)=>value!==expected[i])){
    setError(fileIssues.HEADER);return;
   }
   const source=records.slice(1);
   if(source.some(row=>row.length!==expected.length||
    (kind==='ORGANIZATION'&&row[3]!.trim()&&!row[2]!.trim()))){
    setError('追加列の形式を確認してください。担当者メールを指定する場合は担当者名が必要です。');return;
   }
   setExtras(Object.fromEntries(source.map((row,i)=>[i+2,kind==='ORGANIZATION'?row.slice(2):[row[1]!]])));
   text=encodeImportCsv([headers,...source.map(row=>kind==='ORGANIZATION'?row.slice(0,2):[row[0]!,row[3]!,row[2]!])]);
  }
  setPreview(kind==='ORGANIZATION'?{kind,result:previewCustomerImport(text)}:{kind,result:previewPersonImport(text)});
 }
 function previewExcel(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy||inFlight.current||retryPending)return;
  const converted=excelPasteToCsv(excelPaste,extended?extendedHeaders[kind]:
   kind==='ORGANIZATION'?CUSTOMER_IMPORT_HEADERS:PERSON_IMPORT_HEADERS);
  if(!converted.ok){setError(fileIssues[converted.issue]);return;}
  clear();
  previewText(converted.csv);
 }
 async function read(file:File|undefined){
  if(inFlight.current||retryPending)return;
  pending.current=null;setSourceLabel('');setPhoneChoices({});setSubmitted({});setNotice('');
  const token=++revision.current;setPreview(null);setMatches(null);setReviewMatches({});setChoices({});setPage(0);setError('');setBusy(false);
  if(!file)return;
  if(file.size>2*1024*1024){setError(fileIssues.FILE_SIZE);return;}
  setBusy(true);
  try{
   const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
   if(revision.current!==token)return;
   previewText(text);
  }catch{if(revision.current===token)setError('UTF-8のCSVファイルを読み込めませんでした。');}
  finally{if(revision.current===token)setBusy(false);}
 }
 const valid=preview?.result.ok?preview.result:null;
 const rows=valid?.rows.slice(page*PAGE,(page+1)*PAGE)??[];
 // Manual registration is a one-row input to the same preview/matching/approval pipeline.
 async function manual(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy||inFlight.current||retryPending||kind!=='ORGANIZATION'||!manualCompany.trim())return;
  const quote=(v:string)=>'"'+v.replaceAll('"','""')+'"';
  const next:Preview={kind:'ORGANIZATION',result:previewCustomerImport(CUSTOMER_IMPORT_HEADERS.join(',')+'\n'+[manualCompany,manualPhone].map(quote).join(',')+'\n')};
  clear();setPreview(next);
  if(next.result.ok&&next.result.rows.length===1&&!next.result.errors.length)await lookup(next,0);
 }
 async function lookup(target:Preview|null=preview,targetPage=page){
  if(busy||retryPending||target?.kind!=='ORGANIZATION'||!target.result.ok)return;
  const selected=target.result.rows.slice(targetPage*PAGE,(targetPage+1)*PAGE);
  if(!selected.length)return;
  const token=++revision.current;setBusy(true);setMatches(null);setError('');
  try{
   const result=await api<{rows:Match[]}>(base+'/organization-candidates',csrf,{rows:selected.map(r=>({row:r.row,company:r.company,phone:r.phone??''}))});
   if(revision.current!==token)return;
   if(result.rows.length!==selected.length||result.rows.some((r,i)=>r.row!==selected[i]?.row))throw Error('Unexpected match rows');
   setMatches(result.rows);
   setReviewMatches(old=>({...old,...Object.fromEntries(result.rows.map(r=>[r.row,r]))}));
   setChoices(old=>{const next={...old};for(const r of result.rows)if(!submitted[r.row])delete next[r.row];return next;});
  }catch{if(revision.current===token)setError('既存企業を照合できませんでした。権限とサービスを確認してください。');}
  finally{if(revision.current===token)setBusy(false);}
 }
 function move(next:number){if(inFlight.current||retryPending)return;revision.current++;setPage(next);setMatches(null);setError('');setBusy(false);}
 const plan=preview?.kind==='ORGANIZATION'&&preview.result.ok?buildInitialImportPlan({kind:'ORGANIZATION',preview:preview.result},Object.entries(choices).filter(([row])=>!submitted[Number(row)]).map(([row,choice])=>({row:Number(row),choice})),Object.values(reviewMatches).map(m=>({row:m.row,candidateIds:m.items.map(c=>c.organizationId),tooMany:m.tooMany}))):null;
 function choose(row:number,value:string){if(submitted[row]||retryPending)return;setChoices(old=>{const next={...old};if(value==='')delete next[row];else if(value==='HOLD')next[row]={kind:'HOLD'};else if(value==='NEW')next[row]={kind:'NEW',reason:''};else if(value.startsWith('REUSE:'))next[row]={kind:'REUSE',entityId:value.slice(6)};return next;});}
 const pagePlan=plan?.ok?plan.rows.filter(r=>rows.some(x=>x.row===r.row)&&!submitted[r.row]):[];
 async function submitPage(){
  if(inFlight.current)return;
  if(!pending.current){
   if(busy||!plan?.ok||!pagePlan.length||!sourceLabel.trim())return;
   if(!window.confirm('表示中の登録候補 '+pagePlan.length+' 件を申請します。まだ登録は確定しません。'))return;
   pending.current={sourceLabel:sourceLabel.trim(),rows:pagePlan.map(r=>({
    requestId:crypto.randomUUID(),row:r.row,name:r.name,phone:r.sourcePhone,existingId:r.entityId,
    addPhone:!!r.sourcePhone&&phoneChoices[r.row]===true,enrollNew:r.kind==='NEW'||reviewMatches[r.row]?.items.find(c=>c.organizationId===r.entityId)?.enrollRequired===true,
    reason:r.reason??(reviewMatches[r.row]?.items.find(c=>c.organizationId===r.entityId)?.enrollRequired?'自身の受付企業を提供先として追加する候補':'既存企業の再利用を選択'),
   }))};
  }
  const payload=pending.current;
  if(new TextEncoder().encode(JSON.stringify(payload)).length>15*1024){pending.current=null;setError('申請内容が大きすぎます。一部を保留にして申請件数を減らしてください。');return;}
  inFlight.current=true;setBusy(true);setRetryPending(true);setError('');setNotice('');
  try{
   const result=await api<{rows:{row:number;changeId:string}[]}>(base+'/proposals',csrf,payload);
   if(result.rows.length!==payload.rows.length||result.rows.some((r,i)=>r.row!==payload.rows[i]?.row||!r.changeId))throw Error('unexpected proposal result');
   setSubmitted(old=>({...old,...Object.fromEntries(result.rows.map(r=>[r.row,r.changeId]))}));
   pending.current=null;setRetryPending(false);setNotice('申請を受け付けました。申請履歴で状態を確認してください。');onSubmitted();
  }catch(error){
   // HTTP 4xx confirms rejection; ambiguous network/5xx keeps same request IDs.
   if(error instanceof ApiError&&error.status>=400&&error.status<500){
    pending.current=null;setRetryPending(false);setError('申請は受け付けられませんでした。入力・権限・重複を確認してください。');
   }else setError('申請結果を確認できません。同じ内容で再送するか、申請履歴を確認してください。');
  }finally{inFlight.current=false;setBusy(false);}
 }
 return <div>
  <h2>会員企業登録・CSV取込</h2>
  <p>企業情報は確認後に登録申請できます。確定には別の権限者の確認が必要です。人物情報はプレビューのみです。</p>
  <label>情報の種類 <select disabled={busy||retryPending} value={kind} onChange={e=>{clear();setKind(e.target.value==='PERSON'?'PERSON':'ORGANIZATION');}}>
   <option value="ORGANIZATION">企業情報</option><option value="PERSON">人物・社員情報</option>
  </select></label>
  <label><input type="checkbox" disabled={busy||retryPending} checked={extended} onChange={event=>{
   clear();setExtended(event.target.checked);
  }}/>追加列のあるテンプレートを使う</label>
  {extended&&<p>ヘッダー：{extendedHeaders[kind].join('、')}</p>}
  {kind==='PERSON'&&contractOrganization&&<form onSubmit={event=>{
   event.preventDefault();if(busy||retryPending)return;
   const result=previewPersonImport(encodeImportCsv([PERSON_IMPORT_HEADERS,[personName,personMail,manualPhone]]));
   clear();setPreview({kind:'PERSON',result});setPersonName('');setPersonMail('');
  }}>
   <h3>個人を1件入力</h3>
   <label>氏名<input value={personName} required maxLength={200} onChange={event=>setPersonName(event.target.value)}/></label>
   <label>メールアドレス<input type="email" value={personMail} onChange={event=>setPersonMail(event.target.value)}/></label>
   <label>電話番号<input type="tel" value={manualPhone} onChange={event=>setManualPhone(event.target.value)}/></label>
   <button disabled={busy||retryPending}>入力した個人を確認</button>
  </form>}
  {kind==='ORGANIZATION'&&<form onSubmit={event=>void manual(event)}>
   <h3>1社ずつ登録</h3>
   <p>選択中の対応サービスへの登録申請です。独立確認で確定するとサービスへの紐づけも完了します。</p>
   <label>企業名<input value={manualCompany} maxLength={200} required disabled={busy||retryPending} onChange={e=>setManualCompany(e.target.value)}/></label>
   <label>電話番号（任意）<input type="tel" value={manualPhone} maxLength={80} disabled={busy||retryPending} onChange={e=>setManualPhone(e.target.value)}/></label>
   <button disabled={busy||retryPending||!manualCompany.trim()}>入力した企業を照合</button>
  </form>}
  <p>CSV（UTF-8、最大5000行・2MiB） ヘッダー: {kind==='ORGANIZATION'?'企業名,電話番号':'氏名,メールアドレス,電話番号'}</p>
  <label>取込ファイル <input ref={input} type="file" disabled={busy||retryPending} accept=".csv,text/csv" onChange={e=>void read(e.currentTarget.files?.[0])}/></label>
  <form onSubmit={previewExcel}>
   <label>Excel貼り付け（ヘッダーを含む） <textarea value={excelPaste} disabled={busy||retryPending}
    onChange={event=>setExcelPaste(event.target.value)}/></label>
   <p>複数行のセルは取り込めません。</p>
   <button disabled={busy||retryPending||!excelPaste.trim()}>貼り付け内容を確認</button>
  </form>
  <button type="button" className="secondary" disabled={busy||retryPending} onClick={clear}>内容をクリア</button>
  {busy&&<p role="status">確認しています…</p>}{error&&<p role="alert">{error}</p>}
  {preview&&!preview.result.ok&&<p role="alert">{fileIssues[preview.result.issue]}</p>}
  {valid&&<>
   <p role="status">確認対象 {valid.rows.length} 行 / 入力エラー {valid.errors.length} 行</p>
   {!!valid.errors.length&&<details><summary>入力エラー（先頭100件）</summary><ul>{valid.errors.slice(0,100).map(r=><li key={r.row}>{r.row} 行: {r.issues.map(i=>rowIssues[i]).join('、')}</li>)}</ul></details>}
   <p>同名・同一連絡先は候補です。自動統合しません。関連行番号は各最大20件です。</p>
   {preview?.kind==='PERSON'&&preview.result.ok&&(contractOrganization?
    <PersonImportProposals key={sourceRevision}
     csrf={csrf} serviceId={serviceId} organization={contractOrganization}
     rows={preview.result.rows.slice(page*PAGE,(page+1)*PAGE)} extras={extras} onRegistryChanged={onRegistryChanged}/>:
    <p>申請には実在する所属企業を選んだ契約サービスが必要です。</p>)}
   {kind==='ORGANIZATION'&&Object.values(extras).some(values=>values.some(Boolean))&&
    <p>担当者名・メールは企業確定後に所属担当者管理で確認してください。企業登録から招待は送信しません。</p>}
   {plan&&<section aria-label="登録候補の確認結果"><h3>登録候補の確認状況</h3>{plan.ok?<p>登録候補 {plan.rows.length} 行 / 申請受付済 {Object.keys(submitted).length} 行 / 保留 {plan.heldRows.length} 行 / 未確認 {plan.unreviewedRows.filter(row=>!submitted[row]).length} 行 / 入力エラー {plan.invalidRows.length} 行</p>:<p role="alert">確認内容を見直してください（{plan.row??'—'} 行）。同じ対象への重複登録候補や理由未入力は確定できません。</p>}<p>申請は確認待ちになります。既存の企業名は変更されません。</p></section>}
   {!!rows.length&&<>
    {kind==='ORGANIZATION'&&<button type="button" disabled={busy||retryPending} onClick={()=>void lookup()}>表示中の企業を既存顧客と照合</button>}
    <div style={{overflowX:'auto'}}><table><thead><tr><th>行</th><th>名称</th><th>連絡先</th><th>ファイル内候補</th>{kind==='ORGANIZATION'&&<><th>既存企業候補</th><th>登録候補の確認</th></>}</tr></thead>
    <tbody>{rows.map(r=>{
     const m=matches?.find(x=>x.row===r.row)??reviewMatches[r.row];
     const choice=choices[r.row];
     return <tr key={r.row}><td>{r.row}</td><td>{'company' in r?r.company:r.name}</td>
      <td>{'email' in r&&<div>{r.email??'未入力'}</div>}{r.phone??'未入力'}
       {kind==='ORGANIZATION'&&extras[r.row]?.[0]&&<div>
        担当者情報：{extras[r.row]![0]}{extras[r.row]![1]&&<>（{extras[r.row]![1]}）</>} ／ 企業確定後の確認待ち
       </div>}
      </td>
      <td>{r.sameNameRows.length>0&&<div>同名: {r.sameNameRows.join(', ')}</div>}
       {'sameEmailRows' in r&&r.sameEmailRows.length>0&&<div>メール: {r.sameEmailRows.join(', ')}</div>}
       {r.sharedPhoneRows.length>0&&<div>電話: {r.sharedPhoneRows.join(', ')}</div>}</td>
      {kind==='ORGANIZATION'&&<td>{!m?'未照合':<>{m.tooMany&&<p>候補上限超過・追加確認が必要</p>}
       {!m.items.length&&!m.tooMany&&<p>許可された提供先に候補なし（未登録とは限りません）</p>}
       <ul>{m.items.map(c=><li key={c.organizationId}>{c.name} {c.enrollRequired?'（自身の受付・提供先未登録） ':''}{matchLabel[c.nameEvidence]}{c.phoneMatch?' 電話番号一致':''}</li>)}</ul></>}</td>}
      {kind==='ORGANIZATION'&&<td>
       <label>{r.row} 行の確認<select disabled={busy||retryPending||!!submitted[r.row]} value={choice?.kind==='REUSE'?'REUSE:'+choice.entityId:choice?.kind??''} onChange={e=>choose(r.row,e.target.value)}>
        <option value="">未確認</option><option value="HOLD">保留</option>
        {m&&!m.tooMany&&<><option value="NEW">新規登録候補（要確認）</option>{m.items.map(c=><option key={c.organizationId} value={'REUSE:'+c.organizationId}>{c.enrollRequired?'既存企業を提供先に追加：':'既存企業を再利用：'}{c.name}</option>)}</>}
       </select></label>
       {choice?.kind==='NEW'&&<label>新規と判断する理由<input maxLength={1000} value={choice.reason} disabled={busy||retryPending||!!submitted[r.row]} onChange={e=>setChoices(old=>({...old,[r.row]:{kind:'NEW',reason:e.target.value}}))}/></label>}
       {(choice?.kind==='NEW'||(choice?.kind==='REUSE'&&m?.items.some(c=>c.organizationId===choice.entityId&&c.enrollRequired)))&&<p>確定時にこのサービスの提供先として登録します。既存企業の場合、企業情報は変更しません。</p>}
       {choice&&choice.kind!=='HOLD'&&r.phone&&<label><input type="checkbox" checked={phoneChoices[r.row]===true} disabled={busy||retryPending||!!submitted[r.row]} onChange={e=>setPhoneChoices(old=>({...old,[r.row]:e.target.checked}))}/>電話番号も未確認情報として追加</label>}
       {submitted[r.row]&&<p role="status">申請受付済み</p>}
      </td>}
     </tr>;
    })}</tbody></table></div>
    {kind==='ORGANIZATION'&&<section aria-label="登録申請">
     <label>取込元資料名<input maxLength={200} disabled={busy||retryPending||Object.keys(submitted).length>0} value={sourceLabel} onChange={e=>setSourceLabel(e.target.value)}/></label>
     <p>表示ページの確認済み候補を一括申請（最大10件）。保留・未確認は登録しません。</p>
     <button type="button" disabled={busy||(!retryPending&&(!plan?.ok||!pagePlan.length||!sourceLabel.trim()))} onClick={()=>void submitPage()}>{retryPending?'同じ申請を再送':'表示中の '+pagePlan.length+' 件を登録申請'}</button>
     {notice&&<p role="status">{notice}</p>}
    </section>}
    <button type="button" className="secondary" disabled={busy||retryPending||page===0} onClick={()=>move(page-1)}>前へ</button>
    <span> {page+1} / {Math.ceil(valid.rows.length/PAGE)} </span>
    <button type="button" className="secondary" disabled={busy||retryPending||(page+1)*PAGE>=valid.rows.length} onClick={()=>move(page+1)}>次へ</button>
   </>}
  </>}
 </div>;
}
