import {useEffect,useRef,useState,type FormEvent} from 'react';
import {validSupportReportPeriod} from '../../../../packages/application/src/support-report-contract.js';
const MIME='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const jstToday=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
export function SupportReportExport({csrf,serviceId,disabled}:{csrf:string;serviceId:string;disabled:boolean}){
 const [open,setOpen]=useState(false),[from,setFrom]=useState(()=>jstToday().slice(0,8)+'01'),[to,setTo]=useState(jstToday);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const pending=useRef<AbortController|null>(null);
 useEffect(()=>()=>pending.current?.abort(),[]);
 const validDates=/^\d{4}-\d{2}-\d{2}$/.test(from)&&/^\d{4}-\d{2}-\d{2}$/.test(to);
 const start=validDates?Date.parse(from+'T00:00:00+09:00'):NaN,end=validDates?Date.parse(to+'T00:00:00+09:00')+86400000:NaN;
 const filter=Number.isFinite(start)&&Number.isFinite(end)?{serviceId,receivedFrom:new Date(start).toISOString(),receivedUntil:new Date(end).toISOString()}:null;
 const valid=!!filter&&validSupportReportPeriod(filter.receivedFrom,filter.receivedUntil);
 async function download(e:FormEvent){
  e.preventDefault();if(disabled||pending.current||!filter||!valid)return;
  if(!window.confirm('指定期間の問い合わせ対応実績を出力します。顧客情報の取り扱いに注意してください。'))return;
  const abort=new AbortController();pending.current=abort;setBusy(true);setError('');setNotice('');
  try{
   const response=await fetch('/api/scoped/support-report/xlsx',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrf},body:JSON.stringify(filter),signal:abort.signal});
   if(!response.ok){if(response.status===409)throw Error('limit');if([401,403,404].includes(response.status))throw Error('denied');throw Error('failed');}
   if(response.headers.get('Content-Type')?.split(';')[0]!==MIME)throw Error('failed');
   const blob=await response.blob();if(abort.signal.aborted)return;
   const url=URL.createObjectURL(blob);try{const link=document.createElement('a');link.href=url;link.download='factact-support-report-'+from+'_'+to+'.xlsx';document.body.appendChild(link);try{link.click();}finally{link.remove();}}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
   setNotice('Excel出力を開始しました。');
  }catch(e){if(!abort.signal.aborted)setError(e instanceof Error&&e.message==='limit'?'出力件数またはサイズが上限を超えました。期間を短くしてください。':e instanceof Error&&e.message==='denied'?'このサービスの実績を出力する権限がありません。':'Excel出力に失敗しました。再度お試しください。');}
  finally{pending.current=null;if(!abort.signal.aborted)setBusy(false);}
 }
 return <section className="card" aria-label="問い合わせ対応実績のExcel出力">
  <h3>問い合わせ対応実績のExcel出力</h3>
  <button type="button" className="secondary" disabled={disabled||busy} onClick={()=>setOpen(!open)}>{open?'閉じる':'出力条件を指定'}</button>
  {open&&<form onSubmit={e=>void download(e)}>
   <p>選択中のサービスの受付日を指定してください（日本時間・最大31日、500件）。支援対象が確定した閲覧可能な問い合わせ（受付のみ・対応不要を含む）が対象です。</p>
   <label>受付日（開始）<input type="date" value={from} disabled={disabled||busy} onChange={e=>setFrom(e.target.value)}/></label>
   <label>受付日（終了・当日を含む）<input type="date" value={to} disabled={disabled||busy} onChange={e=>setTo(e.target.value)}/></label>
   <p>受付時に記録した発信番号・分類を出力します。未記録は空欄、現在の顧客登録番号では代用しません。</p>
   {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   <button disabled={disabled||busy||!valid}>{busy?'出力中…':'Excel出力（.xlsx）'}</button>
  </form>}
 </section>;
}
