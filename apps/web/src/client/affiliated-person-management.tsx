import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api,ApiError} from './api.js';
import type {AffiliatedPersonInput,AffiliatedPersonQueuePage,AffiliatedPersonQueueItem} from '../../../../packages/application/src/affiliated-person-contract.js';
import type {ContactManagementTarget} from '../../../../packages/application/src/contact-point-add-contract.js';
import type {ScopedRegistryPeoplePage} from '../server/persistence/scoped-access-reader.js';
const BASE='/api/scoped/registry/contact-management/people';
const lifecycle={ACTIVE:'登録済み（有効）',JOINING:'登録手続き中',INACTIVE:'無効'};
const stateLabels={PROPOSED:'確認待ち',VERIFIED:'確認済み',COMMITTED:'登録確定',REJECTED:'差し戻し'};
const clean=(s:string,max:number)=>!!s.trim()&&s.length<=max&&!/[\u0000-\u001f\u007f-\u009f]/u.test(s);

export function AffiliatedPersonManagement({csrf,target,permissions,disabled,onBusy,onChanged}:{
 csrf:string;target:ContactManagementTarget;permissions:{canPropose:boolean;canReview:boolean};
 disabled:boolean;onBusy:(busy:boolean)=>void;onChanged:()=>void;
}){
 const [open,setOpen]=useState(false),[revision,setRevision]=useState(0);
 const [directory,setDirectory]=useState<ScopedRegistryPeoplePage|null>(null),[cursor,setCursor]=useState<string|null>(null);
 const [loading,setLoading]=useState(false),[error,setError]=useState('');
 const [writing,setWriting]=useState(false),[reviewing,setReviewing]=useState(false);
 const locked=disabled||writing||reviewing;
 useEffect(()=>{onBusy(writing||reviewing);return()=>onBusy(false);},[writing,reviewing,onBusy]);
 useEffect(()=>{
  if(!open){setDirectory(null);return;}
  let live=true;setLoading(true);setDirectory(null);setError('');
  const q=new URLSearchParams({serviceId:target.serviceId,limit:'20',...(cursor?{cursor}:{})});
  api<ScopedRegistryPeoplePage>('/api/scoped/registry/organizations/'+target.organizationId+'/people?'+q)
   .then(result=>{if(result.organizationId!==target.organizationId)throw Error('wrong scope');if(live)setDirectory(result);})
   .catch(()=>{if(live)setError('所属担当者を取得できませんでした。権限を確認してください。');})
   .finally(()=>{if(live)setLoading(false);});
  return()=>{live=false;};
 },[open,target.organizationId,target.serviceId,cursor,revision]);
 const changed=()=>{setRevision(v=>v+1);setCursor(null);onChanged();};
 const queueUrl=BASE+'/queue?'+new URLSearchParams({serviceId:target.serviceId,organizationId:target.organizationId});
 return <section aria-label="所属担当者管理">
  <h4>所属担当者管理</h4>
  <button type="button" className="secondary" disabled={locked} onClick={()=>{if(open&&!window.confirm('担当者管理を閉じますか？未送信の入力は失われます。'))return;setOpen(!open);setCursor(null);}}>{open?'担当者管理を閉じる':'所属担当者を管理'}</button>
  {open&&<>
   <p>問い合わせ受付とは独立して担当者を登録します。担当者登録は在籍証明・アカウント発行・権限付与ではありません。</p>
   <button type="button" className="secondary" disabled={locked||loading} onClick={changed}>所属担当者一覧を更新</button>
   {loading&&<p role="status">所属担当者を確認しています…</p>}{error&&<p role="alert">{error}</p>}
   {directory&&!directory.items.length&&<p>登録されている担当者はいません。</p>}
   {directory&&<ul aria-label="所属担当者一覧">{directory.items.map(person=><li key={person.personId}>
    <strong>{person.displayName}</strong> ／ {lifecycle[person.lifecycleStatus]}
   </li>)}</ul>}
   {directory?.nextCursor&&<button type="button" disabled={locked||loading} onClick={()=>setCursor(directory.nextCursor)}>次の担当者一覧</button>}
   {cursor&&<button type="button" className="secondary" disabled={locked||loading} onClick={()=>setCursor(null)}>最初の担当者一覧</button>}
   {permissions.canPropose&&<PersonForm csrf={csrf} target={target} disabled={disabled||reviewing||loading||!directory} onBusy={setWriting} onSubmitted={changed}/>}
   {permissions.canPropose&&<PersonQueue csrf={csrf} url={queueUrl} mode="OWN" revision={revision} disabled={locked} onBusy={()=>{}} onChanged={()=>{}}/>}
   {permissions.canReview&&<PersonQueue csrf={csrf} url={queueUrl} mode="REVIEW" revision={revision} disabled={disabled||writing} onBusy={setReviewing} onChanged={changed}/>}
  </>}
 </section>;
}

