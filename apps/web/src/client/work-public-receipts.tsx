import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api,ApiError} from './api.js';
import type {PublicReceiptView} from '../server/persistence/scoped-access-reader.js';
type Item=PublicReceiptView&{revision:number};
type Page={items:Item[];nextCursor:string|null;canCorrect:boolean};
export function WorkPublicReceipts({csrf,workId,disabled,refresh}:{csrf:string;workId:string;disabled:boolean;refresh:number}){
 const url='/api/scoped/support-work/'+workId+'/web-receipts';
 const [page,setPage]=useState<Page|null>(null);
 const [version,setVersion]=useState(0);
 const [selected,setSelected]=useState<Item|null>(null);
 const [target,setTarget]=useState(''),[reason,setReason]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const retry=useRef<{key:string;id:string}|null>(null);
 const pending=useRef(false);
 useEffect(()=>{
  let live=true;setPage(null);setSelected(null);setError('');
  api<Page>(url).then(x=>{if(live)setPage(x);}).catch(e=>{if(live&&(!(e instanceof ApiError)||e.status!==404))setError('Web受付の原文を取得できませんでした。');});
  return()=>{live=false;};
 },[url,version,refresh]);
 async function more(){
  if(!page?.nextCursor||pending.current)return;
  pending.current=true;setBusy(true);
  try{
   const next=await api<Page>(url+'?cursor='+encodeURIComponent(page.nextCursor));
   setPage(old=>old?{...next,items:[...old.items,...next.items.filter(x=>!old.items.some(i=>i.id===x.id))]}:null);
  }catch{setPage(null);setSelected(null);setError('Web受付を再取得してください。');}
  finally{pending.current=false;setBusy(false);}
 }
 async function correct(e:FormEvent){
  e.preventDefault();
  if(disabled||pending.current||!page?.canCorrect||!selected||!target.trim()||!reason.trim())return;
  if(!window.confirm('Web受付の関連先を変更しますか？元の受付・対応履歴は削除されません。'))return;
  const payload={receiptId:selected.id,targetEventId:target.trim(),expectedRevision:selected.revision,reason:reason.trim()};
  const key=JSON.stringify(payload);
  if(retry.current?.key!==key)retry.current={key,id:crypto.randomUUID()};
  pending.current=true;setBusy(true);setError('');
  try{
   await api(url+'/correct',csrf,{...payload,commandId:retry.current.id});
   retry.current=null;setTarget('');setReason('');setSelected(null);setNotice('関連先を訂正しました。');setVersion(n=>n+1);
  }catch(e){
   if(e instanceof ApiError&&(e.status===404||e.status===409)){setPage(null);setSelected(null);setVersion(n=>n+1);}
   setError('関連先を訂正できませんでした。権限・問い合わせID・最新の関連状況を確認してください。');
  }finally{pending.current=false;setBusy(false);}
 }
 if(!page&&!error&&!notice)return null;
 return <section className="card" aria-label="Web受付原文">
  <h3>Web受付原文</h3>
  {notice&&<p role="status">{notice}</p>}
  {error&&<p role="alert">{error}</p>}
  {page&&<>
   {!page.items.length&&<p>関連するWeb受付はありません。</p>}
   {page.items.map(x=><article key={x.id}>
    <p><strong>{x.company}</strong> {x.department} {x.name}</p>
    <p>{x.email} / {x.phone}</p>
    <p>受付日時：{new Date(x.receivedAt).toLocaleString('ja-JP')} / 分類：{x.category}</p>
    <p style={{whiteSpace:'pre-wrap'}}>{x.description}</p>
    <small>受付ID：{x.id} / 関連改訂：{x.revision}</small>
    {page.canCorrect&&<button type="button" className="secondary" disabled={busy||disabled} onClick={()=>{setSelected(x);setTarget('');setReason('');}}>関連先を訂正</button>}
   </article>)}
   {page.nextCursor&&<button type="button" className="secondary" disabled={busy||disabled} onClick={()=>void more()}>さらに表示</button>}
  </>}
  {selected&&page?.canCorrect&&<form onSubmit={e=>void correct(e)}>
   <p>訂正対象：{selected.id}</p>
   <label>正しい問い合わせID<input value={target} maxLength={36} required disabled={busy||disabled} onChange={e=>setTarget(e.target.value)}/></label>
   <label>訂正理由<textarea value={reason} required maxLength={1000} disabled={busy||disabled} onChange={e=>setReason(e.target.value)}/></label>
   <button disabled={busy||disabled||!target.trim()||!reason.trim()}>関連先を変更する</button>
   <button type="button" className="secondary" disabled={busy} onClick={()=>setSelected(null)}>キャンセル</button>
  </form>}
  <button type="button" className="secondary" disabled={busy||disabled} onClick={()=>setVersion(n=>n+1)}>Web受付を再取得</button>
 </section>;
}
