import {crc32,deflateRawSync} from 'node:zlib';
import {SUPPORT_REPORT_LIMIT,type SupportReport} from '../../../../packages/application/src/support-report-contract.js';

export const SUPPORT_REPORT_MIME='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAX_XML_BYTES=24*1024*1024;
export const SUPPORT_REPORT_HEADERS=['問い合わせID','Work ID','受付日時（JST）','担当者（Work担当／受付担当）','受付経路','発信番号（受付記録）','問い合わせ分類（受付担当者）','問い合わせ者の現在の所属','問い合わせ者の現在の氏名','確認済み支援対象企業','Web申告電話番号','Web申告分類','問い合わせ内容','最新の対応内容','対応状況','必要性判断日時（JST）','必要性判断理由','次の対応','次回確認予定（JST）','最新のエスカレーション記録','完了日時（JST）','完了結果','完了理由'] as const;
const widths=[38,38,23,22,18,20,24,28,22,28,22,18,45,55,22,23,38,38,23,45,23,20,38];
const status={OPEN:'受付済み',IN_PROGRESS:'対応中',COMPLETED:'完了',RECEIVED_ONLY:'受付のみ（判断保留）',NOT_APPLICABLE:'対応不要（Workなし）'} as const;
const channel={PHONE:'電話',WEB:'Web',OTHER:'その他',UNKNOWN:'不明・未確認'} as const;
const category:Record<string,string>={PC:'PC',NETWORK:'ネットワーク',PRINTER:'複合機・プリンター',PHONE:'ビジネスフォン',OTHER:'その他'};
const outcome:Record<string,string>={RESOLVED:'解決',NOT_ELIGIBLE:'支援対象外',WITHDRAWN:'取り下げ',FORMALLY_TRANSFERRED:'正式引継ぎ',OTHER_RESPONSIBILITY_ENDED:'その他の責任終了',COMPLETED:'完了',NO_ACTION_REQUIRED:'対応不要'};

function jst(v:string|null){return v?new Date(Date.parse(v)+9*3600000).toISOString().slice(0,19).replace('T',' '):'';}
function xmlText(value:string):string{
 if(value.length>32767)throw new RangeError('Excel cell length limit');
 // Replace invalid XML 1.0 characters, including isolated surrogates; protect literal OOXML escapes.
 return Array.from(value).map(c=>{const n=c.codePointAt(0)!;return n===9||n===10||n===13||(n>=32&&n<=0xd7ff)||(n>=0xe000&&n<=0xfffd)||(n>=0x10000&&n<=0x10ffff)?c:'\uFFFD';}).join('')
  .replace(/_x[0-9a-fA-F]{4}_/g,m=>'_x005F_'+m.slice(1))
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/\r/g,'&#13;');
}
function col(i:number){let value=i+1,out='';while(value){value--;out=String.fromCharCode(65+value%26)+out;value=Math.floor(value/26);}return out;}
function sheet(rows:readonly (readonly string[])[],columns:readonly number[],filter:boolean):string{
 const last=col(columns.length-1)+rows.length;
 const contents=rows.map((r,i)=>'<row r="'+(i+1)+'">'+r.map((v,j)=>
  '<c r="'+col(j)+(i+1)+'" s="'+(i===0?1:0)+'" t="inlineStr"><is><t xml:space="preserve">'+xmlText(v)+'</t></is></c>').join('')+'</row>').join('');
 return XML+'<worksheet xmlns="'+NS+'"><dimension ref="A1:'+last+'"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>'+
 columns.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')+
 '</cols><sheetData>'+contents+'</sheetData>'+(filter?'<autoFilter ref="A1:'+last+'"/>':'')+'</worksheet>';
}
/** Closed, bounded OOXML package. All files and paths are constants.
 * No formula, macro, hyperlink, external relationship or user-chosen XML/ZIP path. */
