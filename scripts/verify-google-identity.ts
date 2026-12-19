// One-shot local administration. Uses the production Google verifier, but grants
// no application session, Operator binding or domain access.
import express from 'express';
import cookieParser from 'cookie-parser';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { loadConfig } from '../apps/web/src/server/config.js';
import { createGoogleProvider } from '../apps/web/src/server/auth/oidc.js';
import { generateOpaqueValue, generateCodeVerifier } from '../apps/web/src/server/auth/pkce.js';

const hostedAdditionalOperatorApprovalSchema=z.object({
  approvalId:z.string().trim().min(1).max(200),tenantId:z.uuid(),operatorId:z.uuid(),
  operatorEmail:z.email(),operatorDisplayName:z.string().trim().min(1).max(500),
  requestPortalOnly:z.boolean(),readAuthorityMode:z.literal('SCOPED'),roles:z.tuple([]),
  issuer:z.literal('https://accounts.google.com'),approvedByOperatorId:z.uuid(),
}).strict();

export type IdentityVerificationMode='local'|'scoped-grant-approver'|'hosted-initial-operator'|'hosted-additional-operator';

export function selectIdentityVerificationMode(args:string[]):IdentityVerificationMode {
  const selected=[
    ['scoped-grant-approver','--scoped-grant-approver'],
    ['hosted-initial-operator','--hosted-initial-operator'],
    ['hosted-additional-operator','--hosted-additional-operator'],
  ] as const;
  const modes=selected.filter(([,flag])=>args.includes(flag)).map(([mode])=>mode);
  if(modes.length>1)throw new Error('Select one administrative verification mode');
  return modes[0]??'local';
}

export function parseHostedAdditionalOperatorApproval(input:unknown){
  return hostedAdditionalOperatorApprovalSchema.parse(input);
}

export function hostedAdditionalOperatorArtifacts(approvalInput:unknown,identity:{issuer:string;subject:string;verifiedEmail:string},verifiedAt:string){
  const approval=parseHostedAdditionalOperatorApproval(approvalInput);
  if(identity.issuer!==approval.issuer||identity.verifiedEmail.toLowerCase()!==approval.operatorEmail.toLowerCase())
    throw new Error('Verified Google identity does not match the approved additional Operator');
  const proof={issuer:identity.issuer,subject:identity.subject,verifiedEmail:identity.verifiedEmail,verifiedAt};
  return {proof,bootstrapApproval:{...approval,subject:identity.subject}};
}

async function main() {
  const mode=selectIdentityVerificationMode(process.argv.slice(2));
  const grantApproverMode=mode==='scoped-grant-approver';
  const hostedInitialOperatorMode=mode==='hosted-initial-operator';
  const hostedAdditionalOperatorMode=mode==='hosted-additional-operator';
  const approvedEmail='yoshihisa.hagisaka@atlib.jp';
  const additionalApprovalFile=process.env.HOSTED_ADDITIONAL_OPERATOR_APPROVAL_FILE;
  const additionalApproval=hostedAdditionalOperatorMode
    ? parseHostedAdditionalOperatorApproval(JSON.parse(await readFile(additionalApprovalFile??'', 'utf8')))
    : undefined;
  const config = loadConfig(process.env);
  if (config.nodeEnv !== 'development' || config.origin !== 'http://localhost:5173' || config.redirectUri !== 'http://localhost:5173/auth/callback') throw new Error('Only the documented localhost development callback is allowed');
  const provider = await createGoogleProvider(config);
  const app = express(); app.disable('x-powered-by'); app.use(cookieParser());
  let pending: {cookie:string;expires:number;state:string;nonce:string;verifier:string} | undefined;
  app.use((_req,res,next)=>{res.setHeader('Cache-Control','no-store');res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");next();});
  app.get('/',(_req,res)=>res.send(`<h1>FACTACT local identity verification</h1><p>${grantApproverMode?'Verify the designated single Grant approver':hostedInitialOperatorMode?'Verify the approved Hosted initial Operator':hostedAdditionalOperatorMode?'Verify the approved Hosted additional Operator':'Verify your Google identity'} only. This does not grant application access.</p><a href="/auth/login">Verify my Google account</a>`));
  app.get('/auth/login',(_req,res)=>{
    pending={cookie:generateOpaqueValue(),expires:Date.now()+600000,state:generateOpaqueValue(),nonce:generateOpaqueValue(),verifier:generateCodeVerifier()};
    res.cookie('factact_local_identity',pending.cookie,{httpOnly:true,sameSite:'lax',path:'/',maxAge:600000});
    res.redirect(provider.authorizationUrl(pending));
  });
  app.get('/auth/callback',async(req,res)=>{
    const login=pending;
    if (!login || req.cookies?.factact_local_identity!==login.cookie || Date.now()>login.expires) {res.status(400).send('Verification expired or browser did not match. Start again.');return;}
    pending=undefined;
    res.clearCookie('factact_local_identity',{path:'/'});
    try {
      const callback=new URL(config.redirectUri); callback.search=new URL(req.originalUrl,config.origin).search;
      const identity=grantApproverMode||hostedInitialOperatorMode||hostedAdditionalOperatorMode
        ? await provider.verifyConfirmedEmail(callback,login,hostedAdditionalOperatorMode?additionalApproval!.operatorEmail:approvedEmail)
        : await provider.verifyCallback(callback,login);
      if(hostedAdditionalOperatorMode){
        const artifacts=hostedAdditionalOperatorArtifacts(additionalApproval,identity as typeof identity&{verifiedEmail:string},new Date().toISOString());
        await writeFile('.env.hosted-additional-operator-proof.json',JSON.stringify(artifacts.proof,null,2),{mode:0o600,flag:'w'});
        await writeFile('.env.hosted-additional-operator-bootstrap-approval.json',JSON.stringify(artifacts.bootstrapApproval,null,2),{mode:0o600,flag:'w'});
      } else {
      const output=grantApproverMode?'.env.scoped-grant-approver.json':
        hostedInitialOperatorMode?'.env.hosted-initial-operator.json':'.env.google-identity.json';
      await writeFile(output,JSON.stringify({...identity,verifiedAt:new Date().toISOString()},null,2),{mode:0o600,flag:'w'});
      }
      console.log('Google issuer/subject, signature, state, nonce and PKCE verified. Confirmation saved locally; no tokens, Operator binding or Grant were created.');
      res.send('<h1>Google identity verified</h1><p>You may close this tab. The approval identity still needs an explicit local administrative bootstrap.</p>');
      server.close(); clearTimeout(expiry);
    } catch {res.status(401).send('Google identity verification failed. Start again.');}
  });
  const server=app.listen(5173,'localhost',()=>console.log('Open http://localhost:5173 in your normal browser and select Verify my Google account. Waiting up to 10 minutes.'));
  server.on('error',()=>{console.error('Cannot listen on localhost:5173. Stop the UI server before verification.');process.exitCode=1;clearTimeout(expiry);});
  const expiry=setTimeout(()=>{pending=undefined;server.close();console.log('Local identity verification stopped.');},600000);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(()=>{console.error('Cannot start Google verification. Check local OAuth configuration, approval record and network access.');process.exitCode=1;});
