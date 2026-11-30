import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api} from './api.js';
import type {KnowledgeItem,KnowledgeMode,KnowledgePage,KnowledgeReviewInput} from '../../../../packages/application/src/knowledge-workspace-contract.js';
const status={CANDIDATE:'確認待ち',APPROVED:'承認済み',REJECTED:'差し戻し',RETIRED:'公開停止'};
const decisions={APPROVED:'承認',REJECTED:'差し戻し',RETIRED:'公開停止'};
export function KnowledgeLibrary({csrf,serviceId,revision,disabled,readOnly=false,embedded=false}:{csrf:string;serviceId:string;revision:number;disabled:boolean;readOnly?:boolean;embedded?:boolean}){
 const [open,setOpen]=useState(embedded),[available,setAvailable]=useState(false),[capReview,setCapReview]=useState(false),[capOwn,setCapOwn]=useState(false);
 const [mode,setMode]=useState<KnowledgeMode>('APPROVED'),[input,setInput]=useState(''),[q,setQ]=useState('');
 const [cursor,setCursor]=useState<string|null>(null),[page,setPage]=useState<KnowledgePage|null>(null);
 const [loading,setLoading]=useState(false),[refresh,setRefresh]=useState(0),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [selected,setSelected]=useState<{id:string;decision:KnowledgeReviewInput['decision']}|null>(null);
 const [reason,setReason]=useState(''),[safe,setSafe]=useState(false),[busy,setBusy]=useState(false);
 const retry=useRef<{key:string;id:string}|null>(null),inFlight=useRef(false);
 useEffect(()=>{
  let alive=true;setAvailable(false);setCapReview(false);setCapOwn(false);
  api<KnowledgePage>('/api/scoped/knowledge/search',csrf,{serviceId,mode:'APPROVED',q:'',cursor:null}).then(r=>{if(alive){setAvailable(true);setCapReview(r.canReview);setCapOwn(r.canOwn);}}).catch(()=>{if(alive)setAvailable(false);});
  return()=>{alive=false;};
 },[serviceId,csrf,revision]);
 useEffect(()=>{
  if(!open||!available)return;
  let alive=true;setPage(null);setLoading(true);setError('');setSelected(null);setReason('');setSafe(false);
  api<KnowledgePage>('/api/scoped/knowledge/search',csrf,{serviceId,mode,q,cursor}).then(r=>{if(alive){setPage(r);setCapReview(r.canReview);setCapOwn(r.canOwn);}}).catch(()=>{if(alive)setError('ナレッジを取得できませんでした。閲覧権限を確認してください。');}).finally(()=>{if(alive)setLoading(false);});
  return()=>{alive=false;};
 },[serviceId,csrf,open,available,mode,q,cursor,revision,refresh]);
 async function review(e:FormEvent,item:KnowledgeItem){
  e.preventDefault();if(disabled||busy||inFlight.current||!selected||selected.id!==item.id||!reason.trim()||selected.decision==='APPROVED'&&!safe)return;
  if(!window.confirm('ナレッジを'+decisions[selected.decision]+'しますか？'))return;
  const body={decision:selected.decision,reason:reason.trim(),safeForService:safe};
  const key=JSON.stringify([item.id,body]);
  if(retry.current?.key!==key)retry.current={key,id:crypto.randomUUID()};
  inFlight.current=true;setBusy(true);setError('');setNotice('');
  try{
   await api('/api/scoped/knowledge/'+item.id+'/review',csrf,{...body,requestId:retry.current.id});
   retry.current=null;setSelected(null);setNotice('ナレッジの確認記録を保存しました。');setCursor(null);setRefresh(r=>r+1);
  }catch{setError('確認結果を保存できなかったか不明です。同じ内容で再送するか一覧を更新してください。');}
  finally{inFlight.current=false;setBusy(false);}
 }
 if(!available)return embedded?<p role="status">閲覧権限を確認できないか、確認中です。</p>:null;
 return <section className="card" aria-label="Knowledge ナレッジ">
  <h2>Knowledge — ナレッジ</h2>
  <p>日々の対応から得た知識を蓄積し、次の対応で検索・再利用します。手順書とは別に管理します。</p>
  {!embedded&&<button type="button" className="secondary" disabled={disabled||busy} onClick={()=>setOpen(!open)}>{open?'閉じる':'ナレッジを開く'}</button>}
  {open&&<>
   {!readOnly&&<div>
    <button type="button" className="secondary" disabled={disabled||busy||mode==='APPROVED'} onClick={()=>{setMode('APPROVED');setCursor(null);}}>承認済みナレッジ</button>
    {capOwn&&<button type="button" className="secondary" disabled={disabled||busy||mode==='OWN'} onClick={()=>{setMode('OWN');setCursor(null);}}>自分の候補・履歴</button>}
    {capReview&&<button type="button" className="secondary" disabled={disabled||busy||mode==='REVIEW'} onClick={()=>{setMode('REVIEW');setCursor(null);}}>確認待ち候補</button>}
   </div>}
   <form onSubmit={e=>{e.preventDefault();setCursor(null);setQ(input.trim());setRefresh(r=>r+1);}}>
    <label>キーワード<input value={input} maxLength={100} disabled={disabled||busy} onChange={e=>setInput(e.target.value)}/></label>
    <button disabled={disabled||busy||loading}>検索・更新</button>
   </form>
   {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{loading&&<p role="status">確認中…</p>}
   {page&&!page.items.length&&<p>該当するナレッジはありません。</p>}
   {page?.items.map(item=><article className="card" key={item.id}>
    <h3>{item.title}</h3><p>{status[item.status]}</p><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontFamily:'inherit'}}>{item.content}</pre>
    <p>蓄積日：{new Date(item.createdAt).toLocaleString('ja-JP')}{item.reviewedAt?' ／ 確認日：'+new Date(item.reviewedAt).toLocaleString('ja-JP'):''}</p>
    {item.sourceWorkId&&<p>出典Work：{item.sourceWorkId} ／ 対応記録：{item.sourceRecordId}</p>}
    {item.reviewReason&&<p>確認理由：{item.reviewReason}</p>}
    {!readOnly&&item.canReview&&<><button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{setSelected({id:item.id,decision:'APPROVED'});setReason('');setSafe(false);}}>承認する</button>
     <button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{setSelected({id:item.id,decision:'REJECTED'});setReason('');setSafe(false);}}>差し戻す</button></>}
    {!readOnly&&item.canRetire&&<button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{setSelected({id:item.id,decision:'RETIRED'});setReason('');setSafe(false);}}>公開停止</button>}
    {selected?.id===item.id&&<form onSubmit={e=>void review(e,item)}>
     <label>確認理由<textarea value={reason} maxLength={1000} disabled={disabled||busy} onChange={e=>setReason(e.target.value)}/></label>
     {selected.decision==='APPROVED'&&<label><input type="checkbox" checked={safe} disabled={disabled||busy} onChange={e=>setSafe(e.target.checked)}/>根拠・適用条件を確認し、顧客情報・機密情報を含まないサービス共通知識として公開できると確認しました</label>}
     <button disabled={disabled||busy||!reason.trim()||(selected.decision==='APPROVED'&&!safe)}>{decisions[selected.decision]}を確定</button>
     <button type="button" className="secondary" disabled={busy} onClick={()=>setSelected(null)}>キャンセル</button>
    </form>}
   </article>)}
   {page?.nextCursor&&<button type="button" disabled={disabled||busy||loading} onClick={()=>setCursor(page.nextCursor)}>次へ</button>}
   {cursor&&<button type="button" className="secondary" disabled={disabled||busy||loading} onClick={()=>setCursor(null)}>先頭へ</button>}
  </>}
 </section>;
}