function PersonForm({csrf,target,disabled,onBusy,onSubmitted}:{csrf:string;target:ContactManagementTarget;disabled:boolean;onBusy:(v:boolean)=>void;onSubmitted:()=>void}){
 const [open,setOpen]=useState(false),[name,setName]=useState(''),[email,setEmail]=useState('');
 const [status,setStatus]=useState<''|'ACTIVE'|'JOINING'>(''),[distinct,setDistinct]=useState(false);
 const [source,setSource]=useState(''),[reason,setReason]=useState('');
 const [busy,setBusy]=useState(false),[retry,setRetry]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const pending=useRef<AffiliatedPersonInput|null>(null),inFlight=useRef(false);
 const locked=disabled||busy||retry;
 const valid=clean(name,200)&&(!email.trim()||(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())&&clean(email,320)))&&!!status&&clean(source,200)&&clean(reason,1000);
 function clear(){pending.current=null;setRetry(false);setName('');setEmail('');setStatus('');setDistinct(false);setSource('');setReason('');}
 async function submit(e:FormEvent){
  e.preventDefault();if(disabled||inFlight.current)return;
  if(!pending.current){
   if(!valid||!status)return;
   if(!window.confirm('この企業に新しい担当者の登録を申請しますか？確認者が確定するまでPersonは登録されません。'))return;
   pending.current={requestId:crypto.randomUUID(),serviceId:target.serviceId,organizationId:target.organizationId,
    displayName:name.trim(),email:email.trim()||null,lifecycleStatus:status,distinctPersonConfirmed:distinct,sourceLabel:source.trim(),reason:reason.trim()};
  }
  inFlight.current=true;setBusy(true);onBusy(true);setRetry(true);setError('');setNotice('');
  try{
   const result=await api<{changeId:string;status:string}>(BASE+'/proposals',csrf,pending.current);
   if(!result.changeId||result.status!=='PROPOSED')throw Error('Unexpected result');
   clear();setNotice('担当者の登録申請を受け付けました。別の確認者による確定が必要です。');onSubmitted();
  }catch(e){
   if(e instanceof ApiError&&e.status>=400&&e.status<500){pending.current=null;setRetry(false);setError(e.status===409?'同名の登録や申請の競合を確認してください。同名の場合は別人であることを確認してから申請してください。':'登録申請できませんでした。入力内容と権限を確認してください。');}
   else setError('申請結果を確認できません。同じ申請を再送するか申請履歴を確認してください。');
  }finally{inFlight.current=false;setBusy(false);onBusy(false);}
 }
 return <section aria-label="所属担当者の追加申請">
  <h5>所属担当者の追加申請</h5>
  <button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{if(open){if(!window.confirm('入力を閉じますか？未送信・結果不明の申請は失われます。'))return;clear();setError('');setNotice('');}setOpen(!open);}}>{open?'入力を閉じる':'担当者を追加'}</button>
  {open&&<form onSubmit={e=>void submit(e)}>
   {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   <label>担当者氏名<input value={name} maxLength={200} disabled={locked} onChange={e=>{setName(e.target.value);setDistinct(false);}}/></label>
   <label>メールアドレス（任意）<input type="email" maxLength={320} value={email} disabled={locked} onChange={e=>{setEmail(e.target.value);setDistinct(false);}}/></label>
   <label>登録状態<select value={status} disabled={locked} onChange={e=>setStatus(e.target.value as ''|'ACTIVE'|'JOINING')}>
    <option value="">明示的に選択</option><option value="ACTIVE">登録済み（有効）</option><option value="JOINING">登録手続き中</option>
   </select></label>
   <label><input type="checkbox" checked={distinct} disabled={locked} onChange={e=>setDistinct(e.target.checked)}/>同名の登録がある場合、別人であることを確認しました</label>
   <label>情報の出所<input maxLength={200} value={source} disabled={locked} onChange={e=>setSource(e.target.value)}/></label>
   <label>登録理由<textarea maxLength={1000} value={reason} disabled={locked} onChange={e=>setReason(e.target.value)}/></label>
   <p>電話番号は登録確定後、既存の電話番号追加申請から追加できます。メールアドレス・所属の実態確認は別途行います。</p>
   <button disabled={disabled||busy||(!retry&&!valid)}>{retry?'同じ申請を再送':'担当者の登録を申請'}</button>
  </form>}
 </section>;
}

