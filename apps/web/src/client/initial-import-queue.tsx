import {useEffect,useRef,useState} from 'react';
import {api} from './api.js';
import type {InitialImportQueuePage,InitialImportQueueItem} from '../../../../packages/application/src/initial-import-contract.js';
const statuses={PROPOSED:'確認待ち',VERIFIED:'確認済み',COMMITTED:'登録確定',REJECTED:'差し戻し'};
export function InitialImportQueue({csrf,base,mode,revision}:{csrf:string;base:string;mode:'OWN'|'REVIEW';revision:number}){
 const [open,setOpen]=useState(false),[page,setPage]=useState<InitialImportQueuePage|null>(null),[cursor,setCursor]=useState<string|null>(null);
 const [refresh,setRefresh]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [reviewId,setReviewId]=useState<string|null>(null),[summary,setSummary]=useState('');
 const live=useRef(true),inFlight=useRef(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 useEffect(()=>{
  if(!open){setPage(null);return;}
  let active=true;setBusy(true);setPage(null);setError('');setReviewId(null);setSummary('');
  api<InitialImportQueuePage>(base+'/queue?mode='+mode+(cursor?'&cursor='+encodeURIComponent(cursor):''))
   .then(r=>{if(active)setPage(r);}).catch(()=>{if(active)setError('一覧を取得できませんでした。権限を確認してください。');})
   .finally(()=>{if(active)setBusy(false);});
  return()=>{active=false;};
 },[base,mode,open,cursor,refresh,revision]);
 async function confirm(item:InitialImportQueueItem){
  if(inFlight.current||busy||!summary.trim()||reviewId!==item.changeId||!page?.canReview)return;
  if(!window.confirm('資料と登録内容を確認し、初期情報として登録を確定しますか？'))return;
  inFlight.current=true;setBusy(true);setNotice('');setError('');
  try{
   const result=await api<{changeId:string;status:string}>('/api/scoped/initial-import/changes/'+item.changeId+'/confirm',csrf,
    {attestation:'REVIEWED_INITIAL_ORGANIZATION_SOURCE_V1',summary:summary.trim()});
   if(result.changeId!==item.changeId||result.status!=='COMMITTED')throw Error('unexpected result');
   if(live.current){setNotice('登録を確定しました。');setCursor(null);setRefresh(v=>v+1);}
  }catch{if(live.current)setError('確定できなかったか、結果を確認できません。同じ確認内容で再送するか一覧を更新してください。');}
  finally{inFlight.current=false;if(live.current)setBusy(false);}
 }
 const title=mode==='OWN'?'初期情報の申請履歴':'初期情報の確認待ち';
 return <section aria-label={title} className="registry-review">
  <h3>{title}</h3><button type="button" className="secondary" disabled={busy} onClick={()=>{setOpen(!open);setCursor(null);setNotice('');setError('');}}>{open?'閉じる':'確認する'}</button>
  {open&&<>
   <button type="button" className="secondary" disabled={busy} onClick={()=>{setCursor(null);setRefresh(v=>v+1);}}>最新情報を確認</button>
   {busy&&<p role="status">確認しています…</p>}{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   {page&&!page.items.length&&<p>該当する記録はありません。</p>}
   {page?.items.map(item=><article key={item.changeId} className="card">
    <h4>{item.name} — {statuses[item.status]}</h4>
    <p>資料：{item.sourceLabel} / {item.row} 行</p><p>電話番号：{item.phone??'未入力'}（{item.addPhone?'未確認情報として追加':'追加しない'}）</p>
    <p>{item.decision==='NEW'?'新規企業・サービス提供先登録':'既存企業を再利用：'+(item.existingName??'未確認')}</p><p>申請理由：{item.reason}</p>
    {mode==='REVIEW'&&page.canReview&&<><button type="button" className="secondary" disabled={busy} onClick={()=>{setReviewId(item.changeId);setSummary('');}}>登録内容を確認</button>
     {reviewId===item.changeId&&<form onSubmit={e=>{e.preventDefault();void confirm(item);}}>
      <label>資料の採用・提供先確認の根拠<textarea maxLength={1000} value={summary} disabled={busy} onChange={e=>setSummary(e.target.value)} required/></label>
      <p>この確認は資料の採用判断です。電話番号・本人情報を実態確認済みにするものではありません。</p>
      <button disabled={busy||!summary.trim()}>確認して確定</button>
     </form>}
    </>}
   </article>)}
   {page?.nextCursor&&<button type="button" disabled={busy} onClick={()=>setCursor(page.nextCursor)}>次へ</button>}
   {cursor&&<button type="button" className="secondary" disabled={busy} onClick={()=>setCursor(null)}>先頭へ</button>}
  </>}
 </section>;
}
