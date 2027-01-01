import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api,ApiError} from './api.js';
import {planContactPointAddition,type ContactPointAddDraft,type ContactOwner} from '../../../../packages/application/src/contact-point-add-plan.js';
import type {ContactManagementDirectory,ContactManagementTarget,ContactAddQueuePage,ContactAddQueueItem} from '../../../../packages/application/src/contact-point-add-contract.js';
import type {ScopedRegistryPeoplePage} from '../server/persistence/scoped-access-reader.js';
import {AffiliatedPersonManagement} from './affiliated-person-management.js';
import {ContactLifecycleManagement} from './contact-lifecycle-management.js';
import type {ContactLifecycleQueuePage} from '../../../../packages/application/src/contact-point-lifecycle-contract.js';

const BASE='/api/scoped/registry/contact-management';
const statusLabels={PROPOSED:'確認待ち',VERIFIED:'確認済み',COMMITTED:'登録確定',REJECTED:'差し戻し'};
const issues={INVALID_TARGET:'登録先を確認してください。',INVALID_REQUEST:'申請番号を確認できません。',INVALID_SOURCE:'情報の出所を入力してください。',INVALID_REASON:'登録理由を入力してください。',NUMBER_LIMIT:'1〜10件の電話番号を指定してください。',INVALID_PHONE:'電話番号の形式を確認してください。',DUPLICATE_INPUT:'同じ電話番号が入力されています。',ALREADY_REGISTERED:'同じ登録先に登録済みの電話番号があります。'};
/** Explicit Registry navigation, independent of any inquiry/Work.
 * No request or customer information is fetched until the operator opens it. */
export function ContactManagement({csrf,disabled,scope}:{csrf:string;disabled:boolean;
 scope?:{serviceId:string;recipientId:string;name:string};
}){
 const [open,setOpen]=useState(false),[q,setQ]=useState(scope?.name??''),[search,setSearch]=useState(scope?.name??'');
 const [page,setPage]=useState<ContactManagementDirectory|null>(null),[cursor,setCursor]=useState<string|null>(null);
 const [target,setTarget]=useState<ContactManagementTarget|null>(null),[revision,setRevision]=useState(0);
 const [busy,setBusy]=useState(false),[childBusy,setChildBusy]=useState(false),[error,setError]=useState('');
 const locked=disabled||childBusy;
 const items=page?.items.filter(item=>!scope||(item.serviceId===scope.serviceId&&item.recipientId===scope.recipientId));
 useEffect(()=>{
  if(!open||target){setPage(null);return;}
  let active=true;setBusy(true);setPage(null);setError('');
  api<ContactManagementDirectory>(BASE+'/directory',csrf,{q:search,limit:20,cursor})
   .then(result=>{if(active)setPage(result);}).catch(()=>{if(active)setError('管理できる企業を取得できませんでした。');})
   .finally(()=>{if(active)setBusy(false);});
  return()=>{active=false;};
 },[csrf,open,target,search,cursor,revision]);
 function close(){
  if(locked)return;
  if(target&&!window.confirm('連絡先管理を閉じますか？未送信の入力や結果不明の申請は失われます。送信済みの申請は履歴で確認してください。'))return;
  setTarget(null);setOpen(false);setCursor(null);setSearch(scope?.name??'');setQ(scope?.name??'');setError('');
 }
 return <section className="card" aria-label="顧客企業の連絡先管理">
  <h2>顧客企業の連絡先管理</h2>
  <button type="button" className="secondary" disabled={locked} onClick={()=>open?close():setOpen(true)}>{open?'連絡先管理を閉じる':'連絡先管理を開く'}</button>
  {open&&!target&&<>
   <form onSubmit={e=>{e.preventDefault();if(locked||busy)return;setCursor(null);setSearch(q.trim());setRevision(v=>v+1);}}>
    <label>企業名・サービス名<input maxLength={100} value={q} disabled={locked||busy} onChange={e=>setQ(e.target.value)}/></label>
    <button disabled={locked||busy}>管理対象を検索</button>
   </form>
   {busy&&<p role="status">管理対象を確認しています…</p>}{error&&<p role="alert">{error}</p>}
   {items?.length===0&&<p>このページに管理できる企業はありません。</p>}
   <ul>{items?.map(item=><li key={item.recipientId}><button type="button" className="secondary" disabled={locked||busy}
    onClick={()=>setTarget(item)}>{item.organizationName} ／ {item.serviceName}</button>
    <small>{[item.canPropose?'登録申請':'',item.canUpdate?'変更申請':'',item.canReview?'確認・確定':''].filter(Boolean).join('・')}</small></li>)}</ul>
   {page?.nextCursor&&<button type="button" disabled={locked||busy} onClick={()=>setCursor(page.nextCursor)}>次へ</button>}
   {cursor&&<button type="button" className="secondary" disabled={locked||busy} onClick={()=>setCursor(null)}>先頭へ</button>}
  </>}
  {open&&target&&<>
   <button type="button" className="secondary" disabled={locked} onClick={()=>{if(window.confirm('企業選択に戻りますか？未送信・結果不明の申請入力は失われます。')){setTarget(null);setCursor(null);}}}>企業選択に戻る</button>
   <ContactTarget key={target.recipientId} csrf={csrf} target={target} disabled={disabled} onBusy={setChildBusy}/>
  </>}
 </section>;
}

