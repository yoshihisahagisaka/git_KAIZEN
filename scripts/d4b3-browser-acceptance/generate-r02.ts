/** Offline. Existing protected directory only. No network or token access. */
import {createHash,generateKeyPairSync} from 'node:crypto';
import {lstat,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildD4B3R5IsolationResumePlan,openR02Handoff,validateR02Window} from '../d4b3r5-grant-plan.js';

const out=resolve(process.cwd(),'.env.d4b3r5-browser-acceptance');
const file=(name:string)=>resolve(out,name);
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
async function absent(name:string){
 try{await lstat(file(name));throw Error('R02_PATH_EXISTS');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
}
async function read(name:string,limit:number){
 const p=file(name),s=await lstat(p);
 if(!s.isFile()||s.isSymbolicLink()||s.size>limit)throw Error('R02_INPUT_INVALID');
 return readFile(p,'utf8');
}
async function save(name:string,value:string){await writeFile(file(name),value,{mode:0o600,flag:'wx'});}
function live(from:string,until:string){
 validateR02Window(from,until);
 if(Date.now()<Date.parse(from)||Date.now()>=Date.parse(until))throw Error('R02_WINDOW_NOT_ACTIVE');
}
async function main(){
 const stat=await lstat(out);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('PROTECTED_DIRECTORY_REQUIRED');
 const [cmd,...args]=process.argv.slice(2);
 if(cmd==='prepare'&&args.length===2){
  const [from,until]=args as [string,string];live(from,until);
  for(const p of ['r02-private.pem','r02-window.json','r02-sealed.txt','d4b3-r02-browser-acceptance.js'])await absent(p);
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:4096,publicExponent:65537,
   publicKeyEncoding:{type:'spki',format:'der'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
  await save('r02-private.pem',privateKey);
  await save('r02-window.json',JSON.stringify({from,until})+'\n');
  console.log('R02_PUBLIC_KEY_B64='+publicKey.toString('base64'));
  console.log('R02_WINDOW_PREPARED=PASS');
 }else if(cmd==='render'&&args.length===0){
  await absent('d4b3-r02-browser-acceptance.js');
  const {from,until}=JSON.parse(await read('r02-window.json',1024));live(from,until);
  const plan=buildD4B3R5IsolationResumePlan(from,until);
  const handoff=openR02Handoff((await read('r02-sealed.txt',4096)).trim(),await read('r02-private.pem',8192),from,until);
  const template=await readFile(fileURLToPath(new URL('./browser-template.js',import.meta.url)),'utf8');
  const a='/*__PLAN__*/null',b='/*__RESUME__*/null';
  if(template.split(a).length!==2||template.split(b).length!==2)throw Error('TEMPLATE_MARKER_MISMATCH');
  const browser=template.replace(a,()=>JSON.stringify(plan)).replace(b,()=>JSON.stringify(handoff));
  await save('d4b3-r02-browser-acceptance.js',browser);
  console.log('R02_BROWSER_ASSET_SHA256='+hash(browser));
  console.log('R02_BROWSER_ASSET_READY=PASS');
 }else throw Error('R02_GENERATOR_ARGS');
}
main().catch(()=>{console.error('STOP: R02 offline generation failed. No overwrite or retry.');process.exitCode=1;});
