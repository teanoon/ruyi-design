// Read-only checks in the original workspace: select a field, never save a test comment.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {launchValidationBrowser} from '../packages/mcp/dist/packages/mcp/src/core/browser/index.js';
const entry=JSON.parse(await readFile('.ruyi-design/hosted-entry.json','utf8')),url=new URL(entry.reviewUrl),token=new URLSearchParams(url.hash.slice(1)).get('token'),out=path.resolve('artifacts/membership-design-20261115');
async function context(){const r=await fetch(`${url.origin}/api/sessions/${entry.sessionId}/context`,{headers:{Authorization:`Bearer ${token}`}});assert(r.ok);return r.json()}
const before=await context(),publication=JSON.parse(await readFile(path.join(out,'publication.json'),'utf8'));assert.equal(before.revision.id,publication.revisionId);const{browser}=await launchValidationBrowser(),errors=[];
try{
 const p=await browser.newPage({viewport:{width:1680,height:1050}});p.on('pageerror',e=>errors.push(e.message));
 async function open(id,state='default'){const link=new URL(entry.reviewUrl);for(const[k,v]of Object.entries({kind:'page',id,state,device:'desktop'}))link.searchParams.set(k,v);await p.goto(link.href);await p.frameLocator('iframe').locator('#portal-app>*').first().waitFor();return p.frameLocator('iframe')}
 for(const[id,state]of [['site-pricing','default'],['console-membership','default'],['console-membership','checkout'],['admin-overview','default'],['admin-accounts','default'],['admin-orders','detail']]){await open(id,state);await p.screenshot({path:path.join(out,`workspace-${id}-${state}.png`)});}
 const frame=await open('console-account');const email=frame.locator('#profile-email');assert(await email.isEnabled());assert.equal(await email.getAttribute('readonly'),'');await p.evaluate(()=>{window.__reviewSelection=null;window.addEventListener('message',e=>{if(e.data?.type==='selection'&&e.data?.payload?.anchor){const a=e.data.payload.anchor;window.__reviewSelection={selector:a.selector,tag:a.tag}}})});await email.click();await p.locator('#composer:not([hidden])').waitFor();await p.locator('#comment-text').waitFor({state:'visible'});await p.waitForFunction(()=>window.__reviewSelection?.selector==='#profile-email'&&window.__reviewSelection?.tag==='INPUT');await p.screenshot({path:path.join(out,'workspace-email-comment-selection.png')});
 const after=await context();assert.deepEqual(after.comments.map(c=>({id:c.id,status:c.status})),before.comments.map(c=>({id:c.id,status:c.status})));assert.equal(before.revision.id,after.revision.id);assert.deepEqual(errors,[]);
 const report={passed:true,sessionId:entry.sessionId,revisionId:after.revision.id,comments:after.comments.length,commentIdentityAndStatusPreserved:true,emailReadonlySelectionOpensComposer:true,testCommentsSaved:0,productionImplementation:false,pageErrors:errors};await writeFile(path.join(out,'workspace-verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await browser.close()}
