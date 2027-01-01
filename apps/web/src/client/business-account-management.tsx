import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api,ApiError} from './api.js';
import {DirectPersonContactUI} from './direct-person-contact-ui.js';

const base='/api/scoped/registry/contact-management/business-accounts';
type Page<T>={items:T[];nextCursor:string|null};
type Scope={serviceId:string;contractProfileId:string;serviceRecipientId:string;owner:{kind:'ORGANIZATION'|'PERSON';id:string}};
type Target=Scope&{ownerName:string;serviceName:string;canAdd:boolean;canUpdate:boolean;canReview:boolean};
type Account={assignmentId:string;applicationId:string;applicationName:string;namespaceKey:string;accountIdentifier:string;
 status:'ACTIVE'|'ENDED';effectiveFrom:string;effectiveTo:string|null};
type Proposal={changeId:string;status:string;operation:string;applicationName:string|null;accountIdentifier:string|null;sourceLabel:string;reason:string};
type Operation='ADD'|'REPLACE'|'RETIRE';
const operations={ADD:'登録',REPLACE:'訂正',RETIRE:'利用終了'};

export function BusinessAccountManagement({csrf,disabled,scope}:{csrf:string;disabled:boolean;
 scope?:Pick<Scope,'serviceId'|'contractProfileId'|'serviceRecipientId'>;
}){
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[search,setSearch]=useState('');
 const [cursor,setCursor]=useState<string|null>(null),[page,setPage]=useState<Page<Target>|null>(null);
 const [target,setTarget]=useState<Target|null>(null),[error,setError]=useState('');
 const [person,setPerson]=useState<{id:string;name:string}|null>(null);
 const [busy,setBusy]=useState(false);
 const scopedItems=page?.items.filter(item=>!scope||
  (item.serviceId===scope.serviceId&&item.contractProfileId===scope.contractProfileId&&item.serviceRecipientId===scope.serviceRecipientId));
 useEffect(()=>{
  if(!open||target)return;
  let current=true;setPage(null);setError('');
  void api<Page<Target>>(base+'/directory',csrf,{query:search,cursor,limit:20})
   .then(data=>{if(current)setPage(data);}).catch(()=>{if(current)setError('利用対象を取得できませんでした。');});
  return()=>{current=false;};
 },[csrf,open,search,cursor,target]);
 return <section className="card" aria-label="業務アカウント管理">
  <h2>業務アカウント管理</h2>
  <button type="button" disabled={disabled||busy} onClick={()=>{
   if(target&&!window.confirm('業務アカウント管理を閉じますか？未送信の入力は失われます。'))return;
   setOpen(!open);setTarget(null);setPerson(null);setCursor(null);
  }}>{open?'業務アカウント管理を閉じる':'業務アカウント管理を開く'}</button>
  {open&&!target&&<>
   <form onSubmit={e=>{e.preventDefault();setCursor(null);setSearch(query.trim());}}>
    <label>利用対象名・サービス名<input value={query} maxLength={100} disabled={disabled} onChange={e=>setQuery(e.target.value)}/></label>
    <button disabled={disabled}>管理対象を検索</button>
   </form>
   {error&&<p role="alert">{error}</p>}
   {scopedItems?.length===0&&<p>このページに管理できる利用対象はありません。</p>}
   <ul>{scopedItems?.map(item=><li key={item.serviceRecipientId}>
    <button type="button" disabled={disabled} onClick={()=>setTarget(item)}>
     {item.ownerName}（{item.owner.kind==='PERSON'?'個人':'企業'}）／{item.serviceName}
    </button>
   </li>)}</ul>
   {page?.nextCursor&&<button type="button" onClick={()=>setCursor(page.nextCursor)}>次へ</button>}
   {cursor&&<button type="button" onClick={()=>setCursor(null)}>先頭へ</button>}
  </>}
  {open&&target&&<>
   <button type="button" disabled={disabled||busy} onClick={()=>{
    if(window.confirm('利用対象の選択へ戻りますか？未送信の入力は失われます。')){setTarget(null);setPerson(null);}
   }}>利用対象の選択へ戻る</button>
   {target.owner.kind==='ORGANIZATION'&&<AffiliatedOwnerPicker key={target.serviceRecipientId} csrf={csrf}
    target={target} disabled={disabled||busy} selected={person} onSelect={setPerson}/>}
   <AccountTarget key={target.serviceRecipientId+':'+(person?.id??target.owner.id)} csrf={csrf}
    target={person?{...target,owner:{kind:'PERSON',id:person.id},ownerName:person.name}:target} disabled={disabled} onBusy={setBusy}/>
   {target.owner.kind==='PERSON'&&<DirectPersonContactUI key={'contact:'+target.serviceRecipientId}
    csrf={csrf} disabled={disabled||busy} serviceId={target.serviceId} contractProfileId={target.contractProfileId}
    serviceRecipientId={target.serviceRecipientId} personId={target.owner.id}
    canAdd={target.canAdd} canReview={target.canReview} canUpdate={target.canUpdate}/>}
  </>}
 </section>;
}

