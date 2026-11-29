import {useEffect,useState} from 'react';
import {api} from './api.js';
import type {ScopedContactPointPage} from '../server/persistence/scoped-access-reader.js';
const time=(value:string|null)=>value?new Date(value).toLocaleString('ja-JP'):'未確認';
export type ContactPointItem=ScopedContactPointPage['items'][number];
export function ScopedContactPoints({serviceId,organizationId,onSelect,disabled=false}:{serviceId:string;organizationId:string;onSelect?:(item:ContactPointItem)=>void;disabled?:boolean}){
 const [open,setOpen]=useState(false),[page,setPage]=useState<ScopedContactPointPage|null>(null);
 const [cursor,setCursor]=useState<string|null>(null),[revision,setRevision]=useState(0);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  if(!open){setPage(null);return;}
  let active=true;setPage(null);setError('');setBusy(true);
  const query=new URLSearchParams({serviceId,limit:'20',...(cursor?{cursor}:{})});
  api<ScopedContactPointPage>('/api/scoped/registry/organizations/'+organizationId+'/contact-points?'+query)
   .then(result=>{if(result.organizationId!==organizationId)throw Error('Unexpected scope');if(active)setPage(result);})
   .catch(()=>{if(active){setPage(null);setError('連絡先を取得できませんでした。権限を確認してください。');}})
   .finally(()=>{if(active)setBusy(false);});
  return()=>{active=false;};
 },[open,serviceId,organizationId,cursor,revision]);
 return <section aria-label="電話番号・連絡先">
  <h4>電話番号・連絡先</h4>
  <button type="button" className="secondary" disabled={disabled} onClick={()=>{setOpen(!open);setCursor(null);}}>{open?'閉じる':'連絡先を確認'}</button>
  {open&&<>
   <p>電話番号は顧客照合の手掛かりです。本人確認やサービス提供資格の証明ではありません。</p>
   <button type="button" className="secondary" disabled={busy||disabled} onClick={()=>{setCursor(null);setRevision(v=>v+1);}}>最新情報を確認</button>
   {busy&&<p role="status">連絡先を確認しています…</p>}{error&&<p role="alert">{error}</p>}
   {page&&!page.items.length&&<p>表示できる電話番号はありません。</p>}
   {page&&<ul>{page.items.map(item=><li key={item.contactId}>
    <strong>{item.ownerType==='ORGANIZATION'?'企業':item.personName??'担当者'}：{item.phone}</strong>
    <p>利用状態：{item.usageState==='RETIRED'?'利用停止':'有効'}</p>
    <p>{item.verificationState==='VERIFIED'?'確認済み':'未確認'} ／ {item.sourceKind==='INITIAL_IMPORT'?'初期情報取込':item.sourceKind==='CONTACT_ADD'?'連絡先追加申請':item.sourceKind==='CONTACT_LIFECYCLE'?'電話番号訂正':'その他の登録情報'}</p>
    <small>情報取得：{time(item.observedAt)} ／ 実態確認：{time(item.verifiedAt)}</small>
    {onSelect&&<button type="button" className="secondary" disabled={disabled||busy} onClick={()=>onSelect(item)}>この電話番号の変更・確認</button>}
   </li>)}</ul>}
   {page?.nextCursor&&<button type="button" disabled={busy||disabled} onClick={()=>setCursor(page.nextCursor)}>次へ</button>}
   {cursor&&<button type="button" className="secondary" disabled={busy||disabled} onClick={()=>setCursor(null)}>先頭へ</button>}
  </>}
 </section>;
}
