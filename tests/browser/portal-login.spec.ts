import {test,expect} from '@playwright/test';
import {type Server} from 'node:http';
import express from 'express';
import {resolve} from 'node:path';
import {freePort} from '../fixtures/database.js';
let server:Server,origin:string;
test.beforeAll(async()=>{
 const app=express();app.use(express.static(resolve('dist/client')));
 app.get('/portal/:slug',(_req,res)=>res.sendFile(resolve('dist/client/index.html')));
 app.get('/requests/:id',(_req,res)=>res.sendFile(resolve('dist/client/index.html')));
 const port=await freePort();origin='http://127.0.0.1:'+port;
 server=await new Promise<Server>(ok=>{const s=app.listen(port,'127.0.0.1',()=>ok(s));});
});
test.afterAll(async()=>{if(server)await new Promise<void>((ok,fail)=>server.close(error=>error?fail(error):ok()));});
// UI-only synthetic transport. The non-SUPERUSER Golden exercises actual
// HTTP/DB/cookie headers; this fixture checks browser UX and deep-link restoration.
test('external email flow and remembered-device restore preserve the requested page',async({page})=>{
 let live=false,remembered=false,resumes=0,verified=0;
 const operator={id:'20000000-0000-4000-8000-000000000001',tenantId:'10000000-0000-4000-8000-000000000001',displayName:'Synthetic Customer',tenantName:'Synthetic Tenant',roles:[],requestPortalOnly:true,readAuthorityMode:'SCOPED'};
 const path='/requests/70000000-0000-4000-8000-000000000001';
 await page.route('**/portal-mode',r=>r.fulfill({json:{external:true,admin:false}}));
 await page.route('**/api/session',r=>r.fulfill(live?{json:{ok:true,data:{operator,csrfToken:'synthetic'}}}:{status:401,json:{ok:false,error:{code:'UNAUTHENTICATED'}}}));
 await page.route('**/auth/portal/resume',r=>{
  resumes++;
  if(remembered){live=true;return r.fulfill({json:{ok:true,data:{}}});}
  return r.fulfill({status:401,json:{ok:false}});
 });
 await page.route('**/auth/portal/start',r=>{
  expect(r.request().postDataJSON()).toEqual({email:'customer@example.invalid'});
  return r.fulfill({status:202,json:{ok:true,data:{}}});
 });
 await page.route('**/auth/portal/verify',r=>{
  expect(r.request().postDataJSON()).toEqual({code:'123456'});
  verified++;live=true;remembered=true;return r.fulfill({json:{ok:true,data:{}}});
 });
 await page.route('**/api/request-contexts',r=>r.fulfill({json:{ok:true,data:[]}}));
 await page.route('**/auth/logout',r=>{live=false;remembered=false;return r.fulfill({json:{ok:true,data:{}}});});
 await page.goto(origin+path);
 await expect(page.getByRole('heading',{name:'メールでログイン'})).toBeVisible();
 await expect(page.getByText('Googleでログイン')).toHaveCount(0);
 await page.getByLabel('招待されたメールアドレス').fill('customer@example.invalid');
 await page.getByRole('button',{name:'確認コードを送信'}).click();
 await page.getByLabel('メールに届いた6桁の確認コード').fill('123456');
 await page.getByRole('button',{name:'ログイン',exact:true}).click();
 await expect(page.getByText('Synthetic Customer / Synthetic Tenant')).toBeVisible();
 expect(verified).toBe(1);expect(page.url()).toBe(origin+path);
 live=false;
 await page.reload();
 await expect(page.getByText('Synthetic Customer / Synthetic Tenant')).toBeVisible();
 expect(resumes).toBeGreaterThanOrEqual(2);expect(verified).toBe(1);expect(page.url()).toBe(origin+path);
 await page.getByRole('button',{name:'ログアウト'}).click();
 await expect(page.getByRole('heading',{name:'メールでログイン'})).toBeVisible();
 await page.reload();await expect(page.getByRole('heading',{name:'メールでログイン'})).toBeVisible();
});
