// Read-only verification of the published design in the original product workspace.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {launchValidationBrowser} from '../packages/mcp/dist/packages/mcp/src/core/browser/index.js';
const entry=JSON.parse(await readFile('.ruyi-design/hosted-entry.json','utf8')),url=new URL(entry.reviewUrl),token=new URLSearchParams(url.hash.slice(1)).get('token');
async function context(){const r=await fetch(`${url.origin}/api/sessions/${entry.sessionId}/context`,{headers:{Authorization:`Bearer ${token}`}});assert(r.ok);return r.json()}
const before=await context(),out=path.resolve('artifacts/website-design-20261114');const{browser}=await launchValidationBrowser();const errors=[];
try{
 const p=await browser.newPage({viewport:{width:1680,height:1050}});p.on('pageerror',e=>errors.push(e.message));
 for(const[id,state]of [['site-home','default'],['console-projects','default'],['console-keys','create'],['admin-overview','default'],['admin-accounts','disable']]){
  const link=new URL(entry.reviewUrl);link.searchParams.set('kind','page');link.searchParams.set('id',id);link.searchParams.set('state',state);link.searchParams.set('device','desktop');await p.goto(link.href);await p.frameLocator('iframe').locator('#portal-app').waitFor();await p.frameLocator('iframe').locator('#portal-app>*').first().waitFor();await p.screenshot({path:path.join(out,`workspace-${id}-${state}.png`)});
 }
 const after=await context();assert.deepEqual(after.comments.map(c=>({id:c.id,status:c.status})),before.comments.map(c=>({id:c.id,status:c.status})));assert.equal(before.revision.id,after.revision.id);assert.deepEqual(errors,[]);
 await writeFile(path.join(out,'workspace-verification.json'),JSON.stringify({passed:true,sessionId:entry.sessionId,revisionId:after.revision.id,commentsBefore:before.comments.length,commentsAfter:after.comments.length,commentIdentityAndStatusPreserved:true,workspace:'original product project; local review URL',pageErrors:errors,productionImplementation:false},null,2));console.log(JSON.stringify({passed:true,revisionId:after.revision.id,comments:after.comments.length,errors:0}));
}finally{await browser.close()}