function ContactTarget({csrf,target,disabled,onBusy}:{csrf:string;target:ContactManagementTarget;disabled:boolean;onBusy:(busy:boolean)=>void}){
 const [permissions,setPermissions]=useState<Pick<ContactLifecycleQueuePage,'canPropose'|'canUpdate'|'canReplace'|'canReview'>|null>(null);
 const [error,setError]=useState(''),[revision,setRevision]=useState(0);
 const [proposing,setProposing]=useState(false),[reviewing,setReviewing]=useState(false),[personBusy,setPersonBusy]=useState(false),[lifecycleBusy,setLifecycleBusy]=useState(false);
 useEffect(()=>{onBusy(proposing||reviewing||personBusy||lifecycleBusy);return()=>onBusy(false);},[proposing,reviewing,personBusy,lifecycleBusy,onBusy]);
 const query=new URLSearchParams({serviceId:target.serviceId,organizationId:target.organizationId});
 const queueUrl=BASE+'/queue?'+query;
 useEffect(()=>{
  let active=true;setPermissions(null);setError('');
  api<ContactLifecycleQueuePage>(BASE+'/lifecycle/queue?'+query+'&mode=OWN&limit=1')
   .then(r=>{if(active)setPermissions({canPropose:r.canPropose,canUpdate:r.canUpdate,canReplace:r.canReplace,canReview:r.canReview});})
   .catch(()=>{if(active)setError('管理権限を確認できませんでした。企業を選択し直してください。');});
  return()=>{active=false;};
 },[queueUrl]);
 return <>
  <h3>{target.organizationName}</h3><p>{target.serviceName}</p>
  {error&&<p role="alert">{error}</p>}
  {permissions&&<>
   <AffiliatedPersonManagement csrf={csrf} target={target} permissions={permissions} disabled={disabled||proposing||reviewing||lifecycleBusy} onBusy={setPersonBusy} onChanged={()=>setRevision(v=>v+1)}/>
   <ContactLifecycleManagement csrf={csrf} target={target} permissions={permissions} revision={revision} disabled={disabled||proposing||reviewing||personBusy||lifecycleBusy} onBusy={setLifecycleBusy} onChanged={()=>setRevision(v=>v+1)}/>
   {permissions.canPropose&&<ContactAddForm csrf={csrf} target={target} disabled={disabled||reviewing||personBusy||lifecycleBusy} onBusy={setProposing} onSubmitted={()=>setRevision(v=>v+1)}/>}
   {permissions.canPropose&&<ContactQueue csrf={csrf} url={queueUrl} mode="OWN" revision={revision} disabled={disabled||proposing||reviewing||personBusy||lifecycleBusy} onBusy={()=>{}} onCommitted={()=>{}}/>}
   {permissions.canReview&&<ContactQueue csrf={csrf} url={queueUrl} mode="REVIEW" revision={revision} disabled={disabled||proposing||personBusy||lifecycleBusy} onBusy={setReviewing} onCommitted={()=>setRevision(v=>v+1)}/>}
  </>}
 </>;
}
function ContactAddForm({csrf,target,disabled,onBusy,onSubmitted}:{csrf:string;target:ContactManagementTarget;disabled:boolean;onBusy:(busy:boolean)=>void;onSubmitted:()=>void}){
 const [open,setOpen]=useState(false),[people,setPeople]=useState<ScopedRegistryPeoplePage|null>(null);
 const [personId,setPersonId]=useState(''),[personCursor,setPersonCursor]=useState<string|null>(null);
 const [phoneValues,setPhoneValues]=useState<string[]>(['']),[sourceLabel,setSourceLabel]=useState(''),[reason,setReason]=useState('');
 const [loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[retryPending,setRetryPending]=useState(false);
 const [error,setError]=useState(''),[notice,setNotice]=useState('');
 const pending=useRef<ContactPointAddDraft|null>(null),inFlight=useRef(false);
 const locked=disabled||busy||retryPending;
 useEffect(()=>{
  if(!open){setPeople(null);return;}
  let active=true;setLoading(true);setPeople(null);setError('');setPersonId('');
  const query=new URLSearchParams({serviceId:target.serviceId,limit:'20',...(personCursor?{cursor:personCursor}:{})});
  api<ScopedRegistryPeoplePage>('/api/scoped/registry/organizations/'+target.organizationId+'/people?'+query)
   .then(r=>{if(r.organizationId!==target.organizationId)throw Error('wrong organization');if(active)setPeople(r);})
   .catch(()=>{if(active)setError('担当者の一覧を確認できませんでした。');})
   .finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;};
 },[open,personCursor,target.organizationId,target.serviceId]);
 function close(){
  if(disabled||busy)return;
  if(!window.confirm('追加申請の入力を閉じますか？未送信の入力や結果不明の申請は失われます。'))return;
  pending.current=null;setRetryPending(false);setPhoneValues(['']);setSourceLabel('');setReason('');setPersonId('');
  setPersonCursor(null);setNotice('');setError('');setOpen(false);
 }
 const owner:ContactOwner=personId?{kind:'PERSON',organizationId:target.organizationId,personId}:{kind:'ORGANIZATION',organizationId:target.organizationId};
 const draft:ContactPointAddDraft={requestId:'00000000-0000-4000-8000-000000000000',serviceId:target.serviceId,owner,phones:phoneValues,sourceLabel,reason};
 const plan=planContactPointAddition(draft,[]);
 async function submit(e:FormEvent){
  e.preventDefault();
  if(inFlight.current||disabled)return;
  if(!pending.current){
   if(!plan.ok||loading||!people)return;
   if(!window.confirm('選択した登録先へ '+plan.phones.length+' 番号の追加を申請します。まだ登録は確定しません。'))return;
   pending.current={...draft,requestId:crypto.randomUUID()};
  }
  const payload=pending.current;
  inFlight.current=true;setBusy(true);onBusy(true);setRetryPending(true);setNotice('');setError('');
  try{
   const result=await api<{changeId:string;status:string}>(BASE+'/proposals',csrf,payload);
   if(!result.changeId||result.status!=='PROPOSED')throw Error('Unexpected result');
   pending.current=null;setRetryPending(false);setPhoneValues(['']);setSourceLabel('');setReason('');
   setNotice('追加申請を受け付けました。別の確認者による確定が必要です。');onSubmitted();
  }catch(e){
   if(e instanceof ApiError&&e.status>=400&&e.status<500){pending.current=null;setRetryPending(false);setError('申請できませんでした。重複・対象・権限を確認してください。');}
   else setError('申請結果を確認できません。同じ内容で再送するか申請履歴を確認してください。');
  }finally{inFlight.current=false;setBusy(false);onBusy(false);}
 }
 return <section aria-label="電話番号の追加申請">
  <h4>電話番号の追加申請</h4><button type="button" className="secondary" disabled={disabled||busy} onClick={()=>open?close():setOpen(true)}>{open?'入力を閉じる':'電話番号を追加'}</button>
  {open&&<form onSubmit={e=>void submit(e)}>
   {loading&&<p role="status">担当者を取得しています…</p>}{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   <label>登録先<select value={personId} disabled={locked||loading||!people} onChange={e=>setPersonId(e.target.value)}>
    <option value="">企業共通</option>{people?.items.filter(p=>p.lifecycleStatus==='ACTIVE').map(p=><option key={p.personId} value={p.personId}>{p.displayName}</option>)}
   </select></label>
   {people?.nextCursor&&<button type="button" className="secondary" disabled={locked||loading} onClick={()=>setPersonCursor(people.nextCursor)}>次の担当者候補</button>}
   {personCursor&&<button type="button" className="secondary" disabled={locked||loading} onClick={()=>setPersonCursor(null)}>最初の担当者候補</button>}
   {phoneValues.map((phone,i)=><div key={i}>
    <label>電話番号 {i+1}<input type="tel" maxLength={80} value={phone} disabled={locked} onChange={e=>setPhoneValues(old=>old.map((v,j)=>j===i?e.target.value:v))}/></label>
    {phoneValues.length>1&&<button type="button" className="secondary" disabled={locked} onClick={()=>setPhoneValues(old=>old.filter((_,j)=>j!==i))}>この入力欄を削除</button>}
   </div>)}
   <button type="button" className="secondary" disabled={locked||phoneValues.length>=10} onClick={()=>setPhoneValues(old=>[...old,''])}>電話番号の入力欄を追加</button>
   <label>情報の出所<input maxLength={200} disabled={locked} value={sourceLabel} onChange={e=>setSourceLabel(e.target.value)}/></label>
   <label>登録理由<textarea maxLength={1000} disabled={locked} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   {!plan.ok&&phoneValues.some(v=>v.trim())&&<p>{issues[plan.issue]}{'row' in plan&&plan.row?'（'+plan.row+'番目）':''}</p>}
   <p>新しい番号はすべて未確認情報として申請します。現在の番号を上書きしません。</p>
   <button disabled={disabled||busy||(!retryPending&&(!plan.ok||loading||!people))}>{retryPending?'同じ申請を再送':phoneValues.length+' 番号を追加申請'}</button>
  </form>}
 </section>;
}

function ContactQueue({csrf,url,mode,revision,disabled,onBusy,onCommitted}:{csrf:string;url:string;mode:'OWN'|'REVIEW';revision:number;disabled:boolean;onBusy:(busy:boolean)=>void;onCommitted:()=>void}){
 const [open,setOpen]=useState(false),[page,setPage]=useState<ContactAddQueuePage|null>(null),[cursor,setCursor]=useState<string|null>(null);
 const [refresh,setRefresh]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [selected,setSelected]=useState<string|null>(null),[summary,setSummary]=useState('');
 const inFlight=useRef(false);
 useEffect(()=>{
  if(!open){setPage(null);return;}
  let active=true;setBusy(true);setPage(null);setError('');setSelected(null);setSummary('');
  api<ContactAddQueuePage>(url+'&mode='+mode+(cursor?'&cursor='+cursor:''))
   .then(result=>{if(active)setPage(result);}).catch(()=>{if(active)setError('申請一覧を取得できませんでした。');})
   .finally(()=>{if(active)setBusy(false);});
  return()=>{active=false;};
 },[url,mode,open,cursor,refresh,revision]);
 async function confirm(item:ContactAddQueueItem){
  if(disabled||busy||inFlight.current||!page?.canReview||selected!==item.changeId||!summary.trim())return;
  if(!window.confirm('資料と登録先を確認し、'+item.numbers.length+' 番号の追加を確定しますか？'))return;
  inFlight.current=true;setBusy(true);onBusy(true);setError('');setNotice('');
  try{
   const result=await api<{changeId:string;status:string}>(BASE+'/changes/'+item.changeId+'/confirm',csrf,{attestation:'REVIEWED_CONTACT_SOURCE_V1',summary:summary.trim()});
   if(result.changeId!==item.changeId||result.status!=='COMMITTED')throw Error('Unexpected result');
   setNotice('電話番号の追加を確定しました。');setCursor(null);setRefresh(v=>v+1);onCommitted();
  }catch{setError('確定できなかったか結果不明です。同じ理由で再送するか一覧を更新してください。');}
  finally{inFlight.current=false;setBusy(false);onBusy(false);}
 }
 const title=mode==='OWN'?'電話番号の追加申請履歴':'電話番号の確認待ち';
 return <section aria-label={title}>
  <h4>{title}</h4><button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{setOpen(!open);setCursor(null);setNotice('');}}>{open?'閉じる':'確認する'}</button>
  {open&&<>
   <button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{setCursor(null);setRefresh(v=>v+1);}}>最新情報を確認</button>
   {busy&&<p role="status">申請を確認しています…</p>}{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   {page&&!page.items.length&&<p>該当する申請はありません。</p>}
   {page?.items.map(item=><article className="card" key={item.changeId}>
    <h5>{item.personName??'企業共通'} ／ {statusLabels[item.status]}</h5>
    <ul>{item.numbers.map(n=><li key={n.normalizedPhone}>{n.displayPhone}</li>)}</ul>
    <p>出所：{item.sourceLabel}</p><p>理由：{item.reason}</p>
    {mode==='REVIEW'&&page.canReview&&<>
     <button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{setSelected(item.changeId);setSummary('');}}>追加内容を確認</button>
     {selected===item.changeId&&<form onSubmit={e=>{e.preventDefault();void confirm(item);}}>
      <label>登録先・資料の確認理由<textarea maxLength={1000} value={summary} disabled={disabled||busy} onChange={e=>setSummary(e.target.value)}/></label>
      <p>資料の採用確認です。番号の実態確認や本人確認ではありません。</p>
      <button disabled={disabled||busy||!summary.trim()}>確認して追加を確定</button>
     </form>}
    </>}
   </article>)}
   {page?.nextCursor&&<button type="button" disabled={disabled||busy} onClick={()=>setCursor(page.nextCursor)}>次へ</button>}
   {cursor&&<button type="button" className="secondary" disabled={disabled||busy} onClick={()=>setCursor(null)}>先頭へ</button>}
  </>}
 </section>;
}