function AffiliatedOwnerPicker({csrf,target,disabled,selected,onSelect}:{
 csrf:string;target:Target;disabled:boolean;selected:{id:string;name:string}|null;
 onSelect:(person:{id:string;name:string}|null)=>void;
}){
 const [open,setOpen]=useState(false),[page,setPage]=useState<Page<{id:string;name:string}>|null>(null);
 const [cursor,setCursor]=useState<string|null>(null),[error,setError]=useState(false);
 useEffect(()=>{
  if(!open)return;
  let live=true;setPage(null);setError(false);
  void api<Page<{id:string;name:string}>>(base+'/affiliated-people',csrf,{serviceId:target.serviceId,
   contractProfileId:target.contractProfileId,serviceRecipientId:target.serviceRecipientId,organizationId:target.owner.id,cursor})
   .then(result=>{if(live)setPage(result);}).catch(()=>{if(live)setError(true);});
  return ()=>{live=false;};
 },[open,cursor,csrf,target]);
 const select=(person:{id:string;name:string}|null)=>{
  if(selected?.id===person?.id||window.confirm('アカウントの所有者を切り替えますか？未送信の入力は失われます。'))onSelect(person);
 };
 return <section aria-label="業務アカウントの所有者">
  <p>管理対象：{selected?.name??target.ownerName}</p>
  <button disabled={disabled} type="button" onClick={()=>setOpen(!open)}>{open?'所属する個人を閉じる':'所属する個人を選ぶ'}</button>
  {selected&&<button disabled={disabled} type="button" onClick={()=>select(null)}>企業に戻す</button>}
  {open&&<>
   {error&&<p role="alert">所属する個人を取得できませんでした。</p>}
   <ul>{page?.items.map(person=><li key={person.id}><button disabled={disabled} type="button" onClick={()=>select(person)}>{person.name}</button></li>)}</ul>
   {page?.nextCursor&&<button disabled={disabled} type="button" onClick={()=>setCursor(page.nextCursor)}>次へ</button>}
   {cursor&&<button disabled={disabled} type="button" onClick={()=>setCursor(null)}>先頭へ</button>}
  </>}
 </section>;
}