export function PersonQueue({csrf,url,mode,revision,disabled,onBusy,onChanged,onAttach}:{
 csrf:string;url:string;mode:'OWN'|'REVIEW';revision:number;disabled:boolean;onBusy:(v:boolean)=>void;
 onChanged:()=>void;onAttach?:(item:AffiliatedPersonQueueItem)=>Promise<void>;
}){
 const [open,setOpen]=useState(false),[page,setPage]=useState<AffiliatedPersonQueuePage|null>(null),[cursor,setCursor]=useState<string|null>(null);
 const [busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [selected,setSelected]=useState<string|null>(null),[summary,setSummary]=useState('');
 const inFlight=useRef(false);
 useEffect(()=>{
  if(!open){setPage(null);return;}
  let live=true;setBusy(true);setPage(null);setSelected(null);setSummary('');setError('');
  api<AffiliatedPersonQueuePage>(url+'&mode='+mode+(cursor?'&cursor='+cursor:''))
   .then(result=>{if(live)setPage(result);}).catch(()=>{if(live)setError('担当者申請一覧を取得できませんでした。');})
   .finally(()=>{if(live)setBusy(false);});
  return()=>{live=false;};
 },[url,mode,open,cursor,refresh,revision]);
 async function confirm(item:AffiliatedPersonQueueItem){
  if(disabled||busy||inFlight.current||!page?.canReview||selected!==item.changeId||!clean(summary,1000))return;
  if(!window.confirm('資料・所属・担当者を確認し、登録を確定しますか？'))return;
  inFlight.current=true;setBusy(true);onBusy(true);setError('');setNotice('');
  try{
   const result=await api<{changeId:string;status:string}>(BASE+'/changes/'+item.changeId+'/confirm',csrf,{attestation:'REVIEWED_AFFILIATED_PERSON_SOURCE_V1',summary:summary.trim()});
   if(result.changeId!==item.changeId||result.status!=='COMMITTED')throw Error('Unexpected result');
   setNotice('担当者の登録を確定しました。');setCursor(null);setRefresh(v=>v+1);onChanged();
  }catch{setError('確定できなかったか結果不明です。同じ理由で再送するか一覧を更新してください。');}
  finally{inFlight.current=false;setBusy(false);onBusy(false);}
 }
 const title=mode==='OWN'?'担当者の登録申請履歴':'担当者の確認待ち';
 return <section aria-label={title}>
  <h5>{title}</h5><button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{setOpen(!open);setCursor(null);setNotice('');}}>{open?'閉じる':'確認する'}</button>
  {open&&<>
   <button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{setCursor(null);setRefresh(v=>v+1);}}>最新情報を確認</button>
   {busy&&<p role="status">申請を確認しています…</p>}{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   {page&&!page.items.length&&<p>該当する申請はありません。</p>}
   {page?.items.map(item=><article key={item.changeId} className="card">
    <h5>{item.displayName} ／ {stateLabels[item.status]}</h5><p>申告メール：{item.email??'未登録'}</p><p>登録状態：{lifecycle[item.lifecycleStatus]}</p>
    <p>同名別人の確認：{item.distinctPersonConfirmed?'あり':'なし'}</p><p>出所：{item.sourceLabel}</p><p>理由：{item.reason}</p>
    {item.status==='COMMITTED'&&item.personId&&onAttach&&<button type="button" disabled={disabled||busy}
     onClick={async()=>{
      if(!window.confirm(item.displayName+'を現在の契約サービスの利用者候補に追加しますか？'))return;
      setBusy(true);setError('');setNotice('');
      try{await onAttach(item);setNotice('契約サービス利用者に追加しました。契約への登録は利用者一覧から明示確定してください。');}
      catch{setError('追加結果を確認できません。利用者一覧を確認してください。');}
      finally{setBusy(false);}
     }}>契約サービス利用者の候補に追加</button>}
    {mode==='REVIEW'&&page.canReview&&<>
     <button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{setSelected(item.changeId);setSummary('');}}>担当者登録内容を確認</button>
     {selected===item.changeId&&<form onSubmit={e=>{e.preventDefault();void confirm(item);}}>
      <label>担当者・資料の確認理由<textarea maxLength={1000} value={summary} disabled={disabled||busy} onChange={e=>setSummary(e.target.value)}/></label>
      <p>資料の採用確認です。本人確認や雇用関係の証明ではありません。</p>
      <button disabled={disabled||busy||!clean(summary,1000)}>確認して担当者登録を確定</button>
     </form>}
    </>}
   </article>)}
   {page?.nextCursor&&<button type="button" disabled={disabled||busy} onClick={()=>setCursor(page.nextCursor)}>次へ</button>}
   {cursor&&<button type="button" className="secondary" disabled={disabled||busy} onClick={()=>setCursor(null)}>先頭へ</button>}
  </>}
 </section>;
}
