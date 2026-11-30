import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api} from './api.js';
import type {KnowledgeDraft} from '../../../../packages/application/src/knowledge-workspace-contract.js';
import type {ScopedSupportHistoryEntry} from '../server/persistence/scoped-access-reader.js';

const template='【発生状況】\n\n【確認方法】\n\n【有効だった対応】\n\n【結果・適用条件・注意点】\n';
/** Human-authored learning linked to a recorded response, not a second Work record. */
export function KnowledgeCapture({csrf,workId,entries,disabled,onSaved}:{csrf:string;workId:string;entries:ScopedSupportHistoryEntry[];disabled:boolean;onSaved:()=>void}){
 const [allowed,setAllowed]=useState(false),[open,setOpen]=useState(false),[source,setSource]=useState('');
 const [title,setTitle]=useState(''),[content,setContent]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false);
 const retry=useRef<KnowledgeDraft|null>(null),sending=useRef(false);
 const superseded=new Set(entries.filter(e=>e.supersedesRecordId).map(e=>e.supersedesRecordId));
 const sources=entries.filter(e=>['RESPONSE','RESPONSE_CORRECTION'].includes(e.kind)&&e.responseText&&!superseded.has(e.id));
 useEffect(()=>{
  let alive=true;setAllowed(false);
  api<{canCreate:boolean}>('/api/scoped/support-work/'+workId+'/knowledge-capability').then(r=>{if(alive)setAllowed(r.canCreate);}).catch(()=>{if(alive)setAllowed(false);});
  return()=>{alive=false;};
 },[workId]);
 const valid=!!title.trim()&&!!content.trim()&&sources.some(x=>x.id===source);
 async function submit(e:FormEvent){
  e.preventDefault();if(disabled||sending.current||!allowed||(!retry.current&&!valid))return;
  if(!retry.current){
   if(!window.confirm('この対応から得た再利用可能な知識を候補として登録します。顧客情報や機密情報を含めていないことを確認してください。'))return;
   retry.current={requestId:crypto.randomUUID(),sourceRecordId:source,title:title.trim(),content:content.trim()};
  }
  sending.current=true;setBusy(true);setError('');setNotice('');
  try{
   await api<{id:string}>('/api/scoped/support-work/'+workId+'/knowledge-candidates',csrf,retry.current);
   retry.current=null;setUncertain(false);setTitle('');setContent('');setSource('');setNotice('ナレッジ候補として蓄積しました。人による確認後に再利用できます。');onSaved();
  }catch(e){
   if(e&&typeof e==='object'&&'status' in e&&typeof e.status==='number'&&e.status>=400&&e.status<500){
    retry.current=null;setUncertain(false);setError('登録できませんでした。権限・対応記録の最新版・入力内容を確認してください。');
   }else{setUncertain(true);setError('登録結果が不明です。同じ内容で再送するか、ナレッジ画面の自分の候補を確認してください。');}
  }finally{sending.current=false;setBusy(false);}
 }
 if(!allowed)return null;
 return <section className="card" aria-label="対応からナレッジを蓄積">
  <h3>対応からナレッジを蓄積</h3>
  <button type="button" className="secondary" disabled={disabled||busy} onClick={()=>{if(open&&(title||content||uncertain)&&!window.confirm('入力を閉じますか？未保存の内容は失われます。'))return;if(open){setTitle('');setContent('');setSource('');retry.current=null;setUncertain(false);}setOpen(!open);}}>{open?'閉じる':'ナレッジ候補を登録'}</button>
  {open&&<form onSubmit={e=>void submit(e)}>
   <p>対応履歴そのものは出典として保持されます。次回にも使える知識だけを記述し、顧客名・連絡先・パスワード等は含めないでください。</p>
   {sources.length===0&&<p>先に対応を記録してください。履歴を追加表示すると、過去の記録も選択できます。</p>}
   <label>出典の対応記録<select value={source} disabled={disabled||busy||uncertain} onChange={e=>setSource(e.target.value)}>
    <option value="">対応記録を選択</option>
    {sources.map(s=><option key={s.id} value={s.id}>{new Date(s.occurredAt).toLocaleString('ja-JP')} {s.responseText?.slice(0,80)}</option>)}
   </select></label>
   <label>ナレッジのタイトル<input value={title} maxLength={200} disabled={disabled||busy||uncertain} onChange={e=>setTitle(e.target.value)}/></label>
   <button type="button" className="secondary" disabled={disabled||busy||uncertain} onClick={()=>{if(!content||window.confirm('現在の本文をひな形で置き換えますか？'))setContent(template);}}>ひな形を挿入</button>
   <label>再利用する知識<textarea rows={9} maxLength={4000} value={content} disabled={disabled||busy||uncertain} onChange={e=>setContent(e.target.value)}/></label>
   {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   <button disabled={disabled||busy||(!uncertain&&!valid)}>{uncertain?'同じ候補を再送':'候補として蓄積'}</button>
  </form>}
 </section>;
}
