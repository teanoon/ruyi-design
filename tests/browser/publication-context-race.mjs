import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {ReviewServer,startSchema} from '../../packages/mcp/dist/packages/mcp/src/server/index.js';
import {launchValidationBrowser} from '../../packages/mcp/dist/packages/mcp/src/core/browser/index.js';

// Deterministic transport-order regression, separate from the real gateway E2E.
// Context, comment storage, validation and publication are real local services.
// Only the revision SSE delivery is held until a real comment refresh has finished.
const root=await mkdtemp(path.join(os.tmpdir(),'ruyi-context-race-')),design=path.join(root,'design');
let server,browser,releaseEvent;const eventReady=new Promise(resolve=>{releaseEvent=resolve;});let closing=false,revision;
try{
 await mkdir(design);await writeFile(path.join(design,'manifest.json'),JSON.stringify({schemaVersion:1,id:'context-race',name:'Publication race',devices:[{id:'desktop',name:'Desktop',width:1000,height:700}],pages:[{id:'home',name:'Home',states:[{id:'default',name:'Default',entries:{desktop:{path:'index.html'}}}]}]}));
 const entry=label=>`<!doctype html><html><meta charset="utf-8"><body><button id="save">${label}</button></body></html>`;
 await writeFile(path.join(design,'index.html'),entry('旧版按钮'));server=await ReviewServer.start(startSchema.parse({projectRoot:root,designRoot:design}));({browser}=await launchValidationBrowser());
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));let delivered=false;
 await page.route('**/events?cursor=*',async route=>{
  await eventReady;if(closing){await route.abort().catch(()=>{});return;}
  const events=delivered?[]:[{type:'revision.published',cursor:1}];delivered=true;
  await route.fulfill({contentType:'text/event-stream',body:`data: ${JSON.stringify({events,nextCursor:1,activity:'idle'})}\n\n`}).catch(()=>{});
 });
 await page.goto(server.info().reviewUrl);await page.frameLocator('iframe').getByRole('button',{name:'旧版按钮',exact:true}).click();await page.getByLabel('评论内容',{exact:true}).fill('在延迟版本事件前保存的评论');
 await writeFile(path.join(design,'index.html'),entry('新版按钮'));
 revision=await server.publish({source:'conversation',request:'验证上下文早于版本事件时画布仍会更新',idempotencyKey:'race-publication',expectedBaseRevision:server.context().revision.id});
 await page.getByRole('button',{name:'保存评论',exact:true}).click();await page.locator('#composer').waitFor({state:'hidden'});await page.locator('#revision .revision-full').filter({hasText:revision.id.slice(0,8)}).waitFor();
 assert(await page.frameLocator('iframe').getByRole('button',{name:'旧版按钮',exact:true}).isVisible(),'Context is current before the old iframe receives its publication event');
 releaseEvent();await page.frameLocator('iframe').getByRole('button',{name:'新版按钮',exact:true}).waitFor({timeout:8000});assert.equal(server.context().comments.length,1);assert.deepEqual(errors,[]);
 await mkdir('test-results/publication-context-race',{recursive:true});await page.screenshot({path:'test-results/publication-context-race/updated.png'});await writeFile('test-results/publication-context-race/result.json',JSON.stringify({passed:true,contextAdvancedBeforeEvent:true,oldCanvasUpdated:true,commentPreserved:true,mode:'real local service with held/replayed SSE delivery; not hosted E2E',errors},null,2));console.log('Publication context race passed: newer context does not suppress an old iframe update.');
}finally{closing=true;releaseEvent();await browser?.close();await server?.close();await rm(root,{recursive:true,force:true});}
