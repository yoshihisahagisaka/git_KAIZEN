import {useEffect,useState} from 'react';
import {api} from './api.js';

type Target={bindingId:string|null;recipientId:string;name:string;status:string};
type Qualification={id:string;binding_id:string;recipient_id:string;status:string;can_create:boolean;can_read:boolean;can_respond:boolean;effective_until:string|null};
type Page={items:Qualification[];nextCursor:string|null};
const endpoint='/api/admin/portal-recipient-qualifications';

export function PortalQualificationUI({csrf,identityId,serviceId,contractProfileId}:{
 csrf:string;identityId:string;serviceId:string;contractProfileId:string;
}){
 const [targets,setTargets]=useState<Target[]>([]);
 const [page,setPage]=useState<Page|null>(null),[cursor,setCursor]=useState('');
 const [revision,setRevision]=useState(0),[target,setTarget]=useState('');
 const [canRead,setRead]=useState(true),[canCreate,setCreate]=useState(false),[canRespond,setRespond]=useState(false);
 const [expiry,setExpiry]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  let live=true;
  const scope={serviceId,contractProfileId,identityId};
  const setup=new URLSearchParams({serviceId,contractId:contractProfileId});
  const query=new URLSearchParams(cursor?{...scope,cursor}:scope);
  void Promise.all([
   api<Target[]>('/api/admin/operational-setup/contract-recipients?'+setup),
   api<Page>(endpoint+'?'+query),
  ]).then(([nextTargets,nextPage])=>{if(live){setTargets(nextTargets);setPage(nextPage);}})
   .catch(()=>{if(live){setPage(null);setTargets([]);setError('利用資格を取得できませんでした。');}});
  return ()=>{live=false;};
 },[csrf,identityId,serviceId,contractProfileId,cursor,revision]);
 const send=async(path:string,input:Record<string,unknown>)=>{
  setBusy(true);setError('');
  try{await api(endpoint+path,csrf,{serviceId,contractProfileId,...input});setCursor('');setRevision(n=>n+1);}
  catch{setError('利用資格を更新できませんでした。');}
  finally{setBusy(false);}
 };
 return <section aria-label="サービス利用対象側の資格">
  <h3>サービス利用対象側の資格</h3>
  <form onSubmit={e=>{
   e.preventDefault();
   const row=targets.find(t=>t.bindingId===target&&t.status==='EFFECTIVE');
   if(!row||!(canRead||canCreate))return;
   const effectiveUntil=expiry?new Date(expiry).toISOString():null;
   if(!window.confirm('選択した利用対象と操作に限定して利用資格を付与しますか？'))return;
   void send('/issue',{id:crypto.randomUUID(),identityId,recipientId:row.recipientId,bindingId:row.bindingId,
    canRead,canCreate,canRespond,effectiveUntil});
  }}>
   <label>サービス利用対象<select required value={target} onChange={e=>setTarget(e.target.value)} disabled={busy}>
    <option value="">選択してください</option>
    {targets.filter(t=>t.bindingId&&t.status==='EFFECTIVE').map(t=><option key={t.bindingId!} value={t.bindingId!}>{t.name}</option>)}
   </select></label>
   <label><input type="checkbox" checked={canRead} onChange={e=>{setRead(e.target.checked);if(!e.target.checked)setRespond(false);}}/>閲覧</label>
   <label><input type="checkbox" checked={canCreate} onChange={e=>setCreate(e.target.checked)}/>作成</label>
   <label><input type="checkbox" checked={canRespond} disabled={!canRead} onChange={e=>setRespond(e.target.checked)}/>返信</label>
   <label>有効期限<input type="datetime-local" value={expiry} onChange={e=>setExpiry(e.target.value)}/></label>
   <button type="submit" disabled={busy||!page||!target||!(canRead||canCreate)}>利用資格を付与</button>
  </form>
  {error&&<p role="alert">{error}</p>}
  <ul>{page?.items.map(q=><li key={q.id}>
   {targets.find(t=>t.recipientId===q.recipient_id)?.name??'終了済みの利用対象'} / {q.status} /
   {[q.can_read?'閲覧':null,q.can_create?'作成':null,q.can_respond?'返信':null].filter(Boolean).join('・')}
   {q.effective_until&&<span> / {new Date(q.effective_until).toLocaleString('ja-JP')}</span>}
   {q.status!=='REVOKED'&&<button type="button" disabled={busy} onClick={()=>{
    if(window.confirm('選択した利用資格を停止しますか？'))void send('/revoke',{id:q.id});
   }}>この資格を停止</button>}
  </li>)}</ul>
  {cursor&&<button type="button" disabled={busy} onClick={()=>setCursor('')}>最初のページ</button>}
  {page?.nextCursor&&<button type="button" disabled={busy} onClick={()=>setCursor(page.nextCursor!)}>次のページ</button>}
 </section>;
}
