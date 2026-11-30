import type {SupportIntakeMetadata,SupportIntakeChannel,SupportIntakeCategory} from '../../../../packages/domain/src/support.js';
import type {CtiReceptionHint} from '../../../../packages/domain/src/cti-reception.js';
export function initialIntakeMetadata(cti:CtiReceptionHint|null,web:boolean):SupportIntakeMetadata{
 return web?{channel:'WEB',callerPhone:null,category:null}:cti
  ?{channel:'PHONE',callerPhone:cti.kind==='NUMBER'?cti.phone:null,category:null}
  :{channel:'UNKNOWN',callerPhone:null,category:null};
}
export const categoryLabels:Record<SupportIntakeCategory,string>={PC:'PC操作・不具合',NETWORK:'ネットワーク',PRINTER:'複合機・プリンター',PHONE:'ビジネスフォン',OTHER:'その他IT関連'};
export function IntakeMetadataFields({value,onChange,disabled,web,webCategory}:{value:SupportIntakeMetadata;onChange:(value:SupportIntakeMetadata)=>void;disabled:boolean;web:boolean;webCategory?:string}){
 return <fieldset aria-label="受付情報" disabled={disabled}>
  <legend>受付情報</legend>
  <label>受付経路<select value={value.channel} disabled={disabled||web} onChange={e=>{
   const channel=e.target.value as SupportIntakeChannel;onChange({...value,channel,callerPhone:channel==='PHONE'?value.callerPhone:null});
  }}>
   {web?<option value="WEB">Web受付</option>:<><option value="UNKNOWN">不明・未確認</option><option value="PHONE">電話</option><option value="OTHER">その他</option></>}
  </select></label>
  {value.channel==='PHONE'&&<>
   <label>今回の発信番号（不明・非通知は空欄）<input type="tel" maxLength={80} value={value.callerPhone??''}
    onChange={e=>onChange({...value,callerPhone:e.target.value||null})}/></label>
   <p>着信情報からの番号は今回の受付の手掛かりです。本人確認済みの番号ではありません。実際の着信表示と照合して保存してください。</p>
  </>}
  <label>問い合わせ分類<select value={value.category??''} onChange={e=>onChange({...value,category:(e.target.value||null) as SupportIntakeCategory|null})}>
   <option value="">未分類</option>{Object.entries(categoryLabels).map(([code,label])=><option key={code} value={code}>{label}</option>)}
  </select></label>
  {web&&webCategory&&<p>Web申告分類：{categoryLabels[webCategory as SupportIntakeCategory]??webCategory}（受付担当者が今回の分類を選択してください）</p>}
 </fieldset>;
}
