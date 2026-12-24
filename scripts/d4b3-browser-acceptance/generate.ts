/** Offline only. Reuses the already-accepted canonical grant plan. */
import {readFile,writeFile,lstat} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {buildD4B3R5GrantPlan} from '../d4b3r5-grant-plan.js';

async function main(){
  const args=process.argv.slice(2);
  if(args.length!==2||!args[0]||!args[1])throw new Error('FIX_APPROVED_WINDOW_FIRST');
  const [from,until]=args as [string,string];
  const plan=buildD4B3R5GrantPlan(from,until);
  const out=resolve(process.cwd(),'.env.d4b3r5-browser-acceptance');
  const stat=await lstat(out);
  if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error('PROTECTED_DIRECTORY_REQUIRED');
  const template=await readFile(fileURLToPath(new URL('./browser-template.js',import.meta.url)),'utf8');
  const marker='/*__PLAN__*/null';
  if(template.split(marker).length!==2)throw new Error('TEMPLATE_MARKER_MISMATCH');
  const raw=JSON.stringify(plan,null,2)+'\n';
  const browser=template.replace(marker,()=>JSON.stringify(plan));
  // Refuse overwrite, even when rerun. The exact same saved plan is used in both browsers.
  await writeFile(resolve(out,'grant-plan.json'),raw,{mode:0o600,flag:'wx'});
  await writeFile(resolve(out,'d4b3-browser-acceptance.js'),browser,{mode:0o600,flag:'wx'});
  const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
  console.log(`GRANT_PLAN_SHA256=${sha(raw)}`);
  console.log(`BROWSER_ASSET_SHA256=${sha(browser)}`);
}
main().catch(()=>{console.error('STOP: D4B3 offline generation failed. Do not overwrite an existing plan.');process.exitCode=1;});
