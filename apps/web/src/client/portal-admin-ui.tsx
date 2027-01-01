import {useEffect,useState} from 'react';
import {api} from './api.js';
import {PortalQualificationUI} from './portal-qualification-ui.js';
import {PortalQualificationViews,type QualificationRow} from './portal-qualification-views.js';
import {StaffBulkEntry} from './staff-bulk-entry.js';
type Item={identity_id:string;operator_id:string;email:string;status:string;invited_until:string;display_name:string;role:'CONTRACT_PARTNER'|'RECIPIENT'};
type Target={bindingId:string|null;recipientId:string;name:string;status:string};
type Context={service_id:string;contract_profile_id:string;service_name:string;partner_name:string};
type Page={items:Item[];contexts:Context[];nextCursor:string|null};
const adminUrl='/api/admin/portal-identities';
function PartnerPermissionForm({csrf,row,onClose,onSaved}:{
 csrf:string;row:QualificationRow;onClose:()=>void;onSaved:()=>void;
}){
 const [enabled,setEnabled]=useState(row.qualificationState==='EFFECTIVE');
 const [create,setCreate]=useState(row.assigned.create),[respond,setRespond]=useState(row.assigned.respond);
 const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false);
 const [message,setMessage]=useState('');
 return <form onSubmit={async event=>{
  event.preventDefault();
  if(busy||uncertain||!reason.trim()||!window.confirm(
   `${row.displayName}：${row.serviceName}／${row.contractPartnerName} の契約先側権限だけを変更します。`))return;
  setBusy(true);
  try{
   await api('/api/admin/portal-partner-permissions',csrf,{
    requestId:crypto.randomUUID(),serviceId:row.serviceId,contractProfileId:row.contractProfileId,
    identityId:row.identityId,canRead:true,canCreate:create,canRespond:respond,enabled,reason,
   });
   onSaved();
  }catch{
   setUncertain(true);setMessage('結果を確定できません。資格一覧を読み直し、登録状態を確認してください。');
  }finally{setBusy(false);}
 }}>
  <fieldset disabled={busy||uncertain}><legend>{row.displayName}の契約先側権限</legend>
   <p>{row.serviceName}／{row.contractPartnerName}</p>
   <label><input type="checkbox" checked={enabled} onChange={event=>setEnabled(event.target.checked)}/>利用を有効にする（閲覧を含む）</label>
   <label><input type="checkbox" checked={create} disabled={!enabled} onChange={event=>setCreate(event.target.checked)}/>作成</label>
   <label><input type="checkbox" checked={respond} disabled={!enabled} onChange={event=>setRespond(event.target.checked)}/>返信</label>
   <label>変更理由<input value={reason} required maxLength={1000} onChange={event=>setReason(event.target.value)}/></label>
   <button>変更を確認</button>
  </fieldset>
  {message&&<p role="alert">{message}</p>}
  <button type="button" disabled={busy} onClick={uncertain?onSaved:onClose}>{uncertain?'一覧を読み直す':'閉じる'}</button>
 </form>;
}
export function PortalAdminUI({csrf,onAvailabilityChange,sharedService,sharedContract,onServiceChange,setupRevision=0}:{
 csrf:string;onAvailabilityChange?:(available:boolean)=>void;sharedService?:string;
 onServiceChange?:(service:string)=>void;sharedContract?:string;setupRevision?:number;
}){
 const [page,setPage]=useState<{key:string;items:Item[];nextCursor:string|null}|null>(null);
 const [contexts,setContexts]=useState<Context[]>([]),[visible,setVisible]=useState(false);
 const [open,setOpen]=useState(false);
 const [inviteOpen,setInviteOpen]=useState(false);
 const [qualificationIdentity,setQualificationIdentity]=useState('');
 const [recipientStop,setRecipientStop]=useState<QualificationRow|null>(null);
 const [partnerPermissions,setPartnerPermissions]=useState<QualificationRow|null>(null);
 const [existingIdentity,setExistingIdentity]=useState<{identity_id:string;display_name:string}|null>(null);
 const [existingEmail,setExistingEmail]=useState('');
 const [inviteRole,setInviteRole]=useState('CONTRACT_PARTNER');
 const [targets,setTargets]=useState<Target[]>([]),[inviteBinding,setInviteBinding]=useState('');
 const [inviteCreate,setInviteCreate]=useState(false),[inviteRespond,setInviteRespond]=useState(false);
 const [email,setEmail]=useState(''),[name,setName]=useState(''),[choice,setChoice]=useState(''),[replace,setReplace]=useState<Item|null>(null);
 const [replaceImpact,setReplaceImpact]=useState('');
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [query,setQuery]=useState(''),[status,setStatus]=useState('CURRENT'),[cursor,setCursor]=useState('');
 const [revision,setRevision]=useState(0);
 const matching=sharedService?contexts.filter(c=>c.service_id===sharedService):[];
 const context=sharedService===undefined
  ?contexts.find(c=>c.service_id+':'+c.contract_profile_id===choice)
  :matching.find(c=>c.contract_profile_id===sharedContract)??
   (sharedContract===undefined&&matching.length===1?matching[0]:undefined);
 const contextKey=context?context.service_id+':'+context.contract_profile_id:'';
 const params=new URLSearchParams();
 if(context){
  params.set('serviceId',context.service_id);params.set('contractProfileId',context.contract_profile_id);
  params.set('query',query.trim());params.set('status',status);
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
  if(!context||!open)return;
  let live=true;
  setTargets([]);
  const scope=new URLSearchParams({serviceId:context.service_id,contractId:context.contract_profile_id});
  void api<Target[]>('/api/admin/operational-setup/contract-recipients?'+scope).then(rows=>{
   if(live)setTargets(rows.filter(row=>row.bindingId));
  }).catch(()=>{if(live)setMessage('契約に確定済みの利用対象を取得できませんでした。');});
  return ()=>{live=false;};
 },[context?.service_id,context?.contract_profile_id,open,setupRevision]);
 if(!visible)return null;
 return <section className="policy-admin" aria-label="ポータル利用者・利用資格管理">
  <div className="policy-admin-heading"><div><h2>ポータル利用者・利用資格管理</h2>
   <p>顧客担当者のメール認証を管理します。</p></div>
   <button type="button" className="secondary" aria-expanded={open} disabled={busy}
    onClick={()=>setOpen(value=>!value)}>{open?'閉じる':'招待・管理を開く'}</button></div>
  {open&&<div className="policy-admin-body request-portal">
  {sharedService===undefined?<label>顧客・契約<select value={contextKey} onChange={e=>{
   const next=e.target.value;setChoice(next);onServiceChange?.(next.split(':')[0]??'');setMessage('');
  }} disabled={busy}>
   <option value="">選択してください</option>{contexts.map(c=><option key={c.service_id+':'+c.contract_profile_id} value={c.service_id+':'+c.contract_profile_id}>{c.service_name} / {c.partner_name}</option>)}
  </select></label>:<p>{context
   ?`${context.partner_name} / ${context.service_name} の現在管理可能な契約の利用資格`
   :'契約サービスと、必要に応じて有効な契約版を選択してください。'}</p>}
  <PortalQualificationViews context={context} targets={targets} revision={revision+setupRevision}
   onManageRecipient={setRecipientStop}
   onManagePartner={setPartnerPermissions}/>
  {partnerPermissions&&<PartnerPermissionForm key={partnerPermissions.identityId+':'+partnerPermissions.contractProfileId}
   csrf={csrf} row={partnerPermissions} onClose={()=>setPartnerPermissions(null)}
   onSaved={()=>{setPartnerPermissions(null);refresh();}}/>}
  {recipientStop&&<section aria-label="利用対象側の資格停止">
   <p>{recipientStop.displayName}／{recipientStop.serviceName}／{recipientStop.contractPartnerName}／{recipientStop.recipientName??'選択した利用対象'}</p>
   <p>この行の利用資格だけを停止します。</p>
   <button type="button" disabled={busy||!recipientStop.qualificationId} onClick={async()=>{
    if(!recipientStop.qualificationId||busy||!window.confirm('表示中の利用資格を停止しますか？'))return;
    setBusy(true);
    try{
     await api('/api/admin/portal-recipient-qualifications/revoke',csrf,{
      id:recipientStop.qualificationId,serviceId:recipientStop.serviceId,contractProfileId:recipientStop.contractProfileId,
     });
     setMessage('選択した利用資格を停止しました。');
    }catch{setMessage('停止の結果を一覧で確認してください。');}
    finally{setBusy(false);setRecipientStop(null);refresh();}
   }}>この資格を停止</button>
   <button type="button" disabled={busy} onClick={()=>setRecipientStop(null)}>閉じる</button>
  </section>}
  {context&&<>
   <StaffBulkEntry label="外部担当者" partnerPermissions accept={mail=>/^[^\s@,;<>]+@[^\s@,;<>]+$/u.test(mail)&&
    !mail.endsWith('@atlib.jp')&&mail.length<=254}
    readName={mail=>items.find(item=>item.email.toLowerCase()===mail)?.display_name}
    execute={async({email:mail,name:displayName,canCreate,canRespond})=>{
     const scope={serviceId:context.service_id,contractProfileId:context.contract_profile_id};
     const candidates=await api<Page>(adminUrl+'?'+new URLSearchParams({
      ...scope,status:'ALL',role:'ALL',query:mail,
     }));
     const previous=candidates.items.find(item=>item.email.toLowerCase()===mail&&item.status!=='REVOKED');
     if(previous?.status==='INVITED')return '確認待ち';
     if(previous?.role==='CONTRACT_PARTNER')return '既設定';
     const identity=await api<{identity_id:string}|null>(adminUrl+'/lookup',csrf,{...scope,email:mail});
     if(identity){
      await api('/api/admin/portal-partner-permissions',csrf,{...scope,identityId:identity.identity_id,
       requestId:crypto.randomUUID(),canRead:true,canCreate,canRespond,enabled:true,
       reason:'管理画面から外部担当者の一括設定'});
      return '登録済み';
     }
     const invited=await api<{notice:string}>(adminUrl+'/invite',csrf,{...scope,email:mail,name:displayName,
      partner:{canCreate,canRespond}});
     return invited.notice==='SENT'?'確認待ち':'結果不明';
    }} onChanged={refresh}/>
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
  </>}
  {!inviteOpen&&!replace&&<button type="button" disabled={busy||!context} onClick={()=>setInviteOpen(true)}>新規招待</button>}
  {!contexts.length&&<p>新規招待に利用できる顧客・契約がありません。先にサービス・契約・対応依頼の設定を確認してください。</p>}
  {(inviteOpen||replace)&&<form onSubmit={e=>{e.preventDefault();if(!window.confirm(replace?'既存認証・全端末を失効して再招待します。\n'+replaceImpact:'この顧客への招待を作成しますか？'))return;
   if(!context){setMessage('顧客・契約の選択が必要です。');return;}
   const target=targets.find(item=>item.bindingId===inviteBinding&&item.status==='EFFECTIVE');
   const recipient=!replace&&inviteRole==='RECIPIENT';
   if(recipient&&!target){setMessage('利用対象を選択してください。');return;}
   setBusy(true);setMessage('');
   void api<{notice:string}>(adminUrl+'/invite',csrf,{email,name,...(replace?{operatorId:replace.operator_id,replaceIdentityId:replace.identity_id}:
    {serviceId:context.service_id,contractProfileId:context.contract_profile_id,...(recipient&&target?{recipient:{
     recipientId:target.recipientId,bindingId:target.bindingId,canRead:true,canCreate:inviteCreate,canRespond:inviteRespond,effectiveUntil:null,
    }}:!recipient?{partner:{canCreate:inviteCreate,canRespond:inviteRespond}}:{})})}).then(r=>{
     setMessage(r.notice==='SENT'?'招待を登録し、メールを送信しました。':'招待を登録しました。メール送信の確認が必要です。');
     setReplace(null);setInviteOpen(false);setEmail('');setName('');refresh();
    }).catch(()=>setMessage('招待を登録できませんでした。権限・既存登録を確認してください。')).finally(()=>setBusy(false));
  }}>
   <label>氏名<input required value={name} onChange={e=>setName(e.target.value)} disabled={busy} maxLength={500}/></label>
   <label>メールアドレス<input required type="email" value={email} onChange={e=>setEmail(e.target.value)} disabled={busy}/></label>
   {!replace&&<label>招待する立場<select value={inviteRole} disabled={busy} onChange={e=>{setInviteRole(e.target.value);setInviteBinding('');}}>
    <option value="CONTRACT_PARTNER">契約先側</option><option value="RECIPIENT">利用対象側</option>
   </select></label>}
   {!replace&&inviteRole==='CONTRACT_PARTNER'&&<fieldset><legend>契約先側の利用資格</legend>
    <p>閲覧は必須です。</p>
    <label><input type="checkbox" checked={inviteCreate} onChange={event=>setInviteCreate(event.target.checked)}/>作成</label>
    <label><input type="checkbox" checked={inviteRespond} onChange={event=>setInviteRespond(event.target.checked)}/>返信</label>
   </fieldset>}
   {!replace&&inviteRole==='RECIPIENT'&&<>
    <label>利用対象<select required value={inviteBinding} disabled={busy} onChange={e=>setInviteBinding(e.target.value)}>
     <option value="">選択してください</option>{targets.filter(item=>item.status==='EFFECTIVE')
      .map(item=><option key={item.bindingId!} value={item.bindingId!}>{item.name}</option>)}
    </select></label>
    <label><input type="checkbox" checked={inviteCreate} onChange={e=>setInviteCreate(e.target.checked)}/>対応依頼の作成を許可</label>
    <label><input type="checkbox" checked={inviteRespond} onChange={e=>setInviteRespond(e.target.checked)}/>対応依頼の返信を許可</label>
   </>}
   <button type="submit" disabled={busy||!context}>{replace?'メール変更・再招待':'招待'}</button>
   <button type="button" disabled={busy} onClick={()=>{setReplace(null);setInviteOpen(false);setEmail('');setName('');}}>キャンセル</button>
  </form>}
  {message&&<p role="status">{message}</p>}
  {context&&<details><summary>利用者のログイン管理</summary>
   <p>再招待・メール変更・ログイン停止は、その利用者の全資格に影響します。</p>
   <label>ログイン管理の氏名・メール<input value={query} maxLength={200} onChange={e=>{setQuery(e.target.value);setCursor('');}}/></label>
   <label>ログイン状態<select value={status} onChange={e=>{setStatus(e.target.value);setCursor('');}}>
    <option value="CURRENT">招待中・有効</option><option value="INVITED">招待中</option><option value="ACTIVE">有効</option>
    <option value="REVOKED">停止済み</option><option value="ALL">すべて</option>
   </select></label>
   <ul>{items.map(i=><li key={i.identity_id}>{i.display_name} / {i.email} / {i.status==='INVITED'?
    (Date.parse(i.invited_until)<=Date.now()?'招待期限切れ':'招待中'):i.status==='ACTIVE'?'有効':'停止済み'}
    <button type="button" disabled={busy} onClick={()=>void identityAction(i,'REPLACE')}>再招待・メール変更</button>
    {i.status!=='REVOKED'&&<button type="button" disabled={busy} onClick={()=>void identityAction(i,'REVOKE')}>ログインを停止</button>}
    {i.status==='ACTIVE'&&<button type="button" disabled={busy} onClick={()=>setQualificationIdentity(i.identity_id)}>利用対象側の資格を管理</button>}
   </li>)}</ul>
   {cursor&&<button type="button" onClick={()=>setCursor('')}>最初のページ</button>}
   {current?.nextCursor&&<button type="button" onClick={()=>setCursor(current.nextCursor??'')}>次のページ</button>}
  </details>}
  {context&&qualificationIdentity&&(existingIdentity?.identity_id===qualificationIdentity||
   items.some(i=>i.identity_id===qualificationIdentity&&i.status==='ACTIVE'))&&
   <PortalQualificationUI key={choice+':'+qualificationIdentity} csrf={csrf} identityId={qualificationIdentity}
    serviceId={context.service_id} contractProfileId={context.contract_profile_id}/>}
  </div>}
 </section>;
}
