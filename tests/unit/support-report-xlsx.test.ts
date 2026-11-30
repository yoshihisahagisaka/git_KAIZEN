import {describe,expect,it} from 'vitest';
import {crc32,inflateRawSync} from 'node:zlib';
import {buildSupportReportXlsx} from '../../apps/web/src/server/support-report-xlsx.js';
import type {SupportReport} from '../../packages/application/src/support-report-contract.js';
const report:SupportReport={serviceId:'synthetic-service',receivedFrom:'2026-11-01T00:00:00+09:00',receivedUntil:'2026-12-01T00:00:00+09:00',asOf:'2026-11-30T00:00:00Z',rows:[{
 inquiryId:'synthetic-event',workId:'synthetic-work',receivedAt:'2026-11-02T03:04:05Z',ownerName:'担当者',callerName:'顧客',
 callerOrganization:'合成会社',beneficiaryOrganization:'合成会社',callerPhone:'09000000001',intakeChannel:'PHONE',intakeCategory:'NETWORK',webReportedPhone:'03-0000-0000',webReportedCategory:'PC',
 inquiryText:'=1+1 & <test> _x000A_',latestResponse:'@SUM(1,2)',status:'IN_PROGRESS',waiting:false,
 triageAt:null,triageReason:null,nextAction:'確認',followUpAt:null,latestEscalation:null,completedAt:null,completionOutcome:null,completionReason:null,
}]};
function unpack(buf:Buffer){
 const files=new Map<string,string>();let off=0;
 while(buf.readUInt32LE(off)===0x04034b50){
  const size=buf.readUInt32LE(off+18),nameLen=buf.readUInt16LE(off+26),extra=buf.readUInt16LE(off+28);
  const name=buf.subarray(off+30,off+30+nameLen).toString(),start=off+30+nameLen+extra;
  const data=inflateRawSync(buf.subarray(start,start+size));
  expect(crc32(data)).toBe(buf.readUInt32LE(off+14));
  expect(data.length).toBe(buf.readUInt32LE(off+22));
  files.set(name,data.toString());off=start+size;
 }
 expect(buf.readUInt32LE(off)).toBe(0x02014b50);
 expect(buf.readUInt32LE(buf.length-22)).toBe(0x06054b50);
 return files;
}
describe('bounded SUPPORT workbook',()=>{
 it('uses constant OOXML paths and typed literal strings for data, leading zeros and formula-like text',()=>{
  const f=unpack(buildSupportReportXlsx(report));
  expect([...f.keys()]).toEqual(['[Content_Types].xml','_rels/.rels','xl/workbook.xml','xl/_rels/workbook.xml.rels','xl/styles.xml','xl/worksheets/sheet1.xml','xl/worksheets/sheet2.xml']);
  const sheet=f.get('xl/worksheets/sheet1.xml')!;
  expect(sheet).toContain('03-0000-0000');expect(sheet).toContain('09000000001');expect(sheet).toContain('ネットワーク');expect(sheet).toContain('2026-11-02 12:04:05');
  expect(sheet).toContain('=1+1 &amp; &lt;test&gt; _x005F_x000A_');
  expect(sheet).toContain('@SUM(1,2)');expect(sheet).toContain('t="inlineStr"');
  expect(sheet).not.toMatch(/<f(?:\s|>)/);
  expect(sheet).toContain('<autoFilter ref="A1:W2"/>');
  expect(f.get('xl/worksheets/sheet2.xml')).toContain('受付原本に未保存');
 });
 it('returns a valid empty report and rejects oversized cells and rows',()=>{
  const f=unpack(buildSupportReportXlsx({...report,rows:[]}));
  expect(f.get('xl/worksheets/sheet1.xml')).toContain('A1:W1');
  expect(()=>buildSupportReportXlsx({...report,rows:Array.from({length:501},()=>report.rows[0]!)})).toThrow(RangeError);
  expect(()=>buildSupportReportXlsx({...report,rows:[{...report.rows[0]!,inquiryText:'a'.repeat(32768)}]})).toThrow(RangeError);
 });
});

describe('receipt-only workbook rows',()=>{
 it('leaves Work ID and completion fields blank while preserving real triage decision and date',()=>{
  const row=report.rows[0]!;
  const files=unpack(buildSupportReportXlsx({...report,rows:[
   {...row,workId:null,status:'RECEIVED_ONLY',triageAt:null,triageReason:null,nextAction:'',latestResponse:null},
   {...row,workId:null,status:'NOT_APPLICABLE',triageAt:'2026-11-02T03:04:05Z',triageReason:'不要と判断',nextAction:'',latestResponse:null},
  ]}));
  const sheet=files.get('xl/worksheets/sheet1.xml')!;
  expect(sheet).toContain('受付のみ（判断保留）');expect(sheet).toContain('対応不要（Workなし）');
  expect(sheet).toContain('不要と判断');expect(sheet).not.toContain('synthetic-work');
  expect(sheet).toContain('<c r="B2" s="0" t="inlineStr"><is><t xml:space="preserve"></t></is></c>');
  expect(sheet).toContain('<autoFilter ref="A1:W3"/>');
 });
});
