import {useEffect,useState,type FormEvent} from 'react';
import {api,ApiError} from './api.js';
import type {SetupOverview} from '../server/persistence/operational-setup.js';

const base='/api/admin/operational-setup';
const ops=['READ','CREATE','UPDATE','REVIEW','APPROVE'] as const;
const labels:Record<string,string>={READ:'参照',CREATE:'登録',UPDATE:'更新',REVIEW:'確認',APPROVE:'承認',SUPPORT:'問い合わせ・対応',REGISTRY:'顧客情報',PROCEDURE:'手順書',KNOWLEDGE:'ナレッジ',SERVICE:'サービス全体',SERVICE_RECIPIENT:'指定顧客',WORK:'指定案件'};
// The existing service initializer creates only the fixed helpdesk contract
// profile. Keep the profile explicit; never use it as a default for other contracts.
const helpdeskBasis='ヘルプデスク初期契約プロファイル（会社PCの調達・割当業務は対象外）の登録時確認';
const id=()=>crypto.randomUUID();
function value(f:FormData,k:string){return String(f.get(k)??'').trim();}
function reason(){return <label>設定理由（承認済みの契約・担当範囲）<input name="reason" required maxLength={1000}/></label>;}
function organizationOptions(data:SetupOverview){return data.organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>);}
function actorOptions(data:SetupOverview){return data.actors.filter(a=>a.status==='ACTIVE').map(a=><option key={a.id} value={a.id}>{a.name}（{a.email}）{a.id===data.approverId?' / 自分':''}</option>);}
export function OperationalSetupUI({csrf}:{csrf:string}){
 const [data,setData]=useState<SetupOverview|null>(null),[service,setService]=useState(''),[contract,setContract]=useState('');
 const [loadedService,setLoadedService]=useState(''),[query,setQuery]=useState(''),[search,setSearch]=useState(''),[scope,setScope]=useState(''),[busy,setBusy]=useState(false);
 const [notice,setNotice]=useState(''),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 useEffect(()=>{
  let live=true;
  const params=new URLSearchParams({organizationQuery:search});if(service)params.set('serviceId',service);
  void api<SetupOverview>(base+'?'+params).then(result=>{
   if(live){setData(result);setLoadedService(service);setContract(c=>result.contracts.some(x=>x.id===c&&x.effective)?c:'');}
  }).catch(e=>{if(live){setData(null);if(!(e instanceof ApiError&&e.status===403))setError('運用設定を取得できませんでした。');}});
  return ()=>{live=false;};
 },[csrf,service,search,revision]);
 async function send(path:string,body:unknown,description:string,after?:()=>void){
  if(busy||!window.confirm(description+'を実行しますか？'))return;
  setBusy(true);setError('');setNotice('');
  try{await api(path,csrf,body);setNotice(description+'を完了しました。');after?.();}
  catch(e){setError(e instanceof ApiError?e.message:'実行結果を確認できませんでした。自動再実行せず、最新情報を確認してください。');}
  finally{setBusy(false);setRevision(n=>n+1);}
 }
 function submit(handler:(f:FormData)=>void){return (e:FormEvent<HTMLFormElement>)=>{e.preventDefault();if(!busy)handler(new FormData(e.currentTarget));};}
 if(!data)return null;
 const effective=data.contracts.filter(c=>c.effective);
 const actorName=(actor:string)=>data.actors.find(a=>a.id===actor)?.name??'外部または登録停止済みの担当者';
 const activeChannel=data.channels.find(c=>c.contractId===contract&&c.enabled);
 return <details className="policy-admin">
  <summary>サービス・担当者・業務権限管理</summary>
  <p>サービス登録と担当者登録は順不同です。登録後、対象の業務権限を割り当ててください。</p>
  {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
  <form onSubmit={submit(()=>setSearch(query))}><label>企業検索（最大200件）<input value={query} onChange={e=>setQuery(e.target.value)}/></label><button className="secondary">検索</button></form>
  <fieldset disabled={busy||loadedService!==service}>
   <details><summary>サービス・契約登録</summary>
    <p>既存の契約企業を選択するか、新規契約企業名を入力してください。新規企業はサービスと同時に登録されます。</p>
    <form className="request-portal" onSubmit={submit(f=>{
     const org=value(f,'organizationId'),newOrg=value(f,'newOrganization');
     if((!org&&!newOrg)||(org&&newOrg)){setError('既存契約企業または新規契約企業のどちらか一方をご指定ください。');return;}
     const serviceId=id();
     void send(base+'/service',{serviceId,contractId:id(),organizationId:org||id(),newOrganization:newOrg||null,name:value(f,'name'),pcBasis:helpdeskBasis,reason:'新規サービス・ヘルプデスク初期契約の登録'},'新規サービス・ヘルプデスク初期契約（会社PCの調達・割当は対象外、自己レビュー不可）の登録',()=>setService(serviceId));
    })}>
     <label>サービス名<input name="name" required maxLength={200}/></label>
     <label>既存契約企業<select name="organizationId"><option value="">選択してください</option>{organizationOptions(data)}</select></label>
     <label>新規契約企業名（既存企業がない場合のみ）<input name="newOrganization" maxLength={200}/></label>
     <p>この登録はヘルプデスク初期契約専用です。会社PCの調達・割当業務が対象外で、自己レビュー不可の承認済み契約に限り使用してください。</p>
     <button>サービス登録</button>
    </form>
    <label>既存サービス<select aria-label="管理対象サービス" value={service} onChange={e=>{setService(e.target.value);setContract('');}}><option value="">選択してください</option>{data.services.map(s=><option key={s.id} value={s.id}>{s.name}（{s.status}）</option>)}</select></label>
    <details><summary>契約企業・提供企業のみ追加（サービス登録なし）</summary>
     <form className="request-portal" onSubmit={submit(f=>void send(base+'/party',{id:id(),name:value(f,'name'),reason:'契約企業・提供企業の新規登録'},'契約当事者の登録'))}>
      <label>新規契約当事者（提供企業または契約企業）<input name="name" required maxLength={200}/></label>
      <button>契約当事者を登録</button>
     </form>
    </details>
   </details>
   <details><summary>社内担当者登録・管理</summary>
    <form className="request-portal" onSubmit={submit(f=>void send(base+'/invite',{id:id(),email:value(f,'email'),name:value(f,'name'),reason:'社内担当者の新規招待'},'社内担当者の招待'))}>
     <label>氏名<input name="name" required maxLength={500}/></label>
     <label>atLIBメール<input type="email" name="email" required/></label>
     <p>招待後24時間以内に本人が内部入口へGoogleログインします。IAP許可は既存の管理手順で個別設定してください。自動メール送信・業務権限付与は行いません。</p>
     <button>招待登録</button>
    </form>
    {data.actors.map(a=><div key={a.id}><strong>{a.name}</strong> / {a.email} / {a.status}{a.id===data.approverId?'（自分・全体管理者）':''}
     {a.canStop&&a.status==='ACTIVE'&&<form onSubmit={submit(f=>void send(base+'/stop',{id:a.id,cancelInvite:false,reason:value(f,'reason')},a.name+'の利用停止'))}>{reason()}<button className="secondary">停止</button></form>}</div>)}
    {data.invitations.map(x=><div key={x.id}>{x.name} / {x.email} / 招待中（期限 {new Date(x.expiresAt).toLocaleString('ja-JP')}）
     <form onSubmit={submit(f=>void send(base+'/stop',{id:x.id,cancelInvite:true,reason:value(f,'reason')},'招待の取消'))}>{reason()}<button className="secondary">取消</button></form></div>)}
   </details>
   <details><summary>サービス対象・業務権限割当て</summary>
    {!service?<p>サービス・契約登録から管理対象サービスを選択してください。</p>:<>
     <label>有効契約<select value={contract} onChange={e=>setContract(e.target.value)}><option value="">選択してください</option>{effective.map(c=><option key={c.id} value={c.id}>契約 v{c.version}（{new Date(c.effectiveFrom).toLocaleDateString('ja-JP')}～）</option>)}</select></label>
     <form className="request-portal" onSubmit={submit(f=>void send(base+'/recipient',{serviceId:service,organizationId:value(f,'organizationId'),recipientId:id(),reason:value(f,'reason')},'既存企業を支援対象に追加'))}>
      <label>登録済みの支援対象企業<select name="organizationId" required><option value="">選択してください</option>{organizationOptions(data)}</select></label>
      {reason()}<button>対象に追加</button>
     </form>
     <p>未登録の会員企業は、既存の企業取込・確認機能で登録してください。</p>
     <form className="request-portal" onSubmit={submit(f=>{
      const operations=f.getAll('operations').map(String);
      if(!contract||!operations.length){setError('有効契約と業務操作を選択してください。');return;}
      const until=value(f,'until');
      const body={requestId:id(),actorOperatorId:value(f,'actorId'),serviceId:service,contractProfileId:contract,
       scope:scope==='SERVICE_RECIPIENT'?{kind:scope,serviceRecipientId:value(f,'recipientId')}:{kind:'SERVICE'},
       objectKind:value(f,'objectKind'),operations,effectiveFrom:new Date().toISOString(),effectiveUntil:until?new Date(until).toISOString():null,reason:value(f,'reason')};
      void send('/api/admin/scoped-grants',body,'選択した業務権限の発行');
     })}>
      <label>担当者<select name="actorId" required><option value="">選択してください</option>{actorOptions(data)}</select></label>
      <label>対象範囲<select value={scope} onChange={e=>setScope(e.target.value)} required><option value="">選択してください</option><option value="SERVICE">サービス全体</option><option value="SERVICE_RECIPIENT">指定顧客のみ</option></select></label>
      {scope==='SERVICE_RECIPIENT'&&<label>顧客<select name="recipientId" required><option value="">選択してください</option>{data.recipients.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
      <label>業務<select name="objectKind" required><option value="">選択してください</option>{['SUPPORT','REGISTRY','PROCEDURE','KNOWLEDGE'].map(x=><option key={x} value={x}>{labels[x]}</option>)}</select></label>
      <div>許可する操作（明示選択）{ops.map(x=><label key={x}><input type="checkbox" name="operations" value={x}/>{labels[x]}</label>)}</div>
      <label>終了日時（空欄は期限なし）<input name="until" type="datetime-local"/></label>
      {reason()}<p>自己レビュー・自己承認を許可する設定ではありません。</p><button disabled={!contract||!scope}>業務権限を発行</button>
     </form>
     {data.grants.map(g=><div key={g.id}><strong>{actorName(g.actorId)}</strong> / {labels[g.object]} / {labels[g.scope]}{g.recipientId?' / '+(data.recipients.find(r=>r.id===g.recipientId)?.name??'既存対象'):''} / {g.operations.map(o=>labels[o]).join('・')} / {g.status} / {g.effectiveUntil?new Date(g.effectiveUntil).toLocaleString('ja-JP'):'期限なし'}
      {g.status==='ACTIVE'&&<form onSubmit={submit(f=>void send('/api/admin/scoped-grants/'+g.id+'/revoke',{requestId:id(),reason:value(f,'reason')},'業務権限の取消'))}>{reason()}<button className="secondary">取消</button></form>}</div>)}
    </>}
   </details>
   <details><summary>対応依頼の提供側設定</summary>
    {!service||!contract?<p>先に管理対象サービスと有効契約を選択してください。</p>:<>
     <form className="request-portal" onSubmit={submit(f=>{
      const providerId=activeChannel?.providerId??value(f,'providerId');
      void send(base+'/provider',{serviceId:service,contractId:contract,providerId,actorId:value(f,'actorId'),enabled:value(f,'enabled')==='yes',read:f.has('read'),create:f.has('create'),respond:f.has('respond'),reason:value(f,'reason')},'対応依頼の提供側権限設定');
     })}>
      {activeChannel?<p>登録済みの提供企業：{data.organizations.find(x=>x.id===activeChannel.providerId)?.name??'既存提供企業'}</p>:<label>提供企業<select name="providerId" required><option value="">選択してください</option>{organizationOptions(data)}</select></label>}
      <label>提供側担当者<select name="actorId" required><option value="">選択してください</option>{actorOptions(data)}</select></label>
      <label>利用<select name="enabled"><option value="yes">有効</option><option value="no">停止</option></select></label>
      <div><label><input name="read" type="checkbox"/>参照</label><label><input name="create" type="checkbox"/>作成</label><label><input name="respond" type="checkbox"/>応答</label></div>
      {reason()}<button>提供側権限設定</button>
     </form>
     {data.participants.filter(x=>x.contractId===contract&&x.role==='PROVIDER').map(x=><p key={x.actorId}>{actorName(x.actorId)} / {x.enabled?'有効':'停止'} / {x.read?'参照 ':''}{x.create?'作成 ':''}{x.respond?'応答':''}</p>)}
     <p>顧客側担当者は、対応依頼の契約設定後、既存の外部利用者招待から登録してください。</p>
    </>}
   </details>
  </fieldset>
  <button className="secondary" onClick={()=>setRevision(n=>n+1)} disabled={busy}>管理一覧を更新</button>
  <button className="secondary" onClick={()=>window.location.reload()} disabled={busy}>業務画面を更新</button>
 </details>;
}
