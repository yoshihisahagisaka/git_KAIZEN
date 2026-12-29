import {useEffect,useRef,useState} from 'react';
import {api} from './api.js';

const base='/api/scoped/registry/contact-management';
type Page={contacts:{id:string;phone:string;verification:string;usage:string;revision:number}[];
 requests:{id:string;status:string;operation:string;numbers:{displayPhone:string}[];sourceLabel:string;reason:string}[];nextCursor:string|null};
export function DirectPersonContactUI({csrf,disabled,serviceId,contractProfileId,serviceRecipientId,personId,canAdd,canReview,canUpdate}:{
 csrf:string;disabled:boolean;serviceId:string;contractProfileId:string;serviceRecipientId:string;personId:string;canAdd:boolean;canReview:boolean;canUpdate:boolean;
}){
 const [review,setReview]=useState(false),[cursor,setCursor]=useState<string|null>(null);
 const [page,setPage]=useState<Page|null>(null),[revision,setRevision]=useState(0);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [editing,setEditing]=useState<string|null>(null);
 const pending=useRef<{id:string;payload:string}|null>(null);
 useEffect(()=>{
  let live=true;setPage(null);
  void api<Page>(base+'/direct-person/list',csrf,{serviceId,contractProfileId,serviceRecipientId,personId,review,cursor,limit:20})
   .then(result=>{if(live)setPage(result);})
   .catch(()=>{if(live)setError('個人連絡先を取得できませんでした。');});
  return ()=>{live=false;};
 },[csrf,serviceId,contractProfileId,serviceRecipientId,personId,review,cursor,revision]);
 const update=async(path:string,body:Record<string,unknown>)=>{
  setBusy(true);setError('');
  try{await api(path,csrf,body);setCursor(null);setRevision(n=>n+1);return true;}
  catch{setError('連絡先の変更を確認できませんでした。権限と現在の状態を確認してください。');return false;}
  finally{setBusy(false);}
 };
 return <section aria-label="個人の連絡先">
  <h3>個人の連絡先</h3>
  {error&&<p role="alert">{error}</p>}
  <ul>{page?.contacts.map(row=><li key={row.id}>{row.phone} / {row.usage==='RETIRED'?'失効':row.verification==='VERIFIED'?'確認済み':'未確認'}
   {canUpdate&&row.usage==='ACTIVE'&&<button type="button" disabled={busy||disabled} onClick={()=>setEditing(row.id)}>訂正・失効</button>}
   {editing===row.id&&<form onSubmit={async e=>{
    e.preventDefault();if(busy||disabled)return;
    const data=new FormData(e.currentTarget),operation=String(data.get('operation')??'');
    const replacement=String(data.get('replacement')??'').trim();
    if(operation==='REPLACE'&&!replacement){setError('訂正後の番号を入力してください。');return;}
    const body={serviceId,contractProfileId,serviceRecipientId,personId,contactId:row.id,revision:row.revision,operation,
     ...(operation==='REPLACE'?{replacement}:{}),sourceLabel:String(data.get('source')??''),reason:String(data.get('reason')??'')};
    const payload=JSON.stringify(body);
    if(pending.current?.payload!==payload)pending.current={id:crypto.randomUUID(),payload};
    if(await update(base+'/direct-person/lifecycle',{...body,requestId:pending.current.id})){pending.current=null;setEditing(null);}
   }}>
    <fieldset disabled={busy||disabled}>
     <label>変更<select name="operation"><option value="REPLACE">訂正</option><option value="RETIRE">失効</option></select></label>
     <label>訂正後の電話番号<input name="replacement" maxLength={80}/></label>
     <label>変更根拠<input required name="source" maxLength={200}/></label>
     <label>申請理由<textarea required name="reason" maxLength={1000}/></label>
     <button type="submit">変更を申請</button><button type="button" onClick={()=>setEditing(null)}>キャンセル</button>
    </fieldset>
   </form>}
  </li>)}</ul>
  {canAdd&&<form onSubmit={async e=>{
   e.preventDefault();
   if(disabled||busy)return;
   const form=e.currentTarget,data=new FormData(form);
   const phones=String(data.get('phones')??'').split(/\r?\n/u).map(v=>v.trim()).filter(Boolean);
   const sourceLabel=String(data.get('source')??''),reason=String(data.get('reason')??'');
   const payload=JSON.stringify({phones,sourceLabel,reason});
   if(pending.current?.payload!==payload)pending.current={id:crypto.randomUUID(),payload};
   if(await update(base+'/direct-person/propose',{serviceId,contractProfileId,serviceRecipientId,personId,
     requestId:pending.current.id,phones,sourceLabel,reason})){pending.current=null;form.reset();}
  }}>
   <fieldset disabled={busy||disabled}>
    <label>追加する電話番号（1行に1件）<textarea required name="phones" maxLength={810}/></label>
    <label>登録根拠<input required name="source" maxLength={200}/></label>
    <label>申請理由<textarea required name="reason" maxLength={1000}/></label>
    <button type="submit">連絡先追加を申請</button>
   </fieldset>
  </form>}
  {canReview&&<label><input type="checkbox" checked={review} disabled={busy||disabled}
   onChange={e=>{setReview(e.target.checked);setCursor(null);setError('');}}/>独立確認の待ち一覧</label>}
  <ul>{page?.requests.map(row=><li key={row.id}>
   {row.operation==='ADD'?'追加':row.operation==='REPLACE'?'訂正':'失効'} / {row.numbers.map(n=>n.displayPhone).join('、')} / {row.status} / {row.sourceLabel} / {row.reason}
   {review&&<form onSubmit={e=>{
    e.preventDefault();if(disabled||busy)return;
    const summary=String(new FormData(e.currentTarget).get('summary')??'');
    void update(base+(row.operation==='ADD'?'':'/lifecycle')+'/changes/'+row.id+'/confirm',{summary});
   }}>
    <label>独立確認の記録<input name="summary" required maxLength={1000} disabled={busy||disabled}/></label>
    <button type="submit" disabled={busy||disabled}>確認して確定</button>
   </form>}
  </li>)}</ul>
  {cursor&&<button type="button" onClick={()=>setCursor(null)}>最初のページ</button>}
  {page?.nextCursor&&<button type="button" onClick={()=>setCursor(page.nextCursor)}>次のページ</button>}
 </section>;
}
