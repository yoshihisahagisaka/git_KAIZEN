import {useEffect,useState} from 'react';
import {api} from './api.js';
type Item={identity_id:string;operator_id:string;email:string;status:string;invited_until:string};
type Context={service_id:string;contract_profile_id:string;service_name:string;partner_name:string};
export function PortalAdminUI({csrf,onAvailabilityChange}:{csrf:string;onAvailabilityChange?:(available:boolean)=>void}){
 const [items,setItems]=useState<Item[]>([]),[contexts,setContexts]=useState<Context[]>([]),[visible,setVisible]=useState(false);
 const [open,setOpen]=useState(false);
 const [email,setEmail]=useState(''),[name,setName]=useState(''),[choice,setChoice]=useState(''),[replace,setReplace]=useState<Item|null>(null);
 const [operatorId,setOperatorId]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const refresh=async()=>{
  const data=await api<{items:Item[];contexts:Context[]}>('/api/admin/portal-identities');
  setItems(data.items);setContexts(data.contexts);setVisible(true);
 };
 useEffect(()=>{void refresh().catch(()=>setVisible(false));},[csrf]);
 useEffect(()=>{onAvailabilityChange?.(visible);},[visible,onAvailabilityChange]);
 if(!visible)return null;
 return <section className="policy-admin" aria-label="外部利用者の招待・管理">
  <div className="policy-admin-heading"><div><h2>外部利用者の招待・管理</h2>
   <p>顧客担当者のメール認証を管理します。</p></div>
   <button type="button" className="secondary" aria-expanded={open} disabled={busy}
    onClick={()=>setOpen(value=>!value)}>{open?'閉じる':'招待・管理を開く'}</button></div>
  {open&&<div className="policy-admin-body request-portal">
  <form onSubmit={e=>{e.preventDefault();if(!window.confirm(replace?'既存認証・端末を失効して再招待します。続けますか？':'この顧客への招待を作成しますか？'))return;
   const c=contexts.find(x=>x.service_id+':'+x.contract_profile_id===choice);
   if(!replace&&!operatorId&&!c){setMessage('新規招待には顧客・契約の選択が必要です。');return;}
   setBusy(true);setMessage('');
   void api<{notice:string}>('/api/admin/portal-identities/invite',csrf,{email,name,...(replace?{operatorId:replace.operator_id,replaceIdentityId:replace.identity_id}:operatorId?{operatorId}:{}),
    ...(!replace&&c?{serviceId:c.service_id,contractProfileId:c.contract_profile_id}:{})}).then(async r=>{
     setMessage(r.notice==='SENT'?'招待を登録し、メールを送信しました。':'招待を登録しました。メール送信の確認が必要です。');
     setReplace(null);setEmail('');setName('');setOperatorId('');setChoice('');await refresh();
    }).catch(()=>setMessage('招待を登録できませんでした。権限・既存登録を確認してください。')).finally(()=>setBusy(false));
  }}>
   <label>氏名<input required value={name} onChange={e=>setName(e.target.value)} disabled={busy} maxLength={500}/></label>
   <label>メールアドレス<input required type="email" value={email} onChange={e=>setEmail(e.target.value)} disabled={busy}/></label>
   {!replace&&<><label>顧客・契約（新規登録では必須）<select value={choice} onChange={e=>setChoice(e.target.value)} disabled={busy}>
    <option value="">選択してください</option>{contexts.map(c=><option key={c.service_id+':'+c.contract_profile_id} value={c.service_id+':'+c.contract_profile_id}>{c.partner_name} / {c.service_name}</option>)}</select></label>
    <p>選択した契約の顧客側として対応依頼の閲覧・作成・返信を許可します。</p>
   {!contexts.length&&<p>新規招待に利用できる顧客・契約がありません。先にサービス・契約・対応依頼の設定を確認してください。</p>}
    <label>既存顧客Operator ID（既存の参加権限を維持する場合のみ）<input value={operatorId} disabled={busy} onChange={e=>setOperatorId(e.target.value)}/></label></>}
   <button type="submit" disabled={busy||(!replace&&!operatorId.trim()&&!choice)}>{replace?'メール変更・再招待':'招待'}</button>
   {replace&&<button type="button" disabled={busy} onClick={()=>{setReplace(null);setEmail('');setName('');}}>キャンセル</button>}
  </form>
  {message&&<p role="status">{message}</p>}
  <ul>{items.map(i=><li key={i.identity_id}>{i.email} / {i.status==='INVITED'?(Date.parse(i.invited_until)<=Date.now()?'招待期限切れ':'招待中'):i.status==='ACTIVE'?'有効':'停止済み'} {i.status==='INVITED'&&<span>（期限 {new Date(i.invited_until).toLocaleString('ja-JP')}）</span>}
   <button type="button" disabled={busy} onClick={()=>{setReplace(i);setEmail(i.email);setName('');}}>再招待・メール変更</button>
   {i.status!=='REVOKED'&&<button type="button" disabled={busy} onClick={()=>{if(!window.confirm('本人認証・全端末を停止しますか？'))return;setBusy(true);void api('/api/admin/portal-identities/revoke',csrf,{identityId:i.identity_id}).then(refresh).catch(()=>setMessage('停止を確認できませんでした。')).finally(()=>setBusy(false));}}>停止</button>}
  </li>)}</ul>
  </div>}
 </section>;
}
