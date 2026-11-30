import assert from 'node:assert/strict';
import {readFile,access,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchValidationBrowser} from '../packages/mcp/dist/packages/mcp/src/core/browser/index.js';
const root=path.resolve(import.meta.dirname,'..'),out=process.env.RUYI_COMPARISON_OUT?path.resolve(process.env.RUYI_COMPARISON_OUT):path.join(root,'artifacts/team-review-parity');
const d=JSON.parse(await readFile(path.join(out,'comparison.json'),'utf8'));assert.equal(d.pairs.length,52);assert.equal(new Set(d.pairs.map(p=>p.state)).size,26);assert(!d.pairs.some(p=>p.captureError));
for(const p of d.pairs){for(const side of ['approved','actual']){await access(path.join(out,p[side]));await access(path.join(out,'structure',`${p.state}-${p.device}-${side}.json`));assert.equal(p.snapshots[side].viewport.width,p.size.width);assert.equal(p.snapshots[side].viewport.height,p.size.height);assert.equal(p.snapshots[side].viewport.dpr,1)}assert(p.comparisons.length>=30)}
if(d.phaseV1){
 const nodes=tree=>tree.flatMap(n=>[n,...nodes(n.children||[])]);
 for(const p of d.pairs){
  const c=id=>p.comparisons.find(c=>c.id===id).actual;
  if(['ending','ending-unsynced'].includes(p.state)){
   assert.match(c('dialog').label,/结束这次分享/,'Screenshot must show the actual ending confirmation');
   const tree=nodes(c('dialog').tree),checkbox=tree.find(n=>n.role==='checkbox');assert(checkbox);
   assert.equal(checkbox.name.includes('尚未同步'),p.state==='ending-unsynced');
   assert(tree.find(n=>n.role==='button'&&n.name==='结束并清理')?.disabled,'Destructive action remains disabled before confirmation');
  }
  if(p.state==='history-expired')assert.match(c('dialog').label,/历史版本已过期/);
  if(p.state==='disconnected'){assert(c('offline').present);assert.match(c('offline').label,/本地暂未连接/)}
  if(p.state==='ended'){assert(c('ended').present);assert(!c('navigation').present);assert(!c('feedback').present)}
  if(p.state==='share-created'){assert.match(c('dialog').label,/分享评审/);assert(c('link').present)}
  if(p.state==='sync-info')assert(c('sync-instruction').present);
 }
}
const{browser}=await launchValidationBrowser();const errors=[],network=[];await mkdir(path.join(root,'test-results/full-design-review'),{recursive:true});
try{const page=await browser.newPage({viewport:{width:1640,height:1080}});page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())});await page.goto(pathToFileURL(path.join(out,'report.html')).href);assert.equal(await page.locator('#nav button').count(),52);
for(let i=0;i<52;i++){await page.evaluate(i=>show(i),i);await page.locator('#imgA').evaluate(img=>img.decode());await page.locator('#imgB').evaluate(img=>img.decode());await page.locator('#cropA').evaluate(img=>img.decode());await page.locator('#cropB').evaluate(img=>img.decode());await page.locator('#heat').evaluate(img=>img.decode());const state=await page.evaluate(()=>({a:[$('imgA').naturalWidth,$('imgA').naturalHeight],b:[$('imgB').naturalWidth,$('imgB').naturalHeight],rows:$('metrics').children.length,title:$('sceneTitle').textContent}));assert.deepEqual(state.a,[d.pairs[i].size.width,d.pairs[i].size.height]);assert.deepEqual(state.b,state.a);assert(state.rows>0);assert(state.title.includes(d.pairs[i].name));}
await page.selectOption('#filter','P1');assert.equal(await page.locator('#nav button').count(),d.pairs.filter(p=>p.review.priority==='P1').length);await page.selectOption('#filter','all');await page.fill('#search','同步修复');assert.equal(await page.locator('#nav button').count(),2);await page.fill('#search','');await page.evaluate(()=>show(0));await page.locator('#native').click();assert.equal(await page.locator('#shotA').evaluate(e=>e.style.width),'1280px');await page.locator('#fit').click();await page.locator('#metrics tr[data-id="feedback"]').click();assert.equal(await page.locator('#selectedName').textContent(),'定位：评论面板');await page.locator('#overlay').click();assert.equal(await page.locator('#boxA').evaluate(e=>getComputedStyle(e).display),'none');await page.locator('#overlay').click();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(root,'test-results/full-design-review/overview.png')});await page.evaluate(()=>show(data.pairs.findIndex(p=>p.state==='naming'&&p.device==='desktop')));await page.locator('#cropExplain').evaluate(e=>window.scrollTo(0,e.getBoundingClientRect().top+scrollY-60));await page.screenshot({path:path.join(root,'test-results/full-design-review/naming-evidence.png')});
await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Report must fit mobile width');assert.deepEqual(errors,[]);assert.deepEqual(network,[]);const summary={checkedPairs:52,checkedInterfaceScreenshots:104,checkedStructureSnapshots:104,decodedEvidenceImages:156,captureErrors:0,pageErrors:errors.length,remoteRequests:network.length,interactions:['场景切换','P1筛选','搜索','100%缩放','元素边界定位','隐藏边界']};await writeFile(path.join(out,'verification.json'),JSON.stringify(summary,null,2));console.log(JSON.stringify(summary));
}finally{await browser.close()}
