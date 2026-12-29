import {useEffect,useState,useRef} from 'react';
import {api} from './api.js';
import {RequestPushSettings} from './request-push-settings.js';
import {
 clearRequestBadge,
 refreshRequestBadge
} from './request-badge.js';
import {requestLabels,requestStatusLabels,type RequestType,type RequestStatus} from '../../../../packages/domain/src/service-request.js';
type Context={serviceId:string;contractProfileId:string;bindingId?:string;name:string;canCreate:boolean;types:RequestType[]};
type Summary={id:string;type:RequestType;customerName:string;content:string;createdAt:string;status:RequestStatus;revision:number};
type Detail=Summary&{teams?:{state:string;attempt:number;canDispatch:boolean}|null;contactName:string;desiredAt:string|null;side:'SENT'|'RECEIVED';canRespond:boolean;history:{revision:number;status:RequestStatus;comment:string;recordedAt:string}[]};
type Notice={id:string;requestId:string;kind:'CREATED'|'STARTED'|'COMMENTED'|'COMPLETED';createdAt:string;read:boolean};
type Inbox={unread:number;items:Notice[]};
const noticeLabels={CREATED:'新しい対応依頼',STARTED:'対応開始',COMMENTED:'対応コメント追加',COMPLETED:'対応完了'};
type TeamsRoster={enabled:boolean;items:{id:string;name:string}[]};
type List={items:Summary[];nextCursor:string|null};
const key=(c:Context)=>[c.serviceId,c.contractProfileId,c.bindingId??''].join(':');
const bindingParams=(c:Context|undefined)=>c?.bindingId?{bindingId:c.bindingId}:{};
const bindingQuery=(c:Context|undefined)=>c?.bindingId?'?'+new URLSearchParams({bindingId:c.bindingId}):'';
const message=(e:unknown)=>e instanceof Error?e.message:'処理を完了できませんでした。';
const format=(v:string)=>new Date(v).toLocaleString('ja-JP');
export function ServiceRequestUI({csrf,contexts,initialId,onExit,requireContextChoice=false}:{
 csrf:string;contexts:Context[];initialId:string|null;onExit?:()=>void;requireContextChoice?:boolean;
}){
 const [selected,setSelected]=useState((!requireContextChoice||contexts.length===1)&&contexts[0]?key(contexts[0]):'');
 const c=contexts.find(x=>key(x)===selected);
 const [mode,setMode]=useState<'LIST'|'CREATE'|'DETAIL'|'NOTICES'>(initialId?'DETAIL':'LIST');
 const [side,setSide]=useState<'SENT'|'RECEIVED'>('RECEIVED');
 const [detailId,setDetailId]=useState(initialId??'');
 const [detailBinding,setDetailBinding]=useState('');
 const [detail,setDetail]=useState<Detail|null>(null);
 const [items,setItems]=useState<Summary[]>([]);
 const [cursor,setCursor]=useState<string|null>(null);
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [inbox,setInbox]=useState<Inbox|null>(null);
 const [noticeError,setNoticeError]=useState(false);
 const [noticeRefresh,setNoticeRefresh]=useState(0);
 const [refresh,setRefresh]=useState(0);
 const [roster,setRoster]=useState<TeamsRoster|null>(null);
 const [mentions,setMentions]=useState<string[]>([]);
 const [rosterError,setRosterError]=useState(false);
 const [rosterRefresh,setRosterRefresh]=useState(0);
 const [type,setType]=useState<RequestType|''>('');
 const [target,setTarget]=useState('');
 const [targets,setTargets]=useState<{id:string;name:string}[]>([]);
 const [targetCursor,setTargetCursor]=useState<string|null>(null);
 const [targetsError,setTargetsError]=useState(false);
 const [content,setContent]=useState('');
 const [customer,setCustomer]=useState('');
 const [contact,setContact]=useState('');
 const [desired,setDesired]=useState('');
 const [status,setStatus]=useState<'IN_PROGRESS'|'COMPLETED'>('IN_PROGRESS');
 const [comment,setComment]=useState('');
 const createKey=useRef<string|null>(null),replyKey=useRef<string|null>(null);
 const pending=useRef(false);
 const listGeneration=useRef(0);
 const base=c?'/api/requests?'+new URLSearchParams({serviceId:c.serviceId,contractProfileId:c.contractProfileId,side,...bindingParams(c)}):'';
 const rosterUrl=c?'/api/request-teams-recipients?'+new URLSearchParams({serviceId:c.serviceId,contractProfileId:c.contractProfileId,...bindingParams(c)}):'';
 const inboxUrl=c?'/api/request-notifications?'+new URLSearchParams({serviceId:c.serviceId,contractProfileId:c.contractProfileId,...bindingParams(c)}):'';
 const targetsUrl=c?.types.includes('ONSITE_REQUEST')?'/api/request-recipient-targets?'+new URLSearchParams({
  serviceId:c.serviceId,contractProfileId:c.contractProfileId,
 }):'';
 useEffect(()=>{
  if(mode!=='CREATE'||!targetsUrl)return;
  let live=true;
  setTarget('');setTargets([]);setTargetCursor(null);setTargetsError(false);
  void api<{items:{id:string;name:string}[];nextCursor:string|null}>(targetsUrl).then(result=>{
   if(live){setTargets(result.items);setTargetCursor(result.nextCursor);}
  }).catch(()=>{if(live)setTargetsError(true);});
  return ()=>{live=false;};
 },[mode,targetsUrl]);
 async function moreTargets(){
  if(!targetCursor||busy)return;
  setBusy(true);
  try{
   const result=await api<{items:{id:string;name:string}[];nextCursor:string|null}>(targetsUrl+'&after='+encodeURIComponent(targetCursor));
   setTargets(rows=>[...rows,...result.items]);setTargetCursor(result.nextCursor);
  }catch{setTargetsError(true);}
  finally{setBusy(false);}
 }
 useEffect(()=>{
  if(mode!=='CREATE'||!rosterUrl)return;
  let active=true;setRoster(null);setMentions([]);setRosterError(false);
  api<TeamsRoster>(rosterUrl).then(x=>{if(active)setRoster(x);}).catch(()=>{if(active)setRosterError(true);});
  return()=>{active=false;};
 },[mode,rosterUrl,rosterRefresh]);
 useEffect(()=>{
  if(!inboxUrl)return;
  let active=true,running=false;setInbox(null);setNoticeError(false);
  const poll=async()=>{if(running||!active)return;running=true;try{const data=await api<Inbox>(inboxUrl);if(active){setInbox(data);setNoticeError(false);}}catch{if(active){setInbox(null);setNoticeError(true);}}finally{running=false;}};
  void poll();const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void poll();},30000);
  const visible=()=>{if(document.visibilityState==='visible')void poll();};
  document.addEventListener('visibilitychange',visible);
  return()=>{active=false;window.clearInterval(timer);document.removeEventListener('visibilitychange',visible);};
 },[inboxUrl,noticeRefresh]);
 useEffect(()=>{
  if(mode!=='LIST'||!base)return;
  let active=true;const generation=++listGeneration.current;
  setItems([]);setCursor(null);setError('');
  api<List>(base).then(x=>{if(active&&generation===listGeneration.current){setItems(x.items);setCursor(x.nextCursor);}}).catch(e=>{if(active)setError(message(e));});
  return()=>{active=false;listGeneration.current++;};
 },[base,mode,refresh]);
 useEffect(()=>{
  if(mode!=='DETAIL'||!detailId)return;
  let active=true;setDetail(null);setError('');
  api<Detail>('/api/requests/'+detailId+detailBinding).then(async x=>{if(!active)return;setDetail(x);try{await api('/api/requests/'+x.id+'/acknowledge'+detailBinding,csrf,{throughRevision:x.revision});if(active){
 setNoticeRefresh(n=>n+1);
 window.dispatchEvent(new Event('request-notification-changed'));
}}catch{if(active)setNoticeError(true);}}).catch(e=>{if(active)setError(message(e));});
  return()=>{active=false;};
 },[detailId,detailBinding,mode,refresh,csrf]);
 function open(id:string){setDetailId(id);setDetailBinding(bindingQuery(c));setComment('');setStatus('IN_PROGRESS');replyKey.current=null;setMode('DETAIL');}
 function goList(){setError('');setMode('LIST');}
 async function more(){
  if(!cursor||pending.current)return;pending.current=true;setBusy(true);
  const generation=listGeneration.current;
  try{const x=await api<List>(base+'&beforeId='+encodeURIComponent(cursor));if(generation===listGeneration.current){setItems(old=>[...old,...x.items]);setCursor(x.nextCursor);}}
  catch(e){if(generation===listGeneration.current)setError(message(e));}finally{pending.current=false;setBusy(false);}
 }
 async function submit(){
  if(!c||!type||!content.trim()||pending.current||!roster)return;
  pending.current=true;setBusy(true);setError('');
  try{
   createKey.current??=crypto.randomUUID();
   const teams=roster.enabled?{mode:mentions.length===0?'NONE':mentions.length===roster.items.length?'ALL':'SELECTED',recipientIds:mentions}:undefined;
   const result=await api<{id:string}>('/api/requests',csrf,{serviceId:c.serviceId,contractProfileId:c.contractProfileId,...bindingParams(c),id:createKey.current,type,content,customerName:customer,contactName:contact,desiredAt:desired?new Date(desired).toISOString():null,...(teams?{teams}:{}),...(target?{targetBindingId:target}:{})});
   createKey.current=null;setMentions([]);setType('');setContent('');setCustomer('');setContact('');setDesired('');setSide('SENT');open(result.id);
  }catch(e){setError(message(e));}finally{pending.current=false;setBusy(false);}
 }
 async function dispatchTeams(){
  if(!detail?.teams?.canDispatch||pending.current)return;
  pending.current=true;setBusy(true);setError('');
  try{await api('/api/requests/'+detail.id+'/teams-dispatch',csrf,{commandId:crypto.randomUUID(),retry:detail.teams.state==='REJECTED'});}
  catch(e){setError(message(e));}finally{pending.current=false;setBusy(false);setRefresh(n=>n+1);}
 }
 async function respond(){
  if(!detail?.canRespond||pending.current||(status==='COMPLETED'&&!comment.trim()))return;
  pending.current=true;setBusy(true);setError('');
  try{
   replyKey.current??=crypto.randomUUID();
   await api('/api/requests/'+detail.id+'/responses'+detailBinding,csrf,{commandId:replyKey.current,expectedRevision:detail.revision,status,comment});
   replyKey.current=null;setComment('');setRefresh(n=>n+1);
  }catch(e){setError(message(e));}finally{pending.current=false;setBusy(false);}
 }
 return <section className="request-portal" aria-label="対応依頼">
  <h1>対応依頼</h1>
  <div className="request-actions">
   {onExit&&<button className="secondary" disabled={busy} onClick={onExit}>FACTACTへ戻る</button>}
   <button className="secondary" disabled={busy} onClick={goList}>依頼一覧</button>
   <button className="secondary" disabled={busy} onClick={()=>{setMode('NOTICES');setNoticeRefresh(n=>n+1);}}>通知{inbox?'（未読 '+inbox.unread+'件）':''}</button>
   <button disabled={busy||!c?.canCreate} onClick={()=>{setError('');setMode('CREATE');}}>対応依頼を登録</button>
  </div>
  {error&&<p role="alert">{error}</p>}
  {noticeError&&<p role="status">通知を確認できませんでした。通知画面から再確認してください。</p>}
  {mode!=='DETAIL'&&<label>サービス<select value={selected} disabled={busy||mode==='CREATE'} onChange={e=>{setSelected(e.target.value);setType('');}}><option value="">選択してください</option>{contexts.map(x=><option key={key(x)} value={key(x)}>{x.name}</option>)}</select></label>}
  {mode==='NOTICES'&&<><h2>通知一覧</h2>{inbox&&<p>未読 {inbox.unread}件（最新50件を表示）</p>}{inbox?.items.length===0&&<p>通知はありません。</p>}{inbox?.items.map(n=><article key={n.id}><strong>{noticeLabels[n.kind]}</strong> {!n.read&&<span className="badge">未読</span>}<time>{format(n.createdAt)}</time><button className="secondary" disabled={busy} onClick={()=>open(n.requestId)}>依頼詳細を開く</button></article>)}</>}
  {mode==='LIST'&&<><div className="request-actions"><button aria-pressed={side==='RECEIVED'} className="secondary" disabled={busy} onClick={()=>setSide('RECEIVED')}>受信依頼</button><button aria-pressed={side==='SENT'} className="secondary" disabled={busy} onClick={()=>setSide('SENT')}>送信依頼</button><button className="secondary" disabled={busy} onClick={()=>setRefresh(n=>n+1)}>更新</button></div>
   {items.length===0&&!error&&<p>表示する依頼がありません。</p>}
   {items.map(x=><article key={x.id}><strong>{requestLabels[x.type]}</strong> <span className="badge">{requestStatusLabels[x.status]}</span><p>{x.customerName}</p><p className="request-text">{x.content}</p><time>{format(x.createdAt)}</time><button className="secondary" disabled={busy} onClick={()=>open(x.id)}>詳細を開く</button></article>)}
   {cursor&&<button disabled={busy} onClick={()=>void more()}>さらに表示</button>}</>}
  {mode==='CREATE'&&c?.canCreate&&<form className="card" onSubmit={e=>{e.preventDefault();void submit();}}>
   <h2>対応依頼を登録</h2>
   <fieldset disabled={busy}><label>依頼種別<select required value={type} onChange={e=>{setType(e.target.value as RequestType|'');}}><option value="">選択してください</option>{c.types.map(t=><option key={t} value={t}>{requestLabels[t]}</option>)}</select></label>
   {targetsUrl&&<>
    <label>公開先のサービス利用対象<select value={target} onChange={e=>setTarget(e.target.value)}>
     <option value="">利用対象側に公開しない</option>{targets.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
    </select></label>
    {targetCursor&&<button type="button" onClick={()=>void moreTargets()}>利用対象をさらに表示</button>}
    {targetsError&&<p role="alert">利用対象を取得できませんでした。</p>}
   </>}
   <label>対象企業名（任意）<input maxLength={200} value={customer} onChange={e=>setCustomer(e.target.value)}/></label>
   <label>対象担当者名（任意）<input maxLength={200} value={contact} onChange={e=>setContact(e.target.value)}/></label>
   <label>依頼内容<textarea required maxLength={4000} value={content} onChange={e=>setContent(e.target.value)}/></label>
   <label>希望日時（任意）<input type="datetime-local" value={desired} onChange={e=>setDesired(e.target.value)}/></label>
   {!roster&&!rosterError&&<p role="status">通知先を確認しています…</p>}
   {rosterError&&<p role="alert">通知先を取得できませんでした。<button type="button" className="secondary" onClick={()=>setRosterRefresh(n=>n+1)}>再取得</button></p>}
   {roster?.enabled&&<fieldset className="teams-roster"><legend>Teams通知先（任意）</legend><div className="request-actions"><button type="button" className="secondary" onClick={()=>setMentions(roster.items.map(x=>x.id))}>全員選択</button><button type="button" className="secondary" onClick={()=>setMentions([])}>全員解除</button></div>
    <div className="teams-roster-grid">{roster.items.map(x=><label key={x.id}><input type="checkbox" checked={mentions.includes(x.id)} onChange={e=>setMentions(old=>e.target.checked?[...old,x.id]:old.filter(id=>id!==x.id))}/>{x.name}</label>)}</div>
    <p>{mentions.length===0?'メンションなしでチャネルに通知します。':mentions.length+'名にメンションします。'}</p></fieldset>}
   <button type="submit" disabled={!roster||!type||!content.trim()}>依頼を登録</button></fieldset></form>}
  {mode==='DETAIL'&&detail&&<article><h2>{requestLabels[detail.type]}</h2><span className="badge">{requestStatusLabels[detail.status]}</span><p>{detail.side==='SENT'?'送信依頼':'受信依頼'}</p><p>{detail.customerName} {detail.contactName}</p><p className="request-text">{detail.content}</p><time>{format(detail.createdAt)}</time>{detail.desiredAt&&<p>希望日時：{format(detail.desiredAt)}</p>}
   {detail.teams&&<section><h3>Teams通知</h3><p>{({PENDING:'未送信',SENDING:'送信処理中・結果確認が必要',ACCEPTED:'Workflow受付済み（投稿未確認）',REJECTED:'送信拒否',UNKNOWN:'送信結果不明・要確認'} as Record<string,string>)[detail.teams.state]??'要確認'}</p>{detail.teams.canDispatch&&['PENDING','REJECTED'].includes(detail.teams.state)&&<button className="secondary" disabled={busy} onClick={()=>void dispatchTeams()}>{detail.teams.state==='REJECTED'?'再送する':'送信する'}</button>}</section>}
   <h3>対応履歴</h3>{detail.history.length===0&&<p>回答はまだありません。</p>}<ol className="timeline">{detail.history.map(h=><li key={h.revision}><strong>{requestStatusLabels[h.status]}</strong><time>{format(h.recordedAt)}</time><p className="request-text">{h.comment}</p></li>)}</ol>
   {detail.canRespond&&<form onSubmit={e=>{e.preventDefault();void respond();}}><fieldset disabled={busy}><label>対応状況<select value={status} onChange={e=>setStatus(e.target.value as typeof status)}><option value="IN_PROGRESS">対応中</option><option value="COMPLETED">対応完了</option></select></label><label>対応結果・コメント<textarea required={status==='COMPLETED'} maxLength={4000} value={comment} onChange={e=>setComment(e.target.value)}/></label><button type="submit" disabled={status==='COMPLETED'&&!comment.trim()}>対応内容を保存</button></fieldset></form>}
  </article>}
 </section>;
}
export function RequestEntryPoint({csrf,initialId,children,portalOnly=false}:{csrf:string;initialId:string|null;children:React.ReactNode;portalOnly?:boolean}){
 const [contexts,setContexts]=useState<Context[]|null>(null);
 const [error,setError]=useState('');
 const [open,setOpen]=useState(!!initialId||portalOnly);
 useEffect(()=>{let active=true;api<Context[]>('/api/request-contexts').then(x=>{if(active)setContexts(x);}).catch(e=>{if(active){setContexts([]);setError(message(e));}});return()=>{active=false;};},[]);
 useEffect(()=>{
  if(!contexts)return;

  const refreshBadge=()=>{
   void refreshRequestBadge(contexts);
  };

  refreshBadge();

  const timer=window.setInterval(()=>{
   if(document.visibilityState==='visible')
    refreshBadge();
  },30000);

  const visible=()=>{
   if(document.visibilityState==='visible')
    refreshBadge();
  };

  document.addEventListener('visibilitychange',visible);
  window.addEventListener(
   'request-notification-changed',refreshBadge
  );

  return()=>{
   window.clearInterval(timer);
   document.removeEventListener('visibilitychange',visible);
   window.removeEventListener(
    'request-notification-changed',refreshBadge
   );
   void clearRequestBadge();
  };
 },[contexts]);

 if((initialId||portalOnly)&&contexts===null)return <p role="status">依頼を確認しています…</p>;
 if((initialId||portalOnly)&&contexts?.length===0)return <p role="alert">{error||'依頼を参照できません。'}</p>;
 return <>{contexts&&contexts.length>0&&<RequestPushSettings csrf={csrf}/>}{contexts&&contexts.length>0&&open?<ServiceRequestUI csrf={csrf} contexts={contexts} initialId={initialId} requireContextChoice={portalOnly} {...(!portalOnly?{onExit:()=>{if(initialId)window.location.assign('/');else setOpen(false);}}:{})}/>:<>{contexts&&contexts.length>0&&<div className="request-launch"><button onClick={()=>setOpen(true)}>対応依頼</button></div>}{children}</>}</>;
}
