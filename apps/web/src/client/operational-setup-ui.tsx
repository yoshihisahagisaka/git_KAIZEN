import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api,ApiError} from './api.js';
import {ContextDialog} from './support-context.js';
import {InitialImportEntry} from './initial-import-ui.js';
import {StaffBulkEntry} from './staff-bulk-entry.js';
import {BusinessAccountManagement} from './business-account-management.js';
import {ContactManagement} from './contact-management.js';
import {isContractFolderUrl} from '../../../../packages/application/src/contract-folder-url.js';
import type {ContractRecipientOverview,SetupOverview} from '../server/persistence/operational-setup.js';

const base='/api/admin/operational-setup';
const ops=['READ','CREATE','UPDATE','REVIEW','APPROVE'] as const;
const kinds=['SUPPORT','REGISTRY','PROCEDURE','KNOWLEDGE'] as const;
const labels:Record<string,string>={READ:'参照',CREATE:'登録',UPDATE:'更新',REVIEW:'確認',APPROVE:'承認',SUPPORT:'問い合わせ・対応',REGISTRY:'顧客情報',PROCEDURE:'手順書',KNOWLEDGE:'ナレッジ',SERVICE:'サービス全体',SERVICE_RECIPIENT:'指定顧客',WORK:'指定案件'};
// The existing service initializer creates only the fixed helpdesk contract
// profile. Keep the profile explicit; never use it as a default for other contracts.
const helpdeskBasis='ヘルプデスク初期契約プロファイル（会社PCの調達・割当業務は対象外）の登録時確認';
const id=()=>crypto.randomUUID();
function value(f:FormData,k:string){return String(f.get(k)??'').trim();}
function contractLabel(c:SetupOverview['contracts'][number]){return '契約 v'+c.version+'（'+new Date(c.effectiveFrom).toLocaleDateString('ja-JP')+' ～ '+(c.effectiveTo?new Date(c.effectiveTo).toLocaleDateString('ja-JP'):'期限なし')+'）';}
function organizationOptions(data:SetupOverview){return data.organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>);}
function actorOptions(data:SetupOverview){return data.actors.filter(a=>a.status==='ACTIVE').map(a=><option key={a.id} value={a.id}>{a.name}（{a.email}）{a.id===data.approverId?' / 自分':''}</option>);}
export function OperationalSetupUI({csrf,onAvailabilityChange,sharedService,onServiceChange,onSetupChange,sharedContract,onContractChange}:{
 csrf:string;onAvailabilityChange?:(available:boolean)=>void;sharedService?:string;
 onServiceChange?:(service:string)=>void;onSetupChange?:()=>void;
 sharedContract?:string;onContractChange?:(contract:string)=>void;
}){
 const [data,setData]=useState<SetupOverview|null>(null),[localService,setLocalService]=useState('');
 const service=sharedService??localService;
 const setService=onServiceChange??setLocalService;
 const [organization,setOrganization]=useState('');
 const [multipleActors,setMultipleActors]=useState(false);
 const implicitContract=useRef('');
 const [loadedService,setLoadedService]=useState(''),[query,setQuery]=useState(''),[search,setSearch]=useState(''),[scope,setScope]=useState(''),[busy,setBusy]=useState(false);
 const [notice,setNotice]=useState(''),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 useEffect(()=>{
  let live=true;
  const params=new URLSearchParams({organizationQuery:search});if(service)params.set('serviceId',service);
  void api<SetupOverview>(base+'?'+params).then(result=>{
   if(live){setData(result);setLoadedService(service);}
  }).catch(e=>{if(live){setData(null);if(!(e instanceof ApiError&&e.status===403))setError('運用設定を取得できませんでした。');}});
  return ()=>{live=false;};
 },[csrf,service,search,revision]);
 async function send(path:string,body:unknown,description:string,after?:()=>void){
  if(busy||!window.confirm(description+'を実行しますか？'))return;
  setBusy(true);setError('');setNotice('');
  try{await api(path,csrf,body);setNotice(description+'を完了しました。');after?.();onSetupChange?.();}
  catch(e){setError(e instanceof ApiError?e.message:'実行結果を確認できませんでした。自動再実行せず、最新情報を確認してください。');}
  finally{setBusy(false);setRevision(n=>n+1);}
 }
 function submit(handler:(f:FormData)=>void){return (e:FormEvent<HTMLFormElement>)=>{e.preventDefault();if(!busy)handler(new FormData(e.currentTarget));};}
 useEffect(()=>{onAvailabilityChange?.(!!data);},[!!data,onAvailabilityChange]);
 const effective=data?.contracts.filter(c=>c.effective)??[];
 const soleContract=service&&loadedService===service&&effective.length===1?effective[0]?.id:undefined;
 useEffect(()=>{
  if(soleContract&&sharedContract!==soleContract){
   implicitContract.current=soleContract;onContractChange?.(soleContract);
  }else if(!soleContract&&implicitContract.current&&sharedContract===implicitContract.current){
   implicitContract.current='';onContractChange?.('');
  }
 },[soleContract,sharedContract,onContractChange]);
 if(!data)return null;
 const actorName=(actor:string)=>data.actors.find(a=>a.id===actor)?.name??'外部または登録停止済みの担当者';
 const selectedService=data.services.find(s=>s.id===service);
 // Existing RPCs still bind the exact effective contract. Ambiguity fails closed.
 const selectedContract=loadedService===service
  ?effective.find(item=>item.id===sharedContract&&item.id!==implicitContract.current)
   ??(effective.length===1?effective[0]:undefined):undefined;
 const contract=selectedContract?.id??'';
 async function issueSelected(f:FormData){
  const actorIds=new Set(f.getAll('actorId').filter(Boolean));
  const actors=data?.actors.filter(a=>actorIds.has(a.id)&&a.status==='ACTIVE')??[];
  const recipient=data?.recipients.find(r=>r.id===value(f,'recipientId'));
  const rows=kinds.map(objectKind=>({objectKind,operations:ops.filter(op=>f.getAll('operations-'+objectKind).includes(op))})).filter(r=>r.operations.length);
  const until=value(f,'until'),untilTime=until?Date.parse(until):null;
  if(busy||loadedService!==service)return;
  if(!selectedService||selectedService.status!=='ACTIVE'||!selectedContract||!actors.length||actors.length>50||
    actors.length!==actorIds.size||!rows.length||
    (scope!=='SERVICE'&&scope!=='SERVICE_RECIPIENT')||(scope==='SERVICE_RECIPIENT'&&!recipient)||
    (untilTime!==null&&(!Number.isFinite(untilTime)||untilTime<=Date.now()))){
   setError('サービス・契約・担当者・対象範囲・業務権限・終了日時を確認してください。');return;
  }
  const selectedScope=scope==='SERVICE_RECIPIENT'?{kind:'SERVICE_RECIPIENT',serviceRecipientId:recipient!.id}:{kind:'SERVICE'};
  const effectiveUntil=untilTime===null?null:new Date(untilTime).toISOString();
  const details=[selectedService.name,contractLabel(selectedContract),...actors.map(actor=>actor.name+'（'+actor.email+'）'),
   scope==='SERVICE_RECIPIENT'?recipient!.name:'サービス全体',
   '終了：'+(untilTime===null?'期限なし':new Date(untilTime).toLocaleString('ja-JP')),
   ...rows.map(r=>labels[r.objectKind]+'：'+r.operations.map(o=>labels[o]).join('・'))];
  if(!window.confirm('次の業務権限を発行しますか？\n'+details.join('\n')))return;
  setBusy(true);setNotice('');setError('');
  const effectiveFrom=new Date().toISOString();
  const commands=actors.flatMap(actor=>rows.map(row=>({actor,row,requestId:id()})));
  const label=(command:typeof commands[number])=>(actors.length>1?command.actor.name+'：':'')+labels[command.row.objectKind];
  let completed=0;
  try{
   for(const {actor,row,requestId} of commands){
    await api('/api/admin/scoped-grants',csrf,{requestId,actorOperatorId:actor.id,serviceId:service,
     contractProfileId:contract,scope:selectedScope,objectKind:row.objectKind,operations:row.operations,
     effectiveFrom,effectiveUntil,reason:'管理画面で明示選択した業務権限の発行'});
    completed++;
   }
   setNotice('業務権限の発行を完了しました（'+rows.map(r=>labels[r.objectKind]).join('・')+'）。');
  }catch{
   const done=commands.slice(0,completed).map(label).join('・')||'なし';
   const pending=commands.slice(completed+1).map(label).join('・')||'なし';
   setError('業務権限の発行を停止しました。完了確認済み：'+done+'。未確定：'+label(commands[completed]!)+'。未実行：'+pending+'。最新の割当一覧を確認してください。自動再実行は行いません。');
  }finally{setScope('');setLoadedService('');setBusy(false);setRevision(n=>n+1);}
 }
 const activeChannel=data.channels.find(c=>c.contractId===contract&&c.enabled);
 return <details className="policy-admin">
  <summary>サービス・担当者・業務権限管理</summary>
  <p>サービス登録と担当者登録は順不同です。登録後、対象の業務権限を割り当ててください。</p>
  {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
  <form onSubmit={submit(()=>setSearch(query))}><label>企業検索（最大200件）<input value={query} onChange={e=>setQuery(e.target.value)}/></label><button className="secondary">検索</button></form>
  <fieldset disabled={busy||loadedService!==service}>
   <label>契約先企業<select aria-label="契約先企業" value={selectedService?.organizationId??organization} onChange={event=>{
    if(service&&!window.confirm('現在の契約サービスを切り替えますか？ 未保存の入力は破棄されます。'))return;
    setOrganization(event.target.value);setService('');setScope('');setNotice('');setError('');
   }}><option value="">選択してください</option>{organizationOptions(data)}</select></label>
   <label>契約サービス<select aria-label="管理対象サービス" value={service} onChange={e=>{
    if(service&&!window.confirm('現在の契約サービスを切り替えますか？ 未保存の入力は破棄されます。'))return;
    setService(e.target.value);setScope('');
   }}><option value="">選択してください</option>{data.services.filter(item=>item.organizationId===(selectedService?.organizationId??organization)).map(s=><option key={s.id} value={s.id}>{s.name}（{s.status==='ACTIVE'?'有効':'停止'}）</option>)}</select></label>
   {onContractChange&&service&&loadedService===service&&effective.length>1&&
    <label>契約版<select value={contract} onChange={event=>{
     if(contract&&!window.confirm('契約版を切り替えますか？ 未保存の入力は破棄されます。'))return;
     implicitContract.current='';onContractChange(event.target.value);setScope('');
    }}><option value="">選択してください</option>{effective.map(item=><option key={item.id} value={item.id}>{contractLabel(item)}</option>)}</select></label>}
   {selectedService&&<p>
    {data.organizations.find(org=>org.id===selectedService.organizationId)?.name??'選択中の契約先企業'}／
    {selectedService.name}（{selectedService.status==='ACTIVE'?'有効':'停止'}）
    {selectedContract&&`／${contractLabel(selectedContract)}`}
   </p>}
   <details><summary>サービス・契約登録</summary>
    <p>既存の契約企業を選択するか、新規契約企業名を入力してください。新規企業はサービスと同時に登録されます。</p>
    <form className="request-portal" onSubmit={submit(f=>{
     const org=value(f,'organizationId'),newOrg=value(f,'newOrganization');
     if((!org&&!newOrg)||(org&&newOrg)){setError('既存契約企業または新規契約企業のどちらか一方をご指定ください。');return;}
     const serviceId=id();
     void send(base+'/service',{serviceId,contractId:id(),organizationId:org||id(),newOrganization:newOrg||null,name:value(f,'name'),pcBasis:helpdeskBasis,reason:'新規サービス・ヘルプデスク初期契約の登録'},'新規サービス・ヘルプデスク初期契約（会社PCの調達・割当は対象外、自己レビュー不可）の登録',()=>{setService(serviceId);setScope('');});
    })}>
     <label>サービス名<input name="name" required maxLength={200}/></label>
     <label>既存契約企業<select name="organizationId"><option value="">選択してください</option>{organizationOptions(data)}</select></label>
     <label>新規契約企業名（既存企業がない場合のみ）<input name="newOrganization" maxLength={200}/></label>
     <p>この登録はヘルプデスク初期契約専用です。会社PCの調達・割当業務が対象外で、自己レビュー不可の承認済み契約に限り使用してください。</p>
     <button>サービス登録</button>
    </form>
    <details><summary>契約企業・提供企業のみ追加（サービス登録なし）</summary>
     <form className="request-portal" onSubmit={submit(f=>void send(base+'/party',{id:id(),name:value(f,'name'),reason:'契約企業・提供企業の新規登録'},'契約当事者の登録'))}>
      <label>新規契約当事者（提供企業または契約企業）<input name="name" required maxLength={200}/></label>
      <button>契約当事者を登録</button>
     </form>
    </details>
   </details>
   {selectedService&&<ContractFolder key={selectedService.id} serviceId={selectedService.id} csrf={csrf}/>}
   <details><summary>社内担当者登録・管理</summary>
    <StaffBulkEntry label="内部担当者" accept={email=>/^[^\s@,;<>]+@atlib\.jp$/u.test(email)}
     readName={email=>data.actors.find(actor=>actor.email.toLowerCase()===email)?.name??
      data.invitations.find(invitation=>invitation.email.toLowerCase()===email)?.name}
     execute={async({email,name})=>{
      if(data.actors.some(actor=>actor.email.toLowerCase()===email&&actor.status==='ACTIVE'))return '既設定';
      if(data.invitations.some(invitation=>invitation.email.toLowerCase()===email))return '確認待ち';
      await api(base+'/invite',csrf,{id:id(),email,name,reason:'管理画面から内部担当者の一括登録'});
      return '確認待ち';
     }} onChanged={()=>{setRevision(value=>value+1);onSetupChange?.();}}/>
    <form className="request-portal" onSubmit={submit(f=>void send(base+'/invite',{id:id(),email:value(f,'email'),name:value(f,'name'),reason:'社内担当者の新規招待'},'社内担当者の招待'))}>
     <label>氏名<input name="name" required maxLength={500}/></label>
     <label>atLIBメール<input type="email" name="email" required/></label>
     <p>招待後24時間以内に本人が内部入口へGoogleログインします。IAP許可は既存の管理手順で個別設定してください。自動メール送信・業務権限付与は行いません。</p>
     <button>招待登録</button>
    </form>
    {data.actors.map(a=><div key={a.id}><strong>{a.name}</strong> / {a.email} / {a.status}{a.id===data.approverId?'（自分・全体管理者）':''}
     {a.canStop&&a.status==='ACTIVE'&&<form onSubmit={submit(()=>void send(base+'/stop',{id:a.id,cancelInvite:false,reason:'管理画面から担当者利用停止'},a.name+'の利用停止'))}><button className="secondary">停止</button></form>}</div>)}
    {data.invitations.map(x=><div key={x.id}>{x.name} / {x.email} / 招待中（期限 {new Date(x.expiresAt).toLocaleString('ja-JP')}）
     <form onSubmit={submit(()=>void send(base+'/stop',{id:x.id,cancelInvite:true,reason:'管理画面から社内招待取消'},x.name+'の招待取消'))}><button className="secondary">取消</button></form></div>)}
   </details>
   <details><summary>サービス対象・業務権限割当て</summary>
    {!service?<p>上の管理対象サービスを選択してください。</p>:<>
     {!contract&&<p role="status">現在有効な契約が一意に確定できません。サービス・契約登録を確認してください。</p>}
     <h3>支援対象企業の追加</h3>
     <form className="request-portal" onSubmit={submit(f=>void send(base+'/recipient',{serviceId:service,organizationId:value(f,'organizationId'),recipientId:id(),reason:'管理画面から支援対象企業追加'},'既存企業を支援対象に追加'))}>
      <label>登録済みの支援対象企業<select name="organizationId" required><option value="">選択してください</option>{organizationOptions(data)}</select></label>
      <button>対象に追加</button>
     </form>
     <p>既に確認済みの企業のみ追加してください。新規会員企業の登録は、対応サービスを選択した業務画面の「会員企業登録・CSV取込」から行います。</p>
     {loadedService===service&&<PersonRecipientPicker key={'person:'+service} serviceId={service} csrf={csrf} busy={busy} send={send}/>}
     {loadedService===service&&contract&&selectedService&&<InitialImportEntry key={service+':'+contract} csrf={csrf} serviceId={service}
      onRegistryChanged={()=>{setRevision(value=>value+1);onSetupChange?.();}}
      contractOrganization={{id:selectedService.organizationId,contractProfileId:contract,
       name:data.organizations.find(org=>org.id===selectedService.organizationId)?.name??'選択した契約先企業'}}/>}
     {loadedService===service&&<ContractRecipientPanel key={service+':'+contract} csrf={csrf} serviceId={service} contractId={contract}
      revision={revision} busy={busy} send={send}/>}
     <h3>担当者の業務権限割当て</h3>
     <p>担当者・対象範囲を選び、必要な業務と操作にチェックを入れて一度に発行できます。</p>
     <form key={service+':'+contract+':'+revision} className="request-portal" onSubmit={submit(f=>void issueSelected(f))}>
      <label><input type="checkbox" checked={multipleActors} onChange={event=>setMultipleActors(event.target.checked)}/>同じ権限を複数の既存内部担当者に設定</label>
      <label>担当者<select aria-label="担当者" key={String(multipleActors)} name="actorId" multiple={multipleActors} required>
       {!multipleActors&&<option value="">選択してください</option>}{actorOptions(data)}</select></label>
      <label>対象範囲<select value={scope} onChange={e=>setScope(e.target.value)} required><option value="">選択してください</option><option value="SERVICE">サービス全体</option><option value="SERVICE_RECIPIENT">指定顧客のみ</option></select></label>
      {scope==='SERVICE_RECIPIENT'&&<label>顧客<select name="recipientId" required><option value="">選択してください</option>{data.recipients.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
      <div className="setup-grant-matrix">
       <table><caption>業務ごとの許可操作</caption><thead><tr><th scope="col">業務</th>{ops.map(op=><th key={op} scope="col">{labels[op]}</th>)}</tr></thead>
        <tbody>{kinds.map(kind=><tr key={kind}><th scope="row">{labels[kind]}</th>{ops.map(op=><td key={op}><input type="checkbox" aria-label={labels[kind]+' '+labels[op]} name={'operations-'+kind} value={op}/></td>)}</tr>)}</tbody>
       </table>
      </div>
      <label>終了日時（空欄は期限なし）<input name="until" type="datetime-local"/></label>
      <p>自己レビュー・自己承認を許可する設定ではありません。</p><button disabled={!contract||!scope}>業務権限を発行</button>
     </form>
     <ContextDialog title="業務権限一覧">
      <p>{selectedService?.name}</p>
      {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
      <fieldset disabled={busy||loadedService!==service}>
       <GrantTable grants={data.grants.filter(g=>g.status==='ACTIVE')} data={data} actorName={actorName} onRevoke={g=>void send('/api/admin/scoped-grants/'+g.id+'/revoke',{requestId:id(),reason:'管理画面から業務権限取消'},actorName(g.actorId)+'の'+labels[g.object]+'（'+g.operations.map(o=>labels[o]).join('・')+'）権限取消')}/>
       <details><summary>取消済みなどの履歴</summary><GrantTable grants={data.grants.filter(g=>g.status!=='ACTIVE')} data={data} actorName={actorName}/></details>
      </fieldset>
     </ContextDialog>
    </>}
   </details>
   <details><summary>顧客からの対応依頼（受付・返信担当者）</summary>
    <p>顧客がポータルから送る対応依頼を受け付ける提供企業（通常はatLIB）と、担当者の参照・作成・返信権限を設定します。社内の業務権限とは別の設定で、ポータルの公開を切り替えるものではありません。</p>
    {!service||!contract?<p>管理対象サービスを選択してください。有効な契約が一意でない場合は設定できません。</p>:<>
     <form className="request-portal" onSubmit={submit(f=>{
      const providerId=activeChannel?.providerId??value(f,'providerId');
      void send(base+'/provider',{serviceId:service,contractId:contract,providerId,actorId:value(f,'actorId'),enabled:value(f,'enabled')==='yes',read:f.has('read'),create:f.has('create'),respond:f.has('respond'),reason:'管理画面から顧客対応依頼の受付・返信担当者設定'},'対応依頼の受付・返信担当者設定');
     })}>
      {activeChannel?<p>登録済みの提供企業：{data.organizations.find(x=>x.id===activeChannel.providerId)?.name??'既存提供企業'}</p>:<label>提供企業（契約企業とは別）<select name="providerId" required><option value="">選択してください</option>{organizationOptions({...data,organizations:data.organizations.filter(o=>o.id!==selectedService?.organizationId)})}</select></label>}
      <label>提供側担当者<select name="actorId" required><option value="">選択してください</option>{actorOptions(data)}</select></label>
      <label>担当者の利用<select name="enabled"><option value="yes">有効</option><option value="no">停止</option></select></label>
      <div><label><input name="read" type="checkbox"/>参照</label><label><input name="create" type="checkbox"/>作成</label><label><input name="respond" type="checkbox"/>返信（参照も必要）</label></div>
      <button>受付・返信担当者を設定</button>
     </form>
     {data.participants.filter(x=>x.contractId===contract&&x.role==='PROVIDER').map(x=><p key={x.actorId}>{actorName(x.actorId)} / {x.enabled?'有効':'停止'} / {x.read?'参照 ':''}{x.create?'作成 ':''}{x.respond?'返信':''}</p>)}
     <p>顧客側担当者は、対応依頼の契約設定後、既存の外部利用者招待から登録してください。</p>
    </>}
   </details>
  </fieldset>
  <button className="secondary" onClick={()=>setRevision(n=>n+1)} disabled={busy}>管理一覧を更新</button>
  <button className="secondary" onClick={()=>window.location.reload()} disabled={busy}>業務画面を更新</button>
 </details>;
}

function ContractFolder({serviceId,csrf}:{serviceId:string;csrf:string}){
 const endpoint=base+'/contract-folder';
 const [stored,setStored]=useState<string|null|undefined>(undefined);
 const [url,setUrl]=useState(''),[reason,setReason]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  let current=true;
  api<{url:string|null}>(endpoint+'?'+new URLSearchParams({serviceId})).then(result=>{
   if(current){setStored(result.url);setUrl(result.url??'');}
  }).catch(()=>{if(current)setError('契約書フォルダを読み込めませんでした。');});
  return()=>{current=false;};
 },[endpoint,serviceId]);
 async function save(next:string|null){
  if(stored===undefined||busy||!reason.trim()||(next!==null&&!isContractFolderUrl(next)))return;
  if(!window.confirm(next===null?'契約書フォルダのリンクを取り消しますか？':'契約書フォルダのリンクを保存しますか？'))return;
  setBusy(true);setError('');
  try{
   await api(endpoint,csrf,{serviceId,url:next,reason});
   const result=await api<{url:string|null}>(endpoint+'?'+new URLSearchParams({serviceId}));
   setStored(result.url);setUrl(result.url??'');setReason('');
  }catch{
   setError('保存結果を確認できません。操作を繰り返す前に、再読み込みして現在のリンクを確認してください。');
   setStored(undefined);
  }finally{setBusy(false);}
 }
 return <details><summary>契約書フォルダ</summary>
  {error&&<p role="alert">{error}</p>}
  {stored&&isContractFolderUrl(stored)&&<a href={stored} target="_blank" rel="noopener noreferrer">契約書フォルダを開く</a>}
  {stored===null&&<p>未設定</p>}
  {stored!==undefined&&<form onSubmit={event=>{event.preventDefault();void save(url.trim());}}>
   <label>共有用HTTPSリンク<input type="url" value={url} maxLength={2048} onChange={event=>setUrl(event.target.value)}/></label>
   <label>設定理由<input required value={reason} maxLength={1000} onChange={event=>setReason(event.target.value)}/></label>
   <button disabled={busy||!reason.trim()||!isContractFolderUrl(url)}>リンクを保存</button>
   {stored&&<button type="button" disabled={busy||!reason.trim()} onClick={()=>void save(null)}>リンクを取り消す</button>}
  </form>}
 </details>;
}

function PersonRecipientPicker({serviceId,csrf,busy,send}:{
 serviceId:string;csrf:string;busy:boolean;
 send:(path:string,body:unknown,description:string,after?:()=>void)=>Promise<void>;
}){
 const [query,setQuery]=useState(''),[candidates,setCandidates]=useState<{id:string;name:string}[]>([]);
 const [choice,setChoice]=useState(''),[loading,setLoading]=useState(false),[message,setMessage]=useState('');
 return <details>
  <summary>既存の個人をサービス利用対象に追加</summary>
  <form onSubmit={async e=>{
   e.preventDefault();if(loading||busy)return;
   setChoice('');setCandidates([]);setMessage('');setLoading(true);
   try{
    const people=await api<{id:string;name:string}[]>(base+'/person-recipient/search',csrf,{serviceId,query});
    setCandidates(people);if(!people.length)setMessage('一致する有効な個人がいません。');
   }catch{setMessage('個人を検索できませんでした。');}
   finally{setLoading(false);}
  }}>
   <label>対象者名<input required maxLength={100} value={query} onChange={e=>{setQuery(e.target.value);setCandidates([]);setChoice('');}}/></label>
   <button type="submit" disabled={busy||loading}>既存Registryを検索</button>
  </form>
  {message&&<p role="status">{message}</p>}
  {candidates.length>0&&<form onSubmit={e=>{
   e.preventDefault();
   const selected=candidates.find(person=>person.id===choice);
   if(selected)void send(base+'/person-recipient',{serviceId,personId:selected.id,recipientId:id(),reason:'管理画面から本人を利用対象として追加'},
    selected.name+'をサービス利用対象に追加',()=>{setChoice('');setCandidates([]);setQuery('');});
  }}>
   <label>既存の個人<select required value={choice} onChange={e=>setChoice(e.target.value)}>
    <option value="">選択してください</option>{candidates.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
   </select></label>
   <button type="submit" disabled={busy||loading||!choice}>選択した個人を追加</button>
  </form>}
 </details>;
}

function ContractRecipientPanel({csrf,serviceId,contractId,revision,busy,send}:{
 csrf:string;serviceId:string;contractId:string;revision:number;busy:boolean;
 send:(path:string,body:unknown,description:string)=>Promise<void>;
}){
 const [result,setResult]=useState<{contractId:string;revision:number;rows:ContractRecipientOverview[]}|null>(null);
 const [error,setError]=useState(false);
 const [selected,setSelected]=useState<string[]>([]);
 const [detail,setDetail]=useState<string|null>(null);
 const rows=result?.contractId===contractId&&result.revision===revision?result.rows:undefined;
 useEffect(()=>{
  if(!contractId)return;
  let live=true;
  setError(false);setSelected([]);
  const query=new URLSearchParams({serviceId,contractId});
  void api<ContractRecipientOverview[]>(base+'/contract-recipients?'+query).then(list=>{
   if(live)setResult({contractId,revision,rows:list});
  }).catch(()=>{if(live){setError(true);setResult(null);}});
  return ()=>{live=false;};
 },[serviceId,contractId,revision]);
 const statuses:Record<ContractRecipientOverview['status'],string>={
  UNBOUND:'契約への登録待ち',PENDING:'開始待ち',EFFECTIVE:'有効',EXPIRED:'失効',REVOKED:'取消済み'
 };
 return <details><summary>契約サービス利用者</summary>
  <p>既存の利用対象から選択して、契約版との関係を確定します。ポータル利用資格は別途設定してください。</p>
  {!contractId&&<p>有効な契約版を選択してください。</p>}
  {contractId&&(error?<p role="alert">契約別の利用対象を取得できませんでした。</p>:!rows?<p>利用対象を取得しています。</p>:
   <form className="request-portal" onSubmit={event=>{
    event.preventDefault();
    const chosen=rows.filter(r=>selected.includes(r.recipientId)&&(r.status==='UNBOUND'||r.status==='REVOKED'));
    const reason=value(new FormData(event.currentTarget),'bindingReason');
    if(busy||!chosen.length||chosen.length>200||!reason)return;
    void send(base+'/contract-recipients/bind',{serviceId,contractId,reason,
     bindings:chosen.map(r=>({bindingId:id(),recipientId:r.recipientId}))},chosen.length+'件の利用対象の確定');
   }}>
    {rows.length===0&&<p>登録済みのサービス利用対象がありません。</p>}
    <ul>{rows.map(row=><li key={row.recipientId}>
     <label><input type="checkbox" checked={selected.includes(row.recipientId)}
      disabled={busy||!['UNBOUND','REVOKED'].includes(row.status)}
      onChange={event=>{const checked=event.target.checked;setSelected(previous=>checked?
       [...previous,row.recipientId]:previous.filter(id=>id!==row.recipientId));}}/>
      {row.name}（{row.kind==='PERSON'?'個人':'企業'}・{statuses[row.status]}）</label>
     {row.bindingId&&(row.status==='PENDING'||row.status==='EFFECTIVE')&&<button type="button" disabled={busy}
      onClick={()=>void send(base+'/contract-recipients/revoke',{serviceId,contractId,bindingId:row.bindingId,
       reason:'管理画面で契約別利用対象を取消'},row.name+'の契約別利用対象の取消')}>取消</button>}
     {row.status==='EFFECTIVE'&&<button type="button" disabled={busy} onClick={()=>{
      if(detail&&detail!==row.recipientId&&!window.confirm('表示対象を変更しますか？未送信の入力は破棄されます。'))return;
      setDetail(row.recipientId);
     }}>{row.name}の担当者・連絡先・業務アカウント</button>}
    </li>)}</ul>
    <label>確定理由<input name="bindingReason" maxLength={1000} required/></label>
    <button disabled={busy||!selected.length||selected.length>200}>選択した利用対象を一括確定</button>
   </form>)}
  {detail&&rows?.some(row=>row.recipientId===detail&&row.status==='EFFECTIVE')&&
   <BusinessAccountManagement key={detail} csrf={csrf} disabled={busy}
    scope={{serviceId,contractProfileId:contractId,serviceRecipientId:detail}}/>}
  {rows?.filter(row=>row.recipientId===detail&&row.status==='EFFECTIVE'&&row.kind==='ORGANIZATION').map(row=>
   <ContactManagement key={row.recipientId} csrf={csrf} disabled={busy}
    scope={{serviceId,recipientId:row.recipientId,name:row.name}}/>)}
 </details>;
}

function GrantTable({grants,data,actorName,onRevoke}:{grants:SetupOverview['grants'];data:SetupOverview;actorName:(id:string)=>string;onRevoke?:(grant:SetupOverview['grants'][number])=>void}){
 if(!grants.length)return <p>該当する業務権限はありません。</p>;
 return <div className="setup-grant-matrix"><table><thead><tr><th>担当者</th><th>対象範囲</th><th>業務・権限</th><th>状態・期限</th>{onRevoke&&<th>操作</th>}</tr></thead><tbody>{grants.map(g=>{
  const now=Date.now();
  const status=g.status==='REVOKED'?'取消済み':g.status==='ACTIVE'?(g.effectiveUntil&&Date.parse(g.effectiveUntil)<=now?'期限切れ':Date.parse(g.effectiveFrom)>now?'開始予定':'有効'):g.status;
  const contract=data.contracts.find(c=>c.id===g.contractId);
  return <tr key={g.id}><td>{actorName(g.actorId)}</td><td>{labels[g.scope]}{g.recipientId?' / '+(data.recipients.find(r=>r.id===g.recipientId)?.name??'既存対象'):''}</td>
   <td>{labels[g.object]}<br/>{g.operations.map(o=>labels[o]).join('・')}</td><td>{status}<br/>{g.effectiveUntil?new Date(g.effectiveUntil).toLocaleString('ja-JP'):'期限なし'}{status==='開始予定'&&<><br/>{new Date(g.effectiveFrom).toLocaleString('ja-JP')} 開始</>}{contract&&!contract.effective&&<><br/>現行契約外</>}</td>
   {onRevoke&&<td><button type="button" className="secondary" aria-label={actorName(g.actorId)+'の'+labels[g.object]+'権限を取消'} onClick={()=>onRevoke(g)}>取消</button></td>}</tr>;
 })}</tbody></table></div>;
}