function AccountTarget({csrf,target,disabled,onBusy}:{csrf:string;target:Target;disabled:boolean;onBusy:(value:boolean)=>void}){
 const {serviceId,contractProfileId,serviceRecipientId,owner}=target;
 const [operation,setOperation]=useState<Operation>(()=>target.canAdd?'ADD':'REPLACE'),[mode,setMode]=useState<'OWN'|'REVIEW'>('OWN');
 const [cursor,setCursor]=useState<string|null>(null),[queueCursor,setQueueCursor]=useState<string|null>(null);
 const [page,setPage]=useState<Page<Account>|null>(null),[queue,setQueue]=useState<Page<Proposal>|null>(null);
 const [revision,setRevision]=useState(0),[notice,setNotice]=useState(''),[error,setError]=useState('');
 const [readError,setReadError]=useState(''),[queueError,setQueueError]=useState('');
 const [busy,setBusy]=useState(false),[retry,setRetry]=useState(false);
 const [selectedReview,setSelectedReview]=useState<string|null>(null);
 const pending=useRef<Record<string,unknown>|null>(null),running=useRef(false);
 const locked=disabled||busy;
 useEffect(()=>{onBusy(busy||retry);return()=>onBusy(false);},[busy,retry,onBusy]);
 useEffect(()=>{
  let current=true;setPage(null);setReadError('');
  void api<Page<Account>>(base+'/list',csrf,{serviceId,contractProfileId,serviceRecipientId,owner,cursor,limit:20})
   .then(data=>{if(current)setPage(data);}).catch(()=>{if(current)setReadError('業務アカウントの履歴を取得できませんでした。');});
  return()=>{current=false;};
 },[csrf,serviceId,contractProfileId,serviceRecipientId,owner,cursor,revision]);
 useEffect(()=>{
  let current=true;setQueue(null);setQueueError('');
  void api<Page<Proposal>>(base+'/queue',csrf,{serviceId,contractProfileId,serviceRecipientId,owner,mode,cursor:queueCursor,limit:20})
   .then(data=>{if(current)setQueue(data);}).catch(()=>{if(current)setQueueError('業務アカウントの申請を取得できませんでした。');});
  return()=>{current=false;};
 },[csrf,serviceId,contractProfileId,serviceRecipientId,owner,mode,queueCursor,revision]);
 async function propose(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(locked||running.current)return;
  const form=event.currentTarget;
  if(!pending.current){
   if(!window.confirm('業務アカウントの'+operations[operation]+'を申請しますか？'))return;
   const fields=new FormData(form),field=(name:string)=>String(fields.get(name)??'').trim();
   const applicationId=field('applicationId');
   pending.current={serviceId,contractProfileId,serviceRecipientId,owner,operation,requestId:crypto.randomUUID(),
    ...(operation==='ADD'?{}:{assignmentId:field('assignmentId')}),
    ...(operation==='RETIRE'?{}:{accountIdentifier:field('identifier'),applicationRef:applicationId?{applicationId}:
     {name:field('applicationName'),namespaceKey:field('namespaceKey')}}),
    sourceLabel:field('source'),reason:field('reason')};
  }
  running.current=true;setBusy(true);setError('');setNotice('');
  try{
   await api(base+'/propose',csrf,pending.current);
   pending.current=null;setRetry(false);form.reset();setNotice('申請を保存しました。別の確認者による確定が必要です。');
   setMode('OWN');setQueueCursor(null);setRevision(n=>n+1);
  }catch(e){
   if(e instanceof ApiError&&e.status>=400&&e.status<500){
    pending.current=null;setRetry(false);setError('申請できませんでした。対象、重複、権限を確認してください。');
   }else{setRetry(true);setError('結果を確認できません。同じ申請内容で再送できます。');}
  }finally{running.current=false;setBusy(false);}
 }
 async function confirm(event:FormEvent<HTMLFormElement>,changeId:string){
  event.preventDefault();
  if(locked||retry||running.current||!window.confirm('根拠を確認し、この業務アカウント申請を確定しますか？'))return;
  const summary=String(new FormData(event.currentTarget).get('summary')??'').trim();
  running.current=true;setBusy(true);setError('');setNotice('');
  try{
   await api(base+'/confirm',csrf,{changeId,summary});
   setSelectedReview(null);setNotice('申請を確定しました。');setCursor(null);setQueueCursor(null);setRevision(n=>n+1);
  }catch{setError('確定結果を確認できません。申請一覧を更新してください。');}
  finally{running.current=false;setBusy(false);}
 }
 const active=page?.items.filter(row=>row.status==='ACTIVE')??[];
 const candidates=[...new Map(page?.items.map(row=>[row.applicationId,row])).values()];
 const [selectedApplication,setSelectedApplication]=useState('');
 return <>
  <h3>{target.ownerName}／{target.serviceName}</h3>
  {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}{readError&&<p role="alert">{readError}</p>}
  <h4>業務アカウントと履歴</h4>
  {page?.items.length===0&&<p>登録済みの業務アカウントはありません。</p>}
  <ul>{page?.items.map(row=><li key={row.assignmentId}>{row.applicationName}（{row.namespaceKey}）／{row.accountIdentifier}／
   {row.status==='ACTIVE'?'利用中':'利用終了'}（{new Date(row.effectiveFrom).toLocaleString('ja-JP')}～
   {row.effectiveTo?new Date(row.effectiveTo).toLocaleString('ja-JP'):''}）</li>)}</ul>
  {page?.nextCursor&&<button type="button" disabled={locked||retry} onClick={()=>setCursor(page.nextCursor)}>履歴の次ページ</button>}
  {cursor&&<button type="button" disabled={locked||retry} onClick={()=>setCursor(null)}>履歴の先頭</button>}
  <button type="button" disabled={locked||retry} onClick={()=>setRevision(n=>n+1)}>一覧を更新</button>
  {(target.canAdd||target.canUpdate)&&<form onSubmit={event=>void propose(event)}>
   <fieldset disabled={locked||retry}>
    <legend>業務アカウントの申請</legend>
    <label>操作<select value={operation} onChange={e=>{setOperation(e.target.value as Operation);setSelectedApplication('');}}>
     {target.canAdd&&<option value="ADD">登録</option>}
     {target.canUpdate&&<><option value="REPLACE">訂正</option><option value="RETIRE">利用終了</option></>}
    </select></label>
    {operation!=='ADD'&&<label>現在の業務アカウント<select name="assignmentId" required>
     <option value="">選択してください</option>{active.map(row=><option key={row.assignmentId} value={row.assignmentId}>{row.applicationName}／{row.accountIdentifier}</option>)}
    </select></label>}
    {operation!=='RETIRE'&&<>
     <label>利用システム<select name="applicationId" value={selectedApplication} onChange={e=>setSelectedApplication(e.target.value)}>
      <option value="">新規利用システム</option>{candidates.map(row=><option key={row.applicationId} value={row.applicationId}>{row.applicationName}（{row.namespaceKey}）</option>)}
     </select></label>
     {!selectedApplication&&<>
      <label>利用システム名<input name="applicationName" required maxLength={200}/></label>
      <label>名前空間<input name="namespaceKey" required maxLength={200}/></label>
     </>}
     <label>アカウント識別子<input name="identifier" required maxLength={320}/></label>
    </>}
    <label>登録根拠<input name="source" required maxLength={200}/></label>
    <label>申請理由<input name="reason" required maxLength={1000}/></label>
   </fieldset>
   <button disabled={locked}>{retry?'同じ申請を再送':'申請する'}</button>
  </form>}
  <h4>業務アカウントの申請履歴</h4>
  <label>表示対象<select value={mode} disabled={locked||retry} onChange={e=>{
   setSelectedReview(null);setQueueCursor(null);setMode(e.target.value==='REVIEW'?'REVIEW':'OWN');
  }}><option value="OWN">自分の申請</option>{target.canReview&&<option value="REVIEW">確認待ち</option>}</select></label>
  {queueError&&<p role="alert">{queueError}</p>}
  {queue?.items.length===0&&<p>該当する申請はありません。</p>}
  <ul>{queue?.items.map(row=><li key={row.changeId}>
   {operations[row.operation as Operation]}／{row.applicationName??'既存アカウント'}／{row.accountIdentifier??''}／
   {row.status==='PROPOSED'?'確認待ち':row.status==='COMMITTED'?'確定済み':row.status}。根拠：{row.sourceLabel}。理由：{row.reason}
   {mode==='REVIEW'&&row.status==='PROPOSED'&&(
    selectedReview===row.changeId?<form onSubmit={event=>void confirm(event,row.changeId)}>
     <label>独立確認の根拠<input name="summary" required maxLength={1000} disabled={locked||retry}/></label>
     <button disabled={locked||retry}>確定</button>
     <button type="button" onClick={()=>setSelectedReview(null)} disabled={locked||retry}>取消</button>
    </form>:<button type="button" disabled={locked||retry} onClick={()=>setSelectedReview(row.changeId)}>確認する</button>
   )}
  </li>)}</ul>
  {queue?.nextCursor&&<button type="button" disabled={locked||retry} onClick={()=>setQueueCursor(queue.nextCursor)}>申請の次ページ</button>}
  {queueCursor&&<button type="button" disabled={locked||retry} onClick={()=>setQueueCursor(null)}>申請の先頭</button>}
 </>;
}
