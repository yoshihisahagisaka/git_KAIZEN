import {useEffect,useRef,useState} from 'react';
import {api} from './api.js';
import {KnowledgeLibrary} from './knowledge-library.js';
import type {KnowledgeServicePage} from '../../../../packages/application/src/knowledge-workspace-contract.js';

/** A separate navigation context. No Work or intake form is unmounted by opening it. */
export function KnowledgeNavigation({csrf,revision,disabled}:{csrf:string;revision:number;disabled:boolean}){
 const [open,setOpen]=useState(false),[services,setServices]=useState<KnowledgeServicePage|null>(null);
 const [selected,setSelected]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState('');
 const [cursor,setCursor]=useState<string|null>(null);
 const dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  let live=true;
  setLoading(true);setError('');setServices(null);
  api<KnowledgeServicePage>('/api/scoped/knowledge/services'+(cursor?'?cursor='+encodeURIComponent(cursor):'')).then(r=>{if(live)setServices(r);}).catch(()=>{if(live)setError('利用可能なナレッジのサービスを確認できませんでした。');}).finally(()=>{if(live)setLoading(false);});
  return()=>{live=false;};
 },[cursor,csrf,open]);
 useEffect(()=>{if(open&&!dialog.current?.open)dialog.current?.showModal();},[open]);
 if(!open&&!services?.items.length)return null;
 return <>
  <button ref={trigger} type="button" className="secondary" disabled={disabled} onClick={()=>{setCursor(null);setSelected('');setOpen(true);}}>Knowledge — ナレッジ</button>
  {open&&<dialog ref={dialog} className="context-dialog" aria-label="Knowledge 管理" onClose={()=>{setOpen(false);setSelected('');trigger.current?.focus();}}>
   <header><h2>Knowledge</h2><button type="button" onClick={()=>dialog.current?.close()}>閉じる</button></header>
   <p>利用を許可されたサービスのナレッジを蓄積・管理・参照します。問い合わせの選択には影響しません。</p>
   {loading&&<p role="status">確認中…</p>}{error&&<p role="alert">{error}</p>}
   <label>ナレッジの対象サービス<select value={selected} disabled={loading} onChange={e=>{if(selected&&selected!==e.target.value&&!window.confirm('サービスを切り替えますか？未保存の確認入力は失われます。'))return;setSelected(e.target.value);}}>
    <option value="">サービスを選択</option>{services?.items.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
   </select></label>
   {services?.nextCursor&&<button type="button" disabled={loading} onClick={()=>{setSelected('');setCursor(services.nextCursor);}}>次のサービス</button>}
   {cursor&&<button type="button" disabled={loading} onClick={()=>{setSelected('');setCursor(null);}}>最初のサービス</button>}
   {selected&&services?.items.some(s=>s.id===selected)&&<KnowledgeLibrary key={selected} csrf={csrf} serviceId={selected} revision={revision} disabled={disabled} embedded/>}
  </dialog>}
 </>;
}
export function KnowledgeReference({csrf,serviceId,workId,disabled}:{csrf:string;serviceId:string;workId:string;disabled:boolean}){
 const [allowed,setAllowed]=useState(false),[open,setOpen]=useState(false);
 const dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  let live=true;setAllowed(false);
  api<{canRead:boolean}>('/api/scoped/support-work/'+workId+'/knowledge-capability').then(r=>{if(live)setAllowed(r.canRead);}).catch(()=>{if(live)setAllowed(false);});
  return()=>{live=false;};
 },[workId,csrf]);
 useEffect(()=>{if(open&&!dialog.current?.open)dialog.current?.showModal();},[open]);
 if(!allowed)return null;
 return <section aria-label="対応中のナレッジ参照">
  <button type="button" ref={trigger} className="secondary" disabled={disabled} onClick={()=>setOpen(true)}>ナレッジを検索・参照</button>
  {open&&<dialog ref={dialog} className="context-dialog" aria-label="対応中のナレッジ" onClose={()=>{setOpen(false);trigger.current?.focus();}}>
   <header><h2>ナレッジ参照</h2><button type="button" onClick={()=>dialog.current?.close()}>閉じる</button></header>
   <p>現在のサービスの承認済みナレッジを参照します。対応内容や状態は変更しません。</p>
   <KnowledgeLibrary csrf={csrf} serviceId={serviceId} revision={0} disabled={disabled} embedded readOnly/>
  </dialog>}
 </section>;
}
