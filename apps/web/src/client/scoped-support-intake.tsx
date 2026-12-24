import {IntakeMetadataFields,initialIntakeMetadata} from './intake-metadata-fields.js';
import {normalizeSupportIntakeMetadata} from '../../../../packages/domain/src/support-intake-metadata.js';
import type {CtiReceptionHint} from '../../../../packages/domain/src/cti-reception.js';
import {WebReceiptList} from './web-receipt-list.js';
import type {PublicReceiptView} from '../server/persistence/scoped-access-reader.js';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api,ApiError} from './api.js';
import {ScopedBeneficiaryConfirmation} from './scoped-beneficiary-confirmation.js';
import {MemberReceptionLookup,type ReceptionPersonHint} from './member-reception-lookup.js';
import {ScopedExistingCallerForm} from './scoped-existing-caller-form.js';

interface Service {id:string;name:string;canReceive:boolean}
interface ServicePage {items:Service[];nextCursor:string|null}
interface Receipt {eventId:string;workId:string|null}
type Decision='REQUIRED'|'NOT_APPLICABLE'|'DEFERRED';
interface PendingReceipt {eventId:string;workId:string|null;createdAt:string;callerName:string;organizationName:string;symptom:string;canStart:boolean}
interface PendingPage {items:PendingReceipt[];nextCursor:string|null}

