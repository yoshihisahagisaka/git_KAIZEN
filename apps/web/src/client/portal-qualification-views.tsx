import {useEffect,useState,type FormEvent} from 'react';
import {api} from './api.js';

type Person={identityId:string;displayName:string;email:string;identityState:string};
type Permissions={read:boolean;create:boolean;respond:boolean};
export type QualificationRow=Person&{
 serviceId:string;serviceName:string;contractProfileId:string;contractPartnerName:string;
 contractVersion:number|null;role:'CONTRACT_PARTNER'|'RECIPIENT';recipientId:string|null;
 recipientName:string|null;bindingId:string|null;qualificationId:string|null;
 assigned:Permissions;effective:Permissions;qualificationState:string;effectiveUntil:string|null;
};
type Page<T>={items:T[];nextCursor:string|null};
const states:Record<string,string>={ACTIVE:'有効',EFFECTIVE:'有効',INVITED:'招待中',
 EXPIRED:'期限切れ',REVOKED:'停止済み',INACTIVE:'無効'};
const roles={CONTRACT_PARTNER:'契約先側',RECIPIENT:'利用対象側'};
const operations=[['read','閲覧'],['create','作成'],['respond','返信']] as const;

function usePage<T>(url:string){
 const [result,setResult]=useState<{url:string;page:Page<T>|null}|null>(null);
 useEffect(()=>{
  setResult(null);
  if(!url)return;
  let current=true;
  api<Page<T>>(url).then(page=>{if(current)setResult({url,page});})
   .catch(()=>{if(current)setResult({url,page:null});});
  return()=>{current=false;};
 },[url]);
 return url&&result?.url===url?result:undefined;
}

