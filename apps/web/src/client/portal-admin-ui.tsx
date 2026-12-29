import {useEffect,useState} from 'react';
import {api} from './api.js';
import {PortalQualificationUI} from './portal-qualification-ui.js';
type Item={identity_id:string;operator_id:string;email:string;status:string;invited_until:string;display_name:string;role:'CONTRACT_PARTNER'|'RECIPIENT'};
type Target={bindingId:string|null;recipientId:string;name:string;status:string};
type Context={service_id:string;contract_profile_id:string;service_name:string;partner_name:string};
type Page={items:Item[];contexts:Context[];nextCursor:string|null};
const adminUrl='/api/admin/portal-identities';
export function PortalAdminUI({csrf,onAvailabilityChange,sharedService,onServiceChange,setupRevision=0}:{
 csrf:string;onAvailabilityChange?:(available:boolean)=>void;sharedService?:string;
 onServiceChange?:(service:string)=>void;setupRevision?:number;
}){
 const [page,setPage]=useState<{key:string;items:Item[];nextCursor:string|null}|null>(null);
 const [contexts,setContexts]=useState<Context[]>([]),[visible,setVisible]=useState(false);
 const [open,setOpen]=useState(false);
 const [inviteOpen,setInviteOpen]=useState(false);
 const [qualificationIdentity,setQualificationIdentity]=useState('');
 const [existingIdentity,setExistingIdentity]=useState<{identity_id:string;display_name:string}|null>(null);
 const [existingEmail,setExistingEmail]=useState('');
 const [role,setRole]=useState('ALL'),[inviteRole,setInviteRole]=useState('CONTRACT_PARTNER');
 const [targets,setTargets]=useState<Target[]>([]),[inviteBinding,setInviteBinding]=useState('');
 const [inviteCreate,setInviteCreate]=useState(false),[inviteRespond,setInviteRespond]=useState(false);
 const [email,setEmail]=useState(''),[name,setName]=useState(''),[choice,setChoice]=useState(''),[replace,setReplace]=useState<Item|null>(null);
 const [replaceImpact,setReplaceImpact]=useState('');
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [query,setQuery]=useState(''),[status,setStatus]=useState('CURRENT'),[cursor,setCursor]=useState('');
 const [revision,setRevision]=useState(0);
 const matching=sharedService?contexts.filter(c=>c.service_id===sharedService):[];
 const context=contexts.find(c=>(sharedService===undefined||sharedService===c.service_id)
  &&c.service_id+':'+c.contract_profile_id===choice)??(matching.length===1?matching[0]:undefined);
 const contextKey=context?context.service_id+':'+context.contract_profile_id:'';
 const params=new URLSearchParams();
 if(context){
  params.set('serviceId',context.service_id);params.set('contractProfileId',context.contract_profile_id);
  params.set('query',query.trim());params.set('status',status);params.set('role',role);
  if(cursor)params.set('cursor',cursor);
 }
 const path=params.size?adminUrl+'?'+params:adminUrl;
 const key=path+'#'+revision+'#'+setupRevision;
 const current=page?.key===key?page:null;
 const items=context?current?.items??[]:[];
 const refresh=()=>{setCursor('');setRevision(n=>n+1);};
 async function identityImpact(identityId:string){
  const rows=await api<{service_name:string;contract_start:string;role:string}[]>(adminUrl+'/'+identityId+'/impact');
  return rows.length?rows.map(row=>row.service_name+' / '+new Date(row.contract_start).toLocaleDateString('ja-JP')+'開始 / '
   +(row.role==='RECIPIENT'?'利用対象側':'契約先側')).join('\n'):'紐付く資格なし';
 }
 async function identityAction(item:Item,action:'REPLACE'|'REVOKE'){
  if(busy)return;
  setBusy(true);setMessage('');
  try{
   const impact=await identityImpact(item.identity_id);
   if(action==='REPLACE'){setReplace(item);setReplaceImpact(impact);setEmail(item.email);setName('');return;}
   if(!window.confirm('本人認証と全端末を停止します。影響する利用資格を確認してください。\n'+impact))return;
   await api(adminUrl+'/revoke',csrf,{identityId:item.identity_id});refresh();
  }catch{setMessage('本人認証への変更または影響範囲を確認できませんでした。');}
  finally{setBusy(false);}
 }
 useEffect(()=>{
  let live=true;
  void api<Page>(path).then(data=>{
   if(live){
    setPage({key,items:data.items,nextCursor:data.nextCursor});setContexts(data.contexts);setVisible(true);
   }
  }).catch(()=>{if(live){setPage(null);if(path===adminUrl)setVisible(false);else setMessage('ポータル利用者一覧を取得できませんでした。');}});
  return ()=>{live=false;};
 },[csrf,path,key]);
 useEffect(()=>{onAvailabilityChange?.(visible);},[visible,onAvailabilityChange]);
 useEffect(()=>{
  setCursor('');setReplace(null);setQualificationIdentity('');setInviteOpen(false);
  setEmail('');setName('');setInviteBinding('');setTargets([]);setExistingEmail('');setExistingIdentity(null);
 },[contextKey]);
 useEffect(()=>{
  if(!context||!open||inviteRole!=='RECIPIENT'||replace)return;
  let live=true;
  setTargets([]);
  const scope=new URLSearchParams({serviceId:context.service_id,contractId:context.contract_profile_id});
  void api<Target[]>('/api/admin/operational-setup/contract-recipients?'+scope).then(rows=>{
   if(live)setTargets(rows.filter(row=>row.status==='EFFECTIVE'&&row.bindingId));
  }).catch(()=>{if(live)setMessage('契約に確定済みの利用対象を取得できませんでした。');});
  return ()=>{live=false;};
 },[context?.service_id,context?.contract_profile_id,open,inviteRole,replace,setupRevision]);
 if(!visible)return null;
 return <section className="policy-admin" aria-label="外部利用者の招待・管理">
  <div className="policy-admin-heading"><div><h2>外部利用者の招待・管理</h2>
   <p>顧客担当者のメール認証を管理します。</p></div>
   <button type="button" className="secondary" aria-expanded={open} disabled={busy}
    onClick={()=>setOpen(value=>!value)}>{open?'閉じる':'招待・管理を開く'}</button></div>
  {open&&<div className="policy-admin-body request-portal">
  <label>顧客・契約<select value={contextKey} onChange={e=>{
   const next=e.target.value;setChoice(next);onServiceChange?.(next.split(':')[0]??'');setMessage('');
  }} disabled={busy}>
   <option value="">選択してください</option>{contexts.map(c=><option key={c.service_id+':'+c.contract_profile_id} value={c.service_id+':'+c.contract_profile_id}>{c.service_name} / {c.partner_name}</option>)}
  </select></label>
  {context&&<>
   <details>
    <summary>登録済みのメール認証を使う</summary>
    <form onSubmit={async e=>{
     e.preventDefault();if(busy)return;
     setBusy(true);setMessage('');setExistingIdentity(null);setQualificationIdentity('');
     try{
      const identity=await api<{identity_id:string;display_name:string}|null>(adminUrl+'/lookup',csrf,{
       serviceId:context.service_id,contractProfileId:context.contract_profile_id,email:existingEmail,
      });
      setExistingIdentity(identity);
      if(!identity)setMessage('一致する有効な登録を確認できませんでした。');
     }catch{setMessage('既存の認証を確認できませんでした。');}
     finally{setBusy(false);}
    }}>
     <label>登録済みメールアドレス<input required type="email" value={existingEmail} disabled={busy}
      onChange={e=>{setExistingEmail(e.target.value);setExistingIdentity(null);}}/></label>
     <button type="submit" disabled={busy}>登録済みの認証を確認</button>
    </form>
    {existingIdentity&&<button type="button" disabled={busy} onClick={()=>setQualificationIdentity(existingIdentity.identity_id)}>
     {existingIdentity.display_name}の利用資格を管理
    </button>}
   </details>
   <label>一覧の立場<select value={role} onChange={e=>{setRole(e.target.value);setCursor('');}}>
    <option value="ALL">すべて</option><option value="CONTRACT_PARTNER">契約先側</option><option value="RECIPIENT">利用対象側</option>
   </select></label>
   <label>氏名・メール検索<input value={query} maxLength={200} onChange={e=>{setQuery(e.target.value);setCursor('');}}/></label>
   <label>状態<select value={status} onChange={e=>{setStatus(e.target.value);setCursor('');}}>
    <option value="CURRENT">招待中・有効</option><option value="INVITED">招待中</option><option value="ACTIVE">有効</option>
    <option value="REVOKED">停止済み</option><option value="ALL">すべて</option>
   </select></label>
  </>}
  {!inviteOpen&&!replace&&<button type="button" disabled={busy||!context} onClick={()=>setInviteOpen(true)}>新規招待</button>}
  {!contexts.length&&<p>新規招待に利用できる顧客・契約がありません。先にサービス・契約・対応依頼の設定を確認してください。</p>}
  {(inviteOpen||replace)&&<form onSubmit={e=>{e.preventDefault();if(!window.confirm(replace?'既存認証・全端末を失効して再招待します。\n'+replaceImpact:'この顧客への招待を作成しますか？'))return;
   if(!context){setMessage('顧客・契約の選択が必要です。');return;}
   const target=targets.find(item=>item.bindingId===inviteBinding);
   const recipient=!replace&&inviteRole==='RECIPIENT';
   if(recipient&&!target){setMessage('利用対象を選択してください。');return;}
   setBusy(true);setMessage('');
   void api<{notice:string}>(adminUrl+'/invite',csrf,{email,name,...(replace?{operatorId:replace.operator_id,replaceIdentityId:replace.identity_id}:
    {serviceId:context.service_id,contractProfileId:context.contract_profile_id,...(recipient&&target?{recipient:{
     recipientId:target.recipientId,bindingId:target.bindingId,canRead:true,canCreate:inviteCreate,canRespond:inviteRespond,effectiveUntil:null,
    }}:{})})}).then(r=>{
     setMessage(r.notice==='SENT'?'招待を登録し、メールを送信しました。':'招待を登録しました。メール送信の確認が必要です。');
     setReplace(null);setInviteOpen(false);setEmail('');setName('');refresh();
    }).catch(()=>setMessage('招待を登録できませんでした。権限・既存登録を確認してください。')).finally(()=>setBusy(false));
  }}>
   <label>氏名<input required value={name} onChange={e=>setName(e.target.value)} disabled={busy} maxLength={500}/></label>
   <label>メールアドレス<input required type="email" value={email} onChange={e=>setEmail(e.target.value)} disabled={busy}/></label>
   {!replace&&<label>招待する立場<select value={inviteRole} disabled={busy} onChange={e=>{setInviteRole(e.target.value);setInviteBinding('');}}>
    <option value="CONTRACT_PARTNER">契約先側</option><option value="RECIPIENT">利用対象側</option>
   </select></label>}
   {!replace&&inviteRole==='CONTRACT_PARTNER'&&<p>選択した契約の契約先側として対応依頼の閲覧・作成・返信を許可します。</p>}
   {!replace&&inviteRole==='RECIPIENT'&&<>
    <label>利用対象<select required value={inviteBinding} disabled={busy} onChange={e=>setInviteBinding(e.target.value)}>
     <option value="">選択してください</option>{targets.map(item=><option key={item.bindingId!} value={item.bindingId!}>{item.name}</option>)}
    </select></label>
    <label><input type="checkbox" checked={inviteCreate} onChange={e=>setInviteCreate(e.target.checked)}/>対応依頼の作成を許可</label>
    <label><input type="checkbox" checked={inviteRespond} onChange={e=>setInviteRespond(e.target.checked)}/>対応依頼の返信を許可</label>
   </>}
   <button type="submit" disabled={busy||!context}>{replace?'メール変更・再招待':'招待'}</button>
   <button type="button" disabled={busy} onClick={()=>{setReplace(null);setInviteOpen(false);setEmail('');setName('');}}>キャンセル</button>
  </form>}
  {message&&<p role="status">{message}</p>}
  <ul>{items.map(i=><li key={i.identity_id}>{i.display_name} / {i.email} / {i.role==='RECIPIENT'?'利用対象側':'契約先側'} / {i.status==='INVITED'?(Date.parse(i.invited_until)<=Date.now()?'招待期限切れ':'招待中'):i.status==='ACTIVE'?'有効':'停止済み'} {i.status==='INVITED'&&<span>（期限 {new Date(i.invited_until).toLocaleString('ja-JP')}）</span>}
   <button type="button" disabled={busy} onClick={()=>void identityAction(i,'REPLACE')}>再招待・メール変更</button>
   {i.status!=='REVOKED'&&<button type="button" disabled={busy} onClick={()=>void identityAction(i,'REVOKE')}>停止</button>}
   {i.status==='ACTIVE'&&<button type="button" disabled={busy} onClick={()=>setQualificationIdentity(i.identity_id)}>利用対象側の資格を管理</button>}
  </li>)}</ul>
  {context&&qualificationIdentity&&(existingIdentity?.identity_id===qualificationIdentity||
   items.some(i=>i.identity_id===qualificationIdentity&&i.status==='ACTIVE'))&&
   <PortalQualificationUI key={choice+':'+qualificationIdentity} csrf={csrf} identityId={qualificationIdentity}
    serviceId={context.service_id} contractProfileId={context.contract_profile_id}/>}
  {cursor&&<button type="button" onClick={()=>setCursor('')}>最初のページ</button>}
  {current?.nextCursor&&<button type="button" onClick={()=>setCursor(current.nextCursor??'')}>次のページ</button>}
  </div>}
 </section>;
}