function ScopedSupportIntake({csrf,serviceId,open,onOpenChange,onBeneficiaryConfirmed,onSelectWork,initialOrganization,initialCompany,initialWebReceipt,onWebReceiptRegistered,initialPersonHint,initialCti=null}:{csrf:string;serviceId:string;open:boolean;onOpenChange:(open:boolean)=>void;onBeneficiaryConfirmed?:()=>void;onSelectWork?:(id:string)=>boolean;initialOrganization?:{id:string;name:string};initialCompany?:string;initialWebReceipt?:PublicReceiptView;onWebReceiptRegistered?:()=>void;initialPersonHint?:ReceptionPersonHint;initialCti?:CtiReceptionHint|null}){
 const [mode,setMode]=useState<'NEW'|'EXISTING'>(initialOrganization?'EXISTING':'NEW');
 const [organizationName,setOrganizationName]=useState(initialCompany??initialWebReceipt?.company??''),[displayName,setDisplayName]=useState(initialWebReceipt?.name??'');
 const [email,setEmail]=useState(initialWebReceipt?.email??''),[symptom,setSymptom]=useState(initialWebReceipt?.description??'');
 const [metadata,setMetadata]=useState(()=>initialIntakeMetadata(initialCti,!!initialWebReceipt));
 useEffect(()=>{if(open)setMetadata(initialIntakeMetadata(initialCti,!!initialWebReceipt));},[open,initialCti,initialWebReceipt?.id]);
 const metadataValid=normalizeSupportIntakeMetadata(metadata)!==null;
 const [decision,setDecision]=useState<Decision>('REQUIRED');
 const [reason,setReason]=useState('');
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [receipt,setReceipt]=useState<Receipt|null>(null);
 const [beneficiaryConfirmed,setBeneficiaryConfirmed]=useState(false);
 const [held,setHeld]=useState<PendingReceipt[]>([]),[heldCursor,setHeldCursor]=useState<string|null>(null);
 const [heldRevision,setHeldRevision]=useState(0),[heldLoading,setHeldLoading]=useState(false);
 const [heldError,setHeldError]=useState('');
 const [resumedSymptom,setResumedSymptom]=useState('');
 useEffect(()=>{
  let live=true;setHeldLoading(true);setHeldError('');setHeld([]);setHeldCursor(null);
  api<PendingPage>('/api/scoped/support-intake/pending?serviceId='+encodeURIComponent(serviceId))
   .then(page=>{if(live){setHeld(page.items);setHeldCursor(page.nextCursor);}})
   .catch(()=>{if(live)setHeldError('保留中の受付を取得できませんでした。');})
   .finally(()=>{if(live)setHeldLoading(false);});
  return ()=>{live=false;};
 },[serviceId,heldRevision]);
 async function moreHeld(){
  if(!heldCursor||heldLoading||busy||open)return;
  setHeldLoading(true);setHeldError('');
  try{
   const page=await api<PendingPage>('/api/scoped/support-intake/pending?serviceId='+encodeURIComponent(serviceId)+'&cursor='+encodeURIComponent(heldCursor));
   setHeld(old=>[...old,...page.items.filter(item=>!old.some(x=>x.eventId===item.eventId))]);setHeldCursor(page.nextCursor);
  }catch{setHeldError('保留一覧を取得できませんでした。');}
  finally{setHeldLoading(false);}
 }
 async function startHeld(item:PendingReceipt){
  if(pending.current||busy||open||!item.canStart)return;
  if(item.workId){
   // Resume the existing receipt without evaluating again or creating another Work.
   setReceipt({eventId:item.eventId,workId:item.workId});setResumedSymptom(item.symptom);
   onOpenChange(true);return;
  }
  pending.current=true;setBusy(true);setHeldError('');
  onOpenChange(true);
  try{
   const data=await api<Receipt>('/api/scoped/support-intake/events/'+item.eventId+'/evaluate',csrf,
    {serviceId,decision:'REQUIRED',reason:''});
   setReceipt(data);setResumedSymptom(item.symptom);setHeldRevision(n=>n+1);
   onBeneficiaryConfirmed?.();
  }catch{onOpenChange(false);setHeldError('対応を開始できませんでした。現在の権限と受付状況をご確認ください。');}
  finally{pending.current=false;setBusy(false);}
 }
 const retry=useRef<{key:string;requestId:string}|null>(null);
 const pending=useRef(false);
 const changed=(change:()=>void)=>{
  change();setReceipt(null);setBeneficiaryConfirmed(false);setError('');
  // A retry after a network failure reuses the request ID only for an
  // identical payload. Changing any field creates a different request ID.
 };
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(pending.current||busy||!serviceId||!metadataValid)return;
  const payload={
   serviceId,symptom:symptom.trim(),intakeMetadata:metadata,
   ...(initialWebReceipt
    ?{webReceiptId:initialWebReceipt.id}:{ }),
   caller:{kind:'NEW',organizationName:organizationName.trim(),
    displayName:displayName.trim(),...(email.trim()?{email:email.trim()}:{}),
    distinctPersonConfirmed:false},
   decision,reason:decision==='NOT_APPLICABLE'?reason.trim():decision==='REQUIRED'?'標準受付: オペレーターが確認・対応を開始することを選択':'',
  };
  if(!payload.symptom||!payload.caller.organizationName||!payload.caller.displayName||
   (decision==='NOT_APPLICABLE'&&!payload.reason))return;
  const key=JSON.stringify(payload);
  if(retry.current?.key!==key)retry.current={key,requestId:crypto.randomUUID()};
  pending.current=true;setBusy(true);setError('');setReceipt(null);
  try{
   const data=await api<Receipt>('/api/scoped/support-intake/new-caller',csrf,
    {...payload,requestId:retry.current.requestId});
   setReceipt(data);retry.current=null;setHeldRevision(n=>n+1);
   if(initialWebReceipt)onWebReceiptRegistered?.();
  }catch(e){setError(e instanceof ApiError&&e.code==='DUPLICATE_ORGANIZATION'?'登録済み企業の候補があります。「登録済みの所属・企業」に切り替えて確認してください。':'受付できませんでした。権限や内容を確認してください。通信が不安定な場合は同じ内容で再送してください。');}
  finally{pending.current=false;setBusy(false);}
 }
 return <section className="scoped-intake" aria-label="問い合わせ受付">
  <button type="button" className="secondary" disabled={busy||!serviceId} onClick={()=>{if(!open||window.confirm("受付画面を閉じますか？未保存の入力がある場合は失われることがあります。"))onOpenChange(!open);}}>
   {open?'受付画面を閉じる':'問い合わせを受付'}
  </button>
  {!open&&<section aria-label="保留中の受付">
   <h3>保留・支援対象未確認の受付</h3>
   <button type="button" className="secondary" disabled={busy||heldLoading} onClick={()=>setHeldRevision(n=>n+1)}>保留一覧を更新</button>
   {heldError&&<p role="alert">{heldError}</p>}
   {heldLoading&&<p>保留中の受付を確認しています…</p>}
   {!heldLoading&&!heldError&&!held.length&&<p>保留・支援対象未確認の受付はありません。</p>}
   <ul>{held.map(item=><li key={item.eventId}>
    <span>{item.organizationName} / {item.callerName} — {new Date(item.createdAt).toLocaleString('ja-JP')}</span>
    <p>{item.symptom}</p>
    <button type="button" disabled={busy||heldLoading||!item.canStart} onClick={()=>void startHeld(item)}>{item.workId?'支援対象を確認':'対応を開始'}</button>
   </li>)}</ul>
   {heldCursor&&<button type="button" className="secondary" disabled={busy||heldLoading} onClick={()=>void moreHeld()}>さらに表示</button>}
  </section>}
  {open&&<div>
   <h2>問い合わせ受付</h2>
   <p>登録済み・未登録の問い合わせ者を受付します。会員資格や支援対象の確認は別操作です。</p>
   {error&&<p role="alert">{error}</p>}
   <label htmlFor="scoped-intake-mode">問い合わせ者の登録状況</label>
   <select id="scoped-intake-mode" value={mode} disabled={busy||!!receipt}
    onChange={event=>changed(()=>setMode(event.target.value as typeof mode))}>
    <option value="NEW">未登録企業・新規問い合わせ者</option>
    <option value="EXISTING">登録済みの所属・企業</option>
   </select>
   {mode==='NEW'&&!receipt&&<form onSubmit={event=>void submit(event)}>
    <label htmlFor="scoped-intake-org">新しい所属・企業名</label>
    <input id="scoped-intake-org" value={organizationName} disabled={busy} maxLength={200}
     onChange={event=>changed(()=>setOrganizationName(event.target.value))}/>
    <label htmlFor="scoped-intake-person">問い合わせ者名</label>
    <input id="scoped-intake-person" value={displayName} disabled={busy} maxLength={200}
     onChange={event=>changed(()=>setDisplayName(event.target.value))}/>
    <label htmlFor="scoped-intake-email">メールアドレス（任意）</label>
    <input id="scoped-intake-email" inputMode="email" value={email} disabled={busy}
     onChange={event=>changed(()=>setEmail(event.target.value))}/>
    <IntakeMetadataFields value={metadata} onChange={v=>changed(()=>setMetadata(v))} disabled={busy} web={!!initialWebReceipt} {...(initialWebReceipt?{webCategory:initialWebReceipt.category}:{})}/>
    <label htmlFor="scoped-intake-symptom">問い合わせ内容</label>
    <textarea id="scoped-intake-symptom" value={symptom} maxLength={4000} disabled={busy}
     onChange={event=>changed(()=>setSymptom(event.target.value))}/>
    <label htmlFor="scoped-intake-decision">担当者による必要性判断</label>
    <select id="scoped-intake-decision" value={decision} disabled={busy}
     onChange={event=>changed(()=>setDecision(event.target.value as Decision))}>
     <option value="REQUIRED">対応が必要</option>
     <option value="DEFERRED">受付のみ（判断保留）</option>
     <option value="NOT_APPLICABLE">現時点で対応不要</option>
    </select>
    {decision==='NOT_APPLICABLE'&&<>
     <label htmlFor="scoped-intake-reason">判断理由</label>
     <textarea id="scoped-intake-reason" maxLength={4000} value={reason} disabled={busy} required
      onChange={event=>changed(()=>setReason(event.target.value))}/>
    </>}
    <button type="submit" disabled={busy||!serviceId||!organizationName.trim()||
     !displayName.trim()||!symptom.trim()||!metadataValid||(decision==='NOT_APPLICABLE'&&!reason.trim())||!!receipt}>{decision==='REQUIRED'?'受付して対応を開始':decision==='DEFERRED'?'受付のみ':'対応不要として受付'}</button>
   </form>}
   {mode==='EXISTING'&&!receipt&&
    <ScopedExistingCallerForm csrf={csrf} serviceId={serviceId} metadata={metadata} onMetadataChange={setMetadata} {...(initialWebReceipt?{webCategory:initialWebReceipt.category}:{})}
     {...(initialWebReceipt
      ?{webReceiptId:initialWebReceipt.id}:{})} {...(initialWebReceipt?{initialContact:{name:initialWebReceipt.name,email:initialWebReceipt.email,description:initialWebReceipt.description}}:{})} {...(initialOrganization?{initialOrganization}:{})}
     {...(initialPersonHint?{initialPersonHint}:{})}
     onReceived={data=>{
      setReceipt(data);setError('');setHeldRevision(n=>n+1);
      if(initialWebReceipt)onWebReceiptRegistered?.();
     }}/>}
   {receipt&&<>
    <div role="status" className="scoped-write-notice">
     <p>受付記録を作成しました。問い合わせID: {receipt.eventId}</p>
     {receipt.workId&&<p>Workが作成されました。下の支援対象企業を確認すると、閲覧権限のある対応一覧から参照できます。</p>}
     {resumedSymptom&&<p>問い合わせ内容：{resumedSymptom}</p>}
     {!receipt.workId&&<p>判断を保留した受付は、受付画面を閉じると保留一覧から確認できます。</p>}
    </div>
    <ScopedBeneficiaryConfirmation csrf={csrf} serviceId={serviceId}
     eventId={receipt.eventId} onConfirmed={()=>{setBeneficiaryConfirmed(true);onBeneficiaryConfirmed?.();}}/>
    {beneficiaryConfirmed&&receipt.workId&&onSelectWork&&<button type="button" onClick={()=>{if(onSelectWork(receipt.workId!))onOpenChange(false);}}>対応を開く</button>}
    <button type="button" className="secondary" onClick={()=>{
     setReceipt(null);setResumedSymptom('');setOrganizationName('');setDisplayName('');
     setEmail('');setSymptom('');setDecision('REQUIRED');setReason('');
     retry.current=null;
     onOpenChange(false);
    }}>次の問い合わせ</button>
   </>}
  </div>}
 </section>;
}

