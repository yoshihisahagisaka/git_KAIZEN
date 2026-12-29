import {useState} from 'react';
async function post(path:string,body:object){
 const res=await fetch('/auth/portal/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(!res.ok)throw Error('PORTAL_AUTH_FAILED');
}
export function PortalLogin({onAuthenticated}:{onAuthenticated:()=>void}){
 const [email,setEmail]=useState(''),[code,setCode]=useState(''),[stage,setStage]=useState<'EMAIL'|'CODE'>('EMAIL');
 const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[nextResend,setNextResend]=useState(0);
 const send=async(resend:boolean)=>{
  setBusy(true);setMessage('');
  try{
   await post(resend?'resend':'start',resend?{}:{email:email.trim()});
   setStage('CODE');setNextResend(Date.now()+60_000);
   setMessage('招待済みのアドレスには確認コードを送信します。メールをご確認ください。');
  }catch{setMessage('接続を確認できませんでした。時間をおいてお試しください。');}finally{setBusy(false);}
 };
 const verify=async()=>{
  setBusy(true);setMessage('');
  try{await post('verify',{code});setCode('');onAuthenticated();}
  catch{setMessage('確認コードが正しくないか、期限切れです。');}
  finally{setBusy(false);}
 };
 return <div className="login"><h1>メールでログイン</h1>
  {stage==='EMAIL'?<form onSubmit={e=>{e.preventDefault();void send(false);}}>
   <label htmlFor="portal-email">招待されたメールアドレス</label>
   <input id="portal-email" type="email" autoComplete="email" required value={email} maxLength={254} disabled={busy} onChange={e=>setEmail(e.target.value)}/>
   <button disabled={busy} type="submit">確認コードを送信</button>
  </form>:<form onSubmit={e=>{e.preventDefault();void verify();}}>
   <label htmlFor="portal-code">メールに届いた6桁の確認コード</label>
   <input id="portal-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={busy} value={code} onChange={e=>setCode(e.target.value)}/>
   <p>認証後、この端末でログイン状態を保持します。共用端末では利用後にログアウトしてください。</p>
   <button type="submit" disabled={busy||code.length!==6}>ログイン</button>
   <button type="button" className="secondary" disabled={busy} onClick={()=>{if(Date.now()<nextResend){setMessage('再送は60秒後にお試しください。');return;}void send(true);}}>コードを再送</button>
   <button type="button" className="secondary" disabled={busy} onClick={()=>{setStage('EMAIL');setCode('');setMessage('');}}>メールアドレスを変更</button>
  </form>}
  {message&&<p role="status">{message}</p>}
 </div>;
}