function zip(entries:readonly (readonly [string,string])[]):Buffer{
 const locals:Buffer[]=[],central:Buffer[]=[];let offset=0,total=0,centralSize=0;
 for(const [name,xml] of entries){
  const data=Buffer.from(xml,'utf8');total+=data.length;if(total>MAX_XML_BYTES)throw new RangeError('Report size limit');
  const filename=Buffer.from(name,'utf8'),compressed=deflateRawSync(data),crc=crc32(data);
  const l=Buffer.alloc(30);l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(20,4);l.writeUInt16LE(0x0800,6);l.writeUInt16LE(8,8);l.writeUInt16LE(33,12);
  l.writeUInt32LE(crc,14);l.writeUInt32LE(compressed.length,18);l.writeUInt32LE(data.length,22);l.writeUInt16LE(filename.length,26);
  const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(0x0800,8);c.writeUInt16LE(8,10);c.writeUInt16LE(33,14);
  c.writeUInt32LE(crc,16);c.writeUInt32LE(compressed.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(filename.length,28);c.writeUInt32LE(offset,42);
  locals.push(l,filename,compressed);central.push(c,filename);offset+=l.length+filename.length+compressed.length;centralSize+=c.length+filename.length;
 }
 const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(centralSize,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...locals,...central,end]);
}
export function buildSupportReportXlsx(report:SupportReport):Buffer{
 if(report.rows.length>SUPPORT_REPORT_LIMIT)throw new RangeError('Report row limit');
 const rows=[SUPPORT_REPORT_HEADERS,...report.rows.map(r=>[
  r.inquiryId,r.workId??'',jst(r.receivedAt),r.ownerName,r.intakeChannel?channel[r.intakeChannel]:'',r.callerPhone??'',r.intakeCategory?(category[r.intakeCategory]??r.intakeCategory):'',r.callerOrganization??'',r.callerName??'',r.beneficiaryOrganization??'',
  r.webReportedPhone??'',r.webReportedCategory?category[r.webReportedCategory]??r.webReportedCategory:'',
  r.inquiryText,r.latestResponse??'',status[r.status]+(r.waiting?'（回答・対応待ち）':''),
  jst(r.triageAt),r.triageReason??'',r.nextAction,jst(r.followUpAt),r.latestEscalation??'',jst(r.completedAt),
  r.completionOutcome?outcome[r.completionOutcome]??r.completionOutcome:'',r.completionReason??'',
 ])];
 const notes=[['項目','内容'],['対象サービスID',report.serviceId],['受付期間（JST）開始・含む',jst(report.receivedFrom)],['受付期間（JST）終了・含まない',jst(report.receivedUntil)],['出力時点（JST）',jst(report.asOf)],['件数',String(report.rows.length)],
  ['対象','現在のサービス閲覧権限があり支援対象企業が確定した問い合わせ。受付のみ・対応不要も含む。支援対象未確定・支援先変更履歴のある案件は含みません。'],
  ['Workなし','受付のみ・対応不要はWork ID、Work完了日時・結果を空欄にし、受付担当者を表示します。対応不要は必要性判断の日時・理由を表示します。'],
  ['発信番号','受付担当者が記録した今回の発信番号（未確認の観測情報）。受付原本に未保存・不明・非通知の場合は空欄。登録番号やWeb申告番号で代用しません。'],
  ['問い合わせ分類','受付担当者が明示的に選択した分類。未分類・既存未記録は空欄。Web申告分類とは別の項目です。'],
  ['Web申告','閲覧権限があり、現在の関連受付が1件だけの場合に限り電話番号・分類を表示。実際の発信番号や分類の確定情報ではありません。'],
  ['氏名・所属','現在の登録情報。独立したREGISTRY READがあり、問い合わせ者の現在の所属が支援対象企業と一致する場合のみ氏名・所属を表示。'],
  ['対応内容・エスカレーション','最新の有効な対応記録と最新の依頼・回答記録。下書き・訂正前の文言は出力しません。全履歴はFACTACTで確認してください。'],
  ['取り扱い','顧客情報を含む場合があります。権限のない第三者への提供を避けてください。']];
 return zip([
  ['[Content_Types].xml',XML+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
  ['_rels/.rels',XML+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+REL+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
  ['xl/workbook.xml',XML+'<workbook xmlns="'+NS+'" xmlns:r="'+REL+'"><bookViews><workbookView/></bookViews><sheets><sheet name="問い合わせ対応実績" sheetId="1" r:id="rId1"/><sheet name="出力条件" sheetId="2" r:id="rId2"/></sheets></workbook>'],
  ['xl/_rels/workbook.xml.rels',XML+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+REL+'/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="'+REL+'/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="'+REL+'/styles" Target="styles.xml"/></Relationships>'],
  ['xl/styles.xml',XML+'<styleSheet xmlns="'+NS+'"><fonts count="2"><font><sz val="11"/><name val="Yu Gothic"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Yu Gothic"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF24435B"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
  ['xl/worksheets/sheet1.xml',sheet(rows,widths,true)],['xl/worksheets/sheet2.xml',sheet(notes,[30,105],false)],
 ]);
}