/** Reception context is chosen before opening the form. CREATE candidates
 * are not the Work READ directory; existing authorized Work remains available
 * independently. Server-side command authorization is unchanged. */
export function ScopedReceptionWorkspace({csrf,onBeneficiaryConfirmed,onServiceChange,contextLocked=false,activeWork=null,returnRevision=0,onSelectWork,initialCti=null,receptionVisible=true}:{csrf:string;receptionVisible?:boolean;onBeneficiaryConfirmed?:()=>void;onServiceChange:(serviceId:string)=>void;contextLocked?:boolean;activeWork?:string|null;returnRevision?:number;onSelectWork?:(id:string)=>boolean;initialCti?:CtiReceptionHint|null}){
 const [services,setServices]=useState<Service[]>([]);
 const [cursor,setCursor]=useState<string|null>(null);
 const [chosen,setChosen]=useState('');
 const [open,setOpen]=useState(false);
 const [initial,setInitial]=useState<{organization?:{id:string;name:string};company?:string;personHint?:ReceptionPersonHint}|null>(null);
 const [formVersion,setFormVersion]=useState(0);
 const [webReceipt,setWebReceipt]=useState<PublicReceiptView|null>(null);
 const [cti,setCti]=useState(initialCti);
 const [ctiVersion,setCtiVersion]=useState(0);
 const [linkBusy,setLinkBusy]=useState(false),[linkError,setLinkError]=useState(''),[linkNotice,setLinkNotice]=useState('');
 const linkPending=useRef(false);
 const [queueVersion,setQueueVersion]=useState(0);
 const [loading,setLoading]=useState(true),[error,setError]=useState('');
 const [moreBusy,setMoreBusy]=useState(false);
 const [refresh,setRefresh]=useState(0);
 useEffect(()=>{
  let live=true;
  setLoading(true);setError('');setServices([]);setCursor(null);setChosen('');
  api<ServicePage>('/api/scoped/support-service-contexts?limit=20')
   .then(page=>{if(live){setServices(page.items);setCursor(page.nextCursor);}})
   .catch(()=>{if(live)setError('受付可能なサービスを確認できませんでした。');})
   .finally(()=>{if(live)setLoading(false);});
  return ()=>{live=false;};
 },[refresh]);
 const single=!cursor&&services.length===1;
 const serviceId=single?services[0]!.id:chosen;
 const service=services.find(item=>item.id===serviceId);
 useEffect(()=>{onServiceChange(serviceId);setWebReceipt(null);},[serviceId,onServiceChange]);
 async function linkSelected(){
  if(!webReceipt||!activeWork||!serviceId||linkPending.current)return;
  if(!window.confirm('選択中の対応にこのWeb受付を関連登録しますか？'))return;
  linkPending.current=true;setLinkBusy(true);setLinkError('');setLinkNotice('');
  try{await api('/api/scoped/support-intake/services/'+serviceId+'/web-receipts/'+webReceipt.id+'/link',csrf,{workId:activeWork});setWebReceipt(null);setQueueVersion(n=>n+1);setLinkNotice('Web受付を関連登録しました。');}
  catch{setLinkError('関連登録できませんでした。対応先と権限、他担当者による登録状況を確認してください。');}
  finally{linkPending.current=false;setLinkBusy(false);}
 }
 async function more(){
  if(!cursor||moreBusy||open)return;
  setMoreBusy(true);setError('');
  try{
   const page=await api<ServicePage>('/api/scoped/support-service-contexts?limit=20&cursor='+encodeURIComponent(cursor));
   setServices(prev=>{const seen=new Set(prev.map(item=>item.id));return [...prev,...page.items.filter(item=>!seen.has(item.id))];});
   setCursor(page.nextCursor);
  }catch{setError('サービスの続きを取得できませんでした。');}
  finally{setMoreBusy(false);}
 }
 return <>
  <section aria-label="受付サービスコンテキスト" className="card scoped-service-context">
   <h2>対応サービス</h2>
   {loading&&<p role="status">受付可能なサービスを確認しています…</p>}
   {error&&<><p role="alert">{error}</p><button type="button" className="secondary" disabled={open||moreBusy||contextLocked} onClick={()=>setRefresh(n=>n+1)}>受付サービスを再確認</button></>}
   {!loading&&!error&&!services.length&&<p>利用可能なサービスはありません。</p>}
   {single&&service&&<p><strong>{service.name}</strong></p>}
   {!single&&services.length>0&&<>
    <label htmlFor="scoped-reception-service">受付サービスを切り替える</label>
    <select id="scoped-reception-service" value={chosen} disabled={open||moreBusy||contextLocked}
     onChange={event=>setChosen(event.target.value)}>
     <option value="">サービスを選択してください</option>
     {services.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    {cursor&&<button type="button" className="secondary" disabled={open||moreBusy||contextLocked} onClick={()=>void more()}>さらにサービスを表示</button>}
   </>}
   {open&&!single&&<p>サービスを切り替えるには受付画面を閉じてください。</p>}
   {contextLocked&&!single&&<p>サービスを切り替えるには現在の対応を保存して閉じてください。</p>}
  </section>
  <div className="scoped-reception-body" hidden={!receptionVisible}>
  {service&&!service.canReceive&&<p>このサービスでは対応の閲覧が可能ですが、新規受付権限はありません。</p>}
  {service?.canReceive&&!open&&!activeWork&&<WebReceiptList key={'web-receipts:'+service.id+':'+queueVersion} serviceId={service.id} disabled={contextLocked} onSelect={item=>{
   setCti(null);
   setWebReceipt(item);
  }}/>}
  {cti&&service?.canReceive&&!open&&!activeWork&&
   <section className="card" aria-label="電話着信">
    <h3>電話着信</h3>
    <p>{cti.kind==='NUMBER'
      ?'着信番号：'+cti.phone
      :'番号不明・非通知の受付'}</p>
    <p>電話番号は顧客検索の手掛かりです。所属先と問い合わせ者を確認してください。</p>
    <button type="button" className="secondary"
     disabled={contextLocked}
     onClick={()=>{
      setCti(null);
      setCtiVersion(n=>n+1);
     }}>着信情報を解除</button>
   </section>}
  {linkNotice&&<p role="status">{linkNotice}</p>}
  {linkError&&<p role="alert">{linkError}</p>}
  {webReceipt&&!open&&<section className="card" aria-label="選択したWeb受付"><h3>選択したWeb受付</h3><p>{webReceipt.company} / {webReceipt.department} / {webReceipt.name}</p><p>{webReceipt.email} / {webReceipt.phone}</p><p>{webReceipt.description}</p><p>受付ID：{webReceipt.id}</p>{activeWork?<button type="button" disabled={linkBusy} onClick={()=>void linkSelected()}>選択中の対応へ関連登録</button>:<button type="button" className="secondary" disabled={linkBusy} onClick={()=>setWebReceipt(null)}>Web受付の選択を解除</button>}</section>}
  {service?.canReceive&&onSelectWork&&<MemberReceptionLookup key={'member-lookup:'+service.id+':'+(webReceipt?.id??'manual')+':'+ctiVersion}
   {...(webReceipt
    ?{initialQuery:{company:webReceipt.company,phone:webReceipt.phone}}
    :cti?.kind==='NUMBER'
     ?{initialQuery:{company:'',phone:cti.phone}}
     :{})} csrf={csrf} serviceId={service.id} hidden={open||!!activeWork} returnRevision={returnRevision} disabled={contextLocked} onSelectWork={onSelectWork} onNew={(organization,company,personHint)=>{setInitial(organization?{organization,...(personHint?{personHint}:{})}:{company});setFormVersion(n=>n+1);setOpen(true);}}/>}
  {service?.canReceive&&<ScopedSupportIntake key={'support-intake:'+service.id+':'+formVersion} csrf={csrf} serviceId={service.id} initialCti={cti}
   {...(webReceipt?{initialWebReceipt:webReceipt}:{})}
   onWebReceiptRegistered={()=>{
    setWebReceipt(null);setQueueVersion(n=>n+1);
    setLinkNotice('Web受付を登録しました。');
   }}
   open={open} onOpenChange={value=>{setOpen(value);if(!value){
    setInitial(null);
    setCti(null);
    setCtiVersion(n=>n+1);
    setFormVersion(n=>n+1);
   }}}
   {...(initial?.organization?{initialOrganization:initial.organization}:{})} {...(initial?.company!==undefined?{initialCompany:initial.company}:{})}
   {...(initial?.personHint?{initialPersonHint:initial.personHint}:{})}
   {...(onBeneficiaryConfirmed?{onBeneficiaryConfirmed}:{})} {...(onSelectWork?{onSelectWork}:{})}/>}
  </div>
 </>;
}
