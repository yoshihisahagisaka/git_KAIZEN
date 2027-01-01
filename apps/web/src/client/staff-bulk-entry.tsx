import {useState} from 'react';
import {excelPasteToCsv,parseCsv} from '../../../../packages/application/src/initial-import-csv.js';
import {ApiError} from './api.js';

export type StaffEntry={email:string;name:string;canCreate:boolean;canRespond:boolean};
type Status='未実行'|'入力を確認'|'既設定'|'登録済み'|'確認待ち'|'拒否'|'結果不明';
type Row=StaffEntry&{index:number;status:Status};
const header=['氏名','メールアドレス'];

export function StaffBulkEntry({label,accept,execute,readName,onChanged,partnerPermissions=false}:{
 label:string;accept:(email:string)=>boolean;
 execute:(row:StaffEntry)=>Promise<'登録済み'|'既設定'|'確認待ち'|'結果不明'>;
 readName?:(email:string)=>string|undefined;
 onChanged:()=>void;
 partnerPermissions?:boolean;
}){
 const [input,setInput]=useState(''),[format,setFormat]=useState<'email'|'header'|'tsv'>('email');
 const [rows,setRows]=useState<Row[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const locked=rows.some(row=>row.status!=='未実行'&&row.status!=='入力を確認');
 function preview(){
  let entries:string[][];
  if(format==='email')entries=input.split(/[,\r\n\t]+/u).map(value=>value.trim()).filter(Boolean).map(value=>['',value]);
  else{
   const value=excelPasteToCsv(format==='header'?input:header.join('\t')+'\n'+input,header);
   if(!value.ok){setRows([]);setError('貼り付けの列・ヘッダー・形式を確認してください。');return;}
   const parsed=parseCsv(value.csv);
   if(typeof parsed==='string'){setRows([]);setError('貼り付け内容を確認してください。');return;}
   entries=parsed.slice(1);
  }
  if(entries.length<1||entries.length>50){setRows([]);setError('一度に1〜50名を指定してください。');return;}
  const emails=entries.map(entry=>entry[1]!.trim().toLowerCase());
  setError('');
  setRows(entries.map(([rawName],index)=>{
   const email=emails[index]!,name=rawName!.trim()||readName?.(email)||'';
   return {index,email,name,canCreate:false,canRespond:false,status:accept(email)&&emails.indexOf(email)===index&&emails.lastIndexOf(email)===index
    ?'未実行':'入力を確認'};
  }));
 }
 async function run(){
  const pending=rows.filter(row=>row.status==='未実行');
  if(busy||!pending.length||rows.some(row=>row.status==='入力を確認'||(row.status==='未実行'&&!row.name.trim())))return;
  if(!window.confirm(locked?'停止行を最新の登録状態で確認済みの場合にだけ、未実行行を再開します。続行しますか？':
   `${label}を${pending.length}名分、確認済みの順で1件ずつ実行しますか？`))return;
  setBusy(true);setError('');
  try{
   for(const row of pending){
    let status:Status;
    try{status=await execute({email:row.email,name:row.name.trim(),canCreate:row.canCreate,canRespond:row.canRespond});}
    catch(error){status=error instanceof ApiError&&error.status>=400&&error.status<500?'拒否':'結果不明';}
    setRows(value=>value.map(item=>item.index===row.index?{...item,status}:item));
    if(status==='拒否'||status==='結果不明'){
     setError('後続の操作を停止しました。最新の登録状態から結果を照合してください。');
     break;
    }
   }
  }finally{setBusy(false);onChanged();}
 }
 return <details><summary>{label}を一括入力</summary>
  <label>入力方式<select value={format} disabled={busy||locked} onChange={event=>{
   setFormat(event.target.value as typeof format);setRows([]);setError('');
  }}><option value="email">メールアドレスのみ</option><option value="header">氏名・メール（ヘッダーあり）</option>
   <option value="tsv">氏名・メール（ヘッダーなし）</option></select></label>
  <label>担当者リスト<textarea value={input} disabled={busy||locked} maxLength={65536}
   onChange={event=>{setInput(event.target.value);setRows([]);setError('');}}/></label>
  <button type="button" disabled={busy||locked||!input.trim()} onClick={preview}>実行前に確認</button>
  {error&&<p role="alert">{error}</p>}
  {partnerPermissions&&<p>外部担当者の閲覧は必須です。作成・返信は必要な行だけ指定してください。</p>}
  {!!rows.length&&<div style={{overflowX:'auto'}}><table><thead><tr><th>メール</th><th>氏名</th>
   {partnerPermissions&&<th>個別権限</th>}<th>状態</th></tr></thead>
   <tbody>{rows.map(row=><tr key={row.index}><td>{row.email}</td><td>
    <input aria-label={`${row.email}の氏名`} value={row.name} maxLength={500} disabled={busy||locked}
     onChange={event=>setRows(value=>value.map(item=>item.index===row.index?{...item,name:event.target.value}:item))}/>
   </td>{partnerPermissions&&<td>{(['canCreate','canRespond'] as const).map(key=><label key={key}>
    <input type="checkbox" checked={row[key]} disabled={busy||row.status!=='未実行'}
     onChange={event=>setRows(value=>value.map(item=>item.index===row.index?{...item,[key]:event.target.checked}:item))}/>
    {key==='canCreate'?'作成':'返信'}</label>)}</td>}<td>{row.status}</td></tr>)}</tbody></table></div>}
  {!!rows.length&&<button type="button" onClick={()=>void run()} disabled={busy||
   !rows.some(row=>row.status==='未実行')||
   rows.some(row=>row.status==='入力を確認'||(row.status==='未実行'&&!row.name.trim()))}>
   {locked?'照合後に未実行行だけ再開':'確認した担当者を登録'}</button>}
 </details>;
}
