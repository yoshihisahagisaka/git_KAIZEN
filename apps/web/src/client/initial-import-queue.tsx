import {useEffect,useRef,useState} from 'react';
import {api} from './api.js';
import type {InitialImportQueuePage,InitialImportQueueItem} from '../../../../packages/application/src/initial-import-contract.js';
const statuses={PROPOSED:'確認待ち',VERIFIED:'確認済み',COMMITTED:'登録確定',REJECTED:'差し戻し'};
export function InitialImportQueue({csrf,base,mode,revision,onConfirmed}:{
 csrf:string;base:string;mode:'OWN'|'REVIEW';revision:number;onConfirmed?:()=>void;
}){
 const [open,setOpen]=useState(false),[page,setPage]=useState<InitialImportQueuePage|null>(null),[cursor,setCursor]=useState<string|null>(null);
 const [refresh,setRefresh]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [reviewId,setReviewId]=useState<string|null>(null),[summary,setSummary]=useState('');
 const [selected,setSelected]=useState<string[]>([]),[batchSummary,setBatchSummary]=useState('');
 const [returnId,setReturnId]=useState<string|null>(null),[returnReason,setReturnReason]=useState('');
 const live=useRef(true),inFlight=useRef(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 useEffect(()=>{
  if(!open){setPage(null);return;}
  let active=true;setBusy(true);setPage(null);setError('');setReviewId(null);setSummary('');setSelected([]);setBatchSummary('');setReturnId(null);setReturnReason('');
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
   if(live.current){setNotice('登録を確定しました。');setCursor(null);setRefresh(v=>v+1);onConfirmed?.();}
  }catch{if(live.current)setError('確定できなかったか、結果を確認できません。同じ確認内容で再送するか一覧を更新してください。');}
  finally{inFlight.current=false;if(live.current)setBusy(false);}
 }
 async function confirmBatch(){
  if(inFlight.current||busy||!page?.canReview||!selected.length||!batchSummary.trim()||
   selected.some(id=>!page.items.some(item=>item.changeId===id&&item.status==='PROPOSED')))return;
  if(!window.confirm('選択した '+selected.length+' 件の資料と提供先を確認し、一括確定しますか？'))return;
  const ids=[...selected];inFlight.current=true;setBusy(true);setNotice('');setError('');
  try{
   const result=await api<{changeIds:string[];status:string}>(base+'/confirm-batch',csrf,
    {changeIds:ids,attestation:'REVIEWED_INITIAL_ORGANIZATION_SOURCE_V1',summary:batchSummary.trim()});
   if(result.status!=='COMMITTED'||result.changeIds.length!==ids.length||result.changeIds.some((id,i)=>id!==ids[i]))throw Error('unexpected batch');
   if(live.current){setNotice(ids.length+' 件を確定しました。');setCursor(null);setRefresh(v=>v+1);onConfirmed?.();}
  }catch{if(live.current)setError('一括確定結果を確認できません。競合時は全件取り消されます。一覧を更新して個別確認してください。');}
  finally{inFlight.current=false;if(live.current)setBusy(false);}
 }
 async function returnItem(item:InitialImportQueueItem){
  if(inFlight.current||busy||!page?.canReview||returnId!==item.changeId||!returnReason.trim())return;
  if(!window.confirm('この申請を差し戻しますか？元の申請内容と理由は履歴に残ります。'))return;
  inFlight.current=true;setBusy(true);setNotice('');setError('');
  try{
   const result=await api<{changeId:string;status:string}>('/api/scoped/initial-import/changes/'+item.changeId+'/return',csrf,{reason:returnReason.trim()});
   if(result.changeId!==item.changeId||result.status!=='REJECTED')throw Error('unexpected return');
   if(live.current){setNotice('差し戻しました。');setCursor(null);setRefresh(v=>v+1);}
  }catch{if(live.current)setError('差し戻し結果を確認できません。同じ理由で再送するか一覧を更新してください。');}
  finally{inFlight.current=false;if(live.current)setBusy(false);}
 }
 const selectableIds=mode==='REVIEW'&&page?.canReview?page.items.filter(item=>item.status==='PROPOSED').map(item=>item.changeId):[];
 const selectedCount=selectableIds.filter(id=>selected.includes(id)).length;
 const allSelected=selectableIds.length>0&&selectedCount===selectableIds.length;
 const partlySelected=selectedCount>0&&!allSelected;
 const title=mode==='OWN'?'初期情報の申請履歴':'初期情報の確認待ち';
 return <section aria-label={title} className="registry-review">
  <h3>{title}</h3><button type="button" className="secondary" disabled={busy} onClick={()=>{setOpen(!open);setCursor(null);setNotice('');setError('');}}>{open?'閉じる':'確認する'}</button>
  {open&&<>
   <button type="button" className="secondary" disabled={busy} onClick={()=>{setCursor(null);setRefresh(v=>v+1);}}>最新情報を確認</button>
   {busy&&<p role="status">確認しています…</p>}{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   {page&&!page.items.length&&<p>該当する記録はありません。</p>}
   {mode==='REVIEW'&&page?.canReview&&!!page.items.length&&<form onSubmit={e=>{e.preventDefault();void confirmBatch();}}>
    <label><input type="checkbox" checked={allSelected} disabled={busy||!selectableIds.length}
     ref={node=>{if(node)node.indeterminate=partlySelected;}}
     onChange={e=>setSelected(e.target.checked?[...selectableIds]:[])}/>すべて選択（表示中の確認待ち）</label>
    <p>内容を確認した行だけを選択してください。選択中 {selected.length} 件。最大20件、競合時は全件取り消し。</p>
    <label>選択した全件の採用・提供先確認の根拠<textarea maxLength={1000} disabled={busy} value={batchSummary} onChange={e=>setBatchSummary(e.target.value)}/></label>
    <button disabled={busy||!selected.length||!batchSummary.trim()}>選択した {selected.length} 件を一括確定</button>
   </form>}
   {page?.items.map(item=><article key={item.changeId} className="card">
    <h4>{item.name} — {statuses[item.status]}</h4>
    {mode==='REVIEW'&&page.canReview&&item.status==='PROPOSED'&&<label><input type="checkbox" disabled={busy} checked={selected.includes(item.changeId)}
     onChange={e=>setSelected(old=>e.target.checked?[...new Set([...old,item.changeId])]:old.filter(id=>id!==item.changeId))}/>内容を確認して一括確定の対象にする</label>}
    {item.rejectionReason&&<p>差し戻し理由：{item.rejectionReason}</p>}
    <p>資料：{item.sourceLabel} / {item.row} 行</p><p>電話番号：{item.phone??'未入力'}（{item.addPhone?'未確認情報として追加':'追加しない'}）</p>
    <p>{item.decision==='NEW'?'新規企業・サービス提供先登録':(item.enrollNew?'既存企業を提供先に追加：':'既存企業を再利用：')+(item.existingName??'未確認')}</p><p>申請理由：{item.reason}</p>
    {mode==='REVIEW'&&page.canReview&&<><button type="button" className="secondary" disabled={busy} onClick={()=>{setReviewId(item.changeId);setSummary('');setReturnId(null);setReturnReason('');}}>登録内容を確認</button>
     {reviewId===item.changeId&&<form onSubmit={e=>{e.preventDefault();void confirm(item);}}>
      <label>資料の採用・提供先確認の根拠<textarea maxLength={1000} value={summary} disabled={busy} onChange={e=>setSummary(e.target.value)} required/></label>
      <p>この確認は資料の採用判断です。電話番号・本人情報を実態確認済みにするものではありません。</p>
      <button disabled={busy||!summary.trim()}>確認して確定</button>
     </form>}
     <button type="button" className="secondary" disabled={busy} onClick={()=>{setReturnId(item.changeId);setReturnReason('');setReviewId(null);setSummary('');}}>差し戻し</button>
     {returnId===item.changeId&&<form onSubmit={e=>{e.preventDefault();void returnItem(item);}}><label>差し戻し理由<textarea maxLength={1000} value={returnReason} disabled={busy} onChange={e=>setReturnReason(e.target.value)} required/></label><button disabled={busy||!returnReason.trim()}>理由を記録して差し戻す</button></form>}
    </>}
   </article>)}
   {page?.nextCursor&&<button type="button" disabled={busy} onClick={()=>setCursor(page.nextCursor)}>次へ</button>}
   {cursor&&<button type="button" className="secondary" disabled={busy} onClick={()=>setCursor(null)}>先頭へ</button>}
  </>}
 </section>;
}
