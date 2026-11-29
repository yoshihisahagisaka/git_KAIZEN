import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api,ApiError} from './api.js';
import {normalizePhone} from '../../../../packages/domain/src/contact-match.js';
import type {ContactManagementTarget} from '../../../../packages/application/src/contact-point-add-contract.js';
import type {ContactLifecycleInput,ContactLifecycleOperation,ContactLifecycleQueuePage,ContactLifecycleQueueItem} from '../../../../packages/application/src/contact-point-lifecycle-contract.js';
import {ScopedContactPoints,type ContactPointItem} from './scoped-contact-points.js';
const BASE='/api/scoped/registry/contact-management/lifecycle';
const labels={VERIFY:'実態確認',RETIRE:'利用停止',REINSTATE:'再利用',REPLACE:'電話番号訂正'};
const states={PROPOSED:'確認待ち',VERIFIED:'確認済み',COMMITTED:'登録確定',REJECTED:'差し戻し'};
const clean=(s:string,max:number)=>!!s.trim()&&s.length<=max&&!/[\u0000-\u001f\u007f-\u009f]/u.test(s);
const time=(s:string|null)=>s?new Date(s).toLocaleString('ja-JP'):'未確認';
export function ContactLifecycleManagement({csrf,target,permissions,revision,disabled,onBusy,onChanged}:{
 csrf:string;target:ContactManagementTarget;permissions:Pick<ContactLifecycleQueuePage,'canUpdate'|'canReplace'|'canReview'>;
 revision:number;disabled:boolean;onBusy:(v:boolean)=>void;onChanged:()=>void;
}){
 const [selected,setSelected]=useState<ContactPointItem|null>(null),[formRevision,setFormRevision]=useState(0);
 const [writing,setWriting]=useState(false),[reviewing,setReviewing]=useState(false),[localRevision,setLocalRevision]=useState(0);
 const locked=disabled||writing||reviewing;
 useEffect(()=>{onBusy(writing||reviewing);return()=>onBusy(false);},[writing,reviewing,onBusy]);
 const url=BASE+'/queue?'+new URLSearchParams({serviceId:target.serviceId,organizationId:target.organizationId});
 return <section aria-label="電話番号の変更・確認管理">
  <ScopedContactPoints key={target.recipientId+':'+revision} serviceId={target.serviceId} organizationId={target.organizationId}
   disabled={locked} {...(permissions.canUpdate?{onSelect:(item:ContactPointItem)=>{
    if(selected&&!window.confirm('対象を切り替えますか？未送信・結果不明の申請入力は失われます。'))return;
    setSelected(item);setFormRevision(v=>v+1);
   }}:{})}/>
  {selected&&permissions.canUpdate&&<LifecycleForm key={selected.contactId+':'+formRevision} csrf={csrf} target={target} item={selected}
   canReplace={permissions.canReplace} disabled={disabled||reviewing} onBusy={setWriting}
   onClose={()=>setSelected(null)} onSubmitted={()=>setLocalRevision(v=>v+1)}/>}
  {permissions.canUpdate&&<LifecycleQueue csrf={csrf} url={url} mode="OWN" revision={revision+localRevision} disabled={locked} onBusy={()=>{}} onCommitted={()=>{}}/>}
  {permissions.canReview&&<LifecycleQueue csrf={csrf} url={url} mode="REVIEW" revision={revision+localRevision} disabled={disabled||writing}
   onBusy={setReviewing} onCommitted={()=>{setSelected(null);onChanged();}}/>}
 </section>;
}
function LifecycleForm({csrf,target,item,canReplace,disabled,onBusy,onClose,onSubmitted}:{
 csrf:string;target:ContactManagementTarget;item:ContactPointItem;canReplace:boolean;disabled:boolean;
 onBusy:(v:boolean)=>void;onClose:()=>void;onSubmitted:()=>void;
}){
 const [operation,setOperation]=useState<ContactLifecycleOperation|''>('');
 const [evidence,setEvidence]=useState(''),[replacement,setReplacement]=useState(''),[source,setSource]=useState(''),[reason,setReason]=useState('');
 const [busy,setBusy]=useState(false),[retry,setRetry]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const pending=useRef<ContactLifecycleInput|null>(null),inFlight=useRef(false);
 const locked=disabled||busy||retry;
 const choices:ContactLifecycleOperation[]=item.usageState==='RETIRED'?['REINSTATE']:canReplace?['VERIFY','RETIRE','REPLACE']:['VERIFY','RETIRE'];
 const evidenceMs=Date.parse(evidence),prior=Math.max(Date.parse(item.observedAt),item.usageChangedAt?Date.parse(item.usageChangedAt):0);
 const valid=!!operation&&choices.includes(operation)&&clean(source,200)&&clean(reason,1000)&&
  (operation!=='VERIFY'||(Number.isFinite(evidenceMs)&&evidenceMs>=prior&&evidenceMs<=Date.now()&&(!item.verifiedAt||evidenceMs>Date.parse(item.verifiedAt))))&&
  (operation!=='REPLACE'||(clean(replacement,80)&&!!normalizePhone(replacement)&&normalizePhone(replacement)!==normalizePhone(item.phone)));
 async function submit(e:FormEvent){
  e.preventDefault();if(disabled||inFlight.current)return;
  if(!pending.current){
   if(!valid||!operation)return;
   if(!window.confirm(labels[operation]+'を申請します。確認者が確定するまで番号の状態は変わりません。'))return;
   pending.current={requestId:crypto.randomUUID(),serviceId:target.serviceId,organizationId:target.organizationId,contactId:item.contactId,
    operation,expectedRevision:item.contactRevision,evidenceAt:operation==='VERIFY'?new Date(evidenceMs).toISOString():null,
    replacementPhone:operation==='REPLACE'?replacement.trim():null,sourceLabel:source.trim(),reason:reason.trim()};
  }
  inFlight.current=true;setBusy(true);setRetry(true);onBusy(true);setError('');setNotice('');
  try{
   const result=await api<{changeId:string;status:string}>(BASE+'/proposals',csrf,pending.current);
   if(!result.changeId||result.status!=='PROPOSED')throw Error('unexpected response');
   pending.current=null;setRetry(false);setOperation('');setEvidence('');setReplacement('');setSource('');setReason('');
   setNotice('変更申請を受け付けました。別の確認者による確定が必要です。');onSubmitted();
  }catch(e){
   if(e instanceof ApiError&&e.status>=400&&e.status<500){pending.current=null;setRetry(false);setError('申請できませんでした。最新の番号状態・確認日時・権限を確認してください。');}
   else setError('申請結果を確認できません。同じ申請を再送するか申請履歴を確認してください。');
  }finally{inFlight.current=false;setBusy(false);onBusy(false);}
 }
 return <section aria-label="電話番号の変更申請">
  <h5>電話番号の変更申請</h5>
  <p>{item.personName??'企業共通'}：{item.phone} ／ {item.usageState==='ACTIVE'?'有効':'利用停止'}</p>
  <p>情報取得：{time(item.observedAt)} ／ 実態確認：{time(item.verifiedAt)} ／ 利用状態変更：{time(item.usageChangedAt)}</p>
  <button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{if(window.confirm('入力を閉じますか？未送信・結果不明の申請入力は失われます。'))onClose();}}>入力を閉じる</button>
  <form onSubmit={e=>void submit(e)}>
   {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   <label>操作<select value={operation} disabled={locked} onChange={e=>{setOperation(e.target.value as ContactLifecycleOperation|'');setEvidence('');setReplacement('');}}>
    <option value="">操作を選択</option>{choices.map(op=><option key={op} value={op}>{labels[op]}</option>)}
   </select></label>
   {operation==='VERIFY'&&<label>実際の確認日時<input type="datetime-local" step="1" value={evidence} disabled={locked} onChange={e=>setEvidence(e.target.value)}/></label>}
   {operation==='REPLACE'&&<label>訂正後の電話番号<input type="tel" maxLength={80} value={replacement} disabled={locked} onChange={e=>setReplacement(e.target.value)}/></label>}
   {operation==='REPLACE'&&<p>旧番号を停止し、同じ登録先に新番号を未確認で追加します。</p>}
   {operation==='REINSTATE'&&<p>番号を再利用し、実態確認は未確認に戻します。</p>}
   {operation==='RETIRE'&&<p>過去の番号情報を残し、着信照合から除外します。</p>}
   <label>情報の出所<input maxLength={200} value={source} disabled={locked} onChange={e=>setSource(e.target.value)}/></label>
   <label>変更・確認理由<textarea maxLength={1000} value={reason} disabled={locked} onChange={e=>setReason(e.target.value)}/></label>
   <button disabled={disabled||busy||(!retry&&!valid)}>{retry?'同じ申請を再送':'変更を申請'}</button>
  </form>
 </section>;
}
function LifecycleQueue({csrf,url,mode,revision,disabled,onBusy,onCommitted}:{csrf:string;url:string;mode:'OWN'|'REVIEW';revision:number;disabled:boolean;onBusy:(v:boolean)=>void;onCommitted:()=>void}){
 const [open,setOpen]=useState(false),[page,setPage]=useState<ContactLifecycleQueuePage|null>(null),[cursor,setCursor]=useState<string|null>(null);
 const [busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [selected,setSelected]=useState<string|null>(null),[summary,setSummary]=useState('');
 const inFlight=useRef(false);
 useEffect(()=>{
  if(!open){setPage(null);return;}
  let live=true;setBusy(true);setPage(null);setSelected(null);setSummary('');setError('');
  api<ContactLifecycleQueuePage>(url+'&mode='+mode+(cursor?'&cursor='+cursor:''))
   .then(r=>{if(live)setPage(r);}).catch(()=>{if(live)setError('変更申請一覧を取得できませんでした。');})
   .finally(()=>{if(live)setBusy(false);});
  return()=>{live=false;};
 },[url,mode,open,cursor,refresh,revision]);
 async function commit(item:ContactLifecycleQueueItem){
  if(disabled||busy||inFlight.current||!page?.canReview||selected!==item.changeId||!clean(summary,1000))return;
  if(!window.confirm(labels[item.operation]+'の内容と資料を確認し、確定しますか？'))return;
  inFlight.current=true;setBusy(true);onBusy(true);setError('');setNotice('');
  try{
   const r=await api<{changeId:string;status:string}>(BASE+'/changes/'+item.changeId+'/confirm',csrf,{attestation:'REVIEWED_CONTACT_LIFECYCLE_V1',summary:summary.trim()});
   if(r.changeId!==item.changeId||r.status!=='COMMITTED')throw Error('unexpected response');
   setNotice('電話番号の変更・確認を確定しました。');setCursor(null);setRefresh(v=>v+1);onCommitted();
  }catch{setError('確定できなかったか結果不明です。同じ理由で再送するか一覧を更新してください。');}
  finally{inFlight.current=false;setBusy(false);onBusy(false);}
 }
 const title=mode==='OWN'?'電話番号の変更申請履歴':'電話番号変更の確認待ち';
 return <section aria-label={title}>
  <h5>{title}</h5><button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{setOpen(!open);setCursor(null);setNotice('');}}>{open?'閉じる':'確認する'}</button>
  {open&&<>
   <button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{setCursor(null);setRefresh(v=>v+1);}}>最新情報を確認</button>
   {busy&&<p role="status">申請を確認しています…</p>}{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   {page&&!page.items.length&&<p>該当する申請はありません。</p>}
   {page?.items.map(item=><article className="card" key={item.changeId}>
    <h5>{labels[item.operation]} ／ {states[item.status]}</h5>
    <p>{item.personName??'企業共通'}：{item.phone}</p>
    <p>変更前：{item.previousUsageState==='ACTIVE'?'有効':'利用停止'} ／ {item.previousVerificationState==='VERIFIED'?'確認済み':'未確認'} ／ {time(item.previousVerifiedAt)}</p>
    {item.evidenceAt&&<p>実際の確認日時：{time(item.evidenceAt)}</p>}{item.replacementPhone&&<p>訂正後：{item.replacementPhone}</p>}
    <p>出所：{item.sourceLabel}</p><p>理由：{item.reason}</p>
    {mode==='REVIEW'&&page.canReview&&<>
     <button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{setSelected(item.changeId);setSummary('');}}>変更内容を確認</button>
     {selected===item.changeId&&<form onSubmit={e=>{e.preventDefault();void commit(item);}}>
      <label>変更内容・資料の確認理由<textarea maxLength={1000} value={summary} disabled={disabled||busy} onChange={e=>setSummary(e.target.value)}/></label>
      <p>電話番号の確認は本人確認・サービス提供資格の証明ではありません。</p>
      <button disabled={disabled||busy||!clean(summary,1000)}>確認して変更を確定</button>
     </form>}
    </>}
   </article>)}
   {page?.nextCursor&&<button type="button" disabled={disabled||busy} onClick={()=>setCursor(page.nextCursor)}>次へ</button>}
   {cursor&&<button type="button" className="secondary" disabled={disabled||busy} onClick={()=>setCursor(null)}>先頭へ</button>}
  </>}
 </section>;
}