export function PortalQualificationViews({context,targets,revision,onManageRecipient,onManagePartner}:{
 context:{service_id:string;contract_profile_id:string;service_name:string;partner_name:string}|undefined;
 revision:number;onManageRecipient:(row:QualificationRow)=>void;
 onManagePartner:(row:QualificationRow)=>void;
 targets:{recipientId:string;name:string}[];
}){
 const [mode,setMode]=useState<'contract'|'person'>('contract');
 const [identity,setIdentity]=useState<Person|null>(null);
 const [draft,setDraft]=useState(''),[peopleQuery,setPeopleQuery]=useState('');
 const [peopleCursor,setPeopleCursor]=useState('');
 const [query,setQuery]=useState(''),[role,setRole]=useState('ALL'),[status,setStatus]=useState('ALL');
 const [recipient,setRecipient]=useState('');
 const [cursors,setCursors]=useState<string[]>(['']);
 const [limit,setLimit]=useState('25');
 function resetPage(){setCursors(['']);}
 function selectPerson(person:Person){setIdentity(person);setMode('person');setQuery('');setRole('ALL');setStatus('ALL');resetPage();}
 const peoplePath=mode==='person'&&!identity&&peopleQuery
  ?'/api/admin/portal-qualification-people?'+new URLSearchParams({
   query:peopleQuery,...(peopleCursor?{cursor:peopleCursor}:{}),
  }):'';
 const people=usePage<Person>(peoplePath);
 const filter=new URLSearchParams({mode,role,status,query,limit});
 const cursor=cursors.at(-1);
 if(cursor)filter.set('cursor',cursor);
 if(mode==='person'&&identity)filter.set('identityId',identity.identityId);
 if(mode==='contract'&&context){
  filter.set('serviceId',context.service_id);filter.set('contractProfileId',context.contract_profile_id);
  if(recipient)filter.set('recipientId',recipient);
 }
 const path=filter.has('identityId')||filter.has('serviceId')
  ?'/api/admin/portal-qualification-views?'+filter+'#'+revision:'';
 const result=usePage<QualificationRow>(path);
 function searchPeople(event:FormEvent<HTMLFormElement>){
  event.preventDefault();setIdentity(null);setPeopleCursor('');setPeopleQuery(draft.trim());
 }
 return <section aria-label="利用資格の一覧">
  <p>現在管理可能な契約の利用資格を表示します。</p>
  <button type="button" aria-pressed={mode==='contract'} onClick={()=>{
   setMode('contract');setIdentity(null);setQuery('');setRole('ALL');setStatus('ALL');resetPage();
  }}>サービス・契約別</button>
  <button type="button" aria-pressed={mode==='person'} onClick={()=>{
   setMode('person');setQuery('');setRole('ALL');setStatus('ALL');resetPage();
  }}>利用者別</button>
  {mode==='person'&&<>
   <form onSubmit={searchPeople}><label>利用者の氏名・メール<input maxLength={200} value={draft}
    onChange={event=>{setDraft(event.target.value);setPeopleQuery('');setPeopleCursor('');setIdentity(null);}}/></label>
    <button disabled={!draft.trim()}>利用者を検索</button></form>
   {people&&(!people.page?<p role="alert">利用者を検索できませんでした。</p>:<>
    {people.page.items.length===0&&<p>該当する利用者はいません。</p>}
    <ul>{people.page.items.map(person=><li key={person.identityId}>
     <button type="button" onClick={()=>selectPerson(person)}>{person.displayName}（{person.email}）</button>
    </li>)}</ul>
    {people.page.nextCursor&&<button type="button" onClick={()=>setPeopleCursor(people.page!.nextCursor!)}>次の利用者</button>}
   </>)}
   {identity&&<p>{identity.displayName}（{identity.email}）／認証：{states[identity.identityState]??identity.identityState}</p>}
  </>}
  {path&&<>
   <label>資格一覧の氏名・メール<input value={query} maxLength={200} onChange={event=>{setQuery(event.target.value);resetPage();}}/></label>
   <label>資格の立場<select value={role} onChange={event=>{setRole(event.target.value);resetPage();}}>
    <option value="ALL">すべて</option><option value="CONTRACT_PARTNER">契約先側</option><option value="RECIPIENT">利用対象側</option>
   </select></label>
   <label>資格の状態<select value={status} onChange={event=>{setStatus(event.target.value);resetPage();}}>
    <option value="ALL">すべて</option>{['EFFECTIVE','INACTIVE','EXPIRED','REVOKED'].map(state=><option key={state} value={state}>{states[state]}</option>)}
   </select></label>
   {mode==='contract'&&<label>利用対象で絞り込む<select value={recipient}
     onChange={event=>{setRecipient(event.target.value);resetPage();}}>
    <option value="">すべて</option>{[...new Map(targets.map(row=>[row.recipientId,row.name]))].map(([id,name])=>
     <option key={id} value={id}>{name}</option>)}
   </select></label>}
   <label>表示件数<select value={limit} onChange={event=>{setLimit(event.target.value);resetPage();}}>
    <option value="25">25件</option><option value="50">50件</option>
   </select></label>
   {!result?<p role="status">利用資格を読み込んでいます。</p>:!result.page?
    <p role="alert">利用資格を表示できません。契約と閲覧権限を確認してください。</p>:<>
     <p role="status">{cursors.length}ページ目・{result.page.items.length}件</p>
     {result.page.items.length===0?<p>該当する利用資格はありません。</p>:
      <div style={{overflowX:'auto'}}><table><thead><tr><th>利用者</th><th>契約サービス・契約先</th><th>立場</th><th>利用対象</th>
       {operations.map(([key,label])=><th key={key}>{label}</th>)}<th>資格状態</th><th>期限</th><th>操作</th></tr></thead>
       <tbody>{result.page.items.map(row=><tr key={[row.identityId,row.serviceId,row.contractProfileId,row.role,row.qualificationId].join(':')}>
        <td><button type="button" onClick={()=>selectPerson(row)}>{row.displayName}</button><br/>{row.email}<br/>認証：{states[row.identityState]??row.identityState}</td>
        <td>{row.serviceName}／{row.contractPartnerName}{row.contractVersion!=null&&`／契約 v${row.contractVersion}`}</td>
        <td>{roles[row.role]}</td><td>{row.role==='CONTRACT_PARTNER'?'対象指定なし':row.recipientName??'名称を取得できません'}</td>
        {operations.map(([key])=><td key={key}>{row.effective[key]?'可':row.assigned[key]?'割当あり・実効不可':'未割当'}</td>)}
        <td>{states[row.qualificationState]??row.qualificationState}</td>
        <td>{row.effectiveUntil?new Date(row.effectiveUntil).toLocaleString('ja-JP'):row.role==='RECIPIENT'?'期限なし':'未記録'}</td>
        <td>{row.role==='RECIPIENT'&&row.qualificationState!=='REVOKED'&&row.qualificationId&&
         <button type="button" onClick={()=>onManageRecipient(row)}>停止対象を確認</button>}
         {row.role==='CONTRACT_PARTNER'&&row.identityState==='ACTIVE'&&
          <button type="button" onClick={()=>onManagePartner(row)}>契約先側の権限を設定</button>}</td>
       </tr>)}</tbody></table></div>}
     {cursors.length>1&&<button type="button" onClick={()=>setCursors(value=>value.slice(0,-1))}>前のページ</button>}
     {result.page.nextCursor&&<button type="button" onClick={()=>setCursors(value=>[...value,result.page!.nextCursor!])}>次のページ</button>}
    </>}
  </>}
 </section>;
}
