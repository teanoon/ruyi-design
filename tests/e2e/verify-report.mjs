import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {launchValidationBrowser} from '../../packages/mcp/dist/packages/mcp/src/core/browser/index.js';
import {writeReport} from './report.mjs';
const[directory,url]=process.argv.slice(2);assert(directory&&url,'Usage: node tests/e2e/verify-report.mjs <run-directory> <local-report-url>');assert(['127.0.0.1','localhost'].includes(new URL(url).hostname));
const result=JSON.parse(await readFile(path.join(directory,'result.json'),'utf8'));const{browser}=await launchValidationBrowser();
async function metadata(el){return el.evaluate(async v=>{v.preload='metadata';if(v.readyState<1)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Video metadata timeout')),15000);v.addEventListener('loadedmetadata',()=>{clearTimeout(timer);resolve()},{once:true});v.addEventListener('error',()=>{clearTimeout(timer);reject(new Error('Video decoding error'))},{once:true});v.load()});return{duration:v.duration,width:v.videoWidth,height:v.videoHeight}})}
try{
 const p=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
 const recorded=[];
 for(const clip of result.videos){
  const media=new URL(clip.file,url).href;
  const range=await fetch(media,{headers:{Range:'bytes=0-31'}});
  assert.equal(range.status,206);assert.match(range.headers.get('content-range')??'',/^bytes 0-31\/\d+$/);
  await range.arrayBuffer();
  await p.setContent('<video preload="metadata"></video>');
  await p.locator('video').evaluate((element,source)=>{element.src=source},media);
  recorded.push({role:clip.role,...await metadata(p.locator('video'))});
 }
 await writeFile(path.join(directory,'report-verification.json'),JSON.stringify({passed:false,videos:recorded},null,2));
 await writeReport(directory,result);
 p.on('pageerror',e=>errors.push(e.message));p.on('response',r=>{if(r.status()>=400)errors.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`)});p.setDefaultTimeout(15000);await p.goto(url);console.log('Report loaded');
 assert.equal(await p.locator('article.scene').count(),result.steps.length);
 const videos=new Map(),scenes=[];
 for(let i=0;i<result.steps.length;i++){
  const article=p.locator(`#step-${i}`);assert(await article.locator('.operations li').count()>=3);assert(await article.locator('.expected li').count()>=1);
  const count=await article.locator('video').count();const scene={scene:i+1,operations:await article.locator('.operations li').count(),inlineVideo:count===1};
  if(count){
   const el=article.locator('video'),primaryRole=await article.locator('video').getAttribute('data-role');const buttons=article.locator('[data-player]');
   for(let j=0;j<await buttons.count();j++){
    const button=buttons.nth(j),role=await button.getAttribute('data-role');await button.click();assert.equal(await button.getAttribute('aria-pressed'),'true');assert.equal(await el.getAttribute('data-role'),role);
    const m=await metadata(el),original=result.videos.find(v=>v.role===role);assert(m.duration>0);assert.equal(m.width,original.width);assert.equal(m.height,original.height);const start=Number(await el.getAttribute('data-start')),end=Number(await el.getAttribute('data-end'));assert(start>=0&&end>start&&end<=m.duration+0.1);
    if(!videos.has(role)){await article.locator('[data-play]').click();await p.waitForFunction(id=>{const v=document.getElementById(id);return v.readyState>=2&&v.currentTime>=Number(v.dataset.start)-0.1},await el.getAttribute('id'));await el.evaluate(v=>v.pause());videos.set(role,{role,...m,decoded:true});}
   }
   await article.locator('[data-player][data-role="'+primaryRole+'"]').click();await metadata(el);const target=Number(await el.getAttribute('data-start')),end=Number(await el.getAttribute('data-end'));await article.locator('[data-play]').click();await p.waitForFunction(({id,target,end})=>{const v=document.getElementById(id);return v.readyState>=2&&v.currentTime>=target+Math.min(0.04,(end-target)/3)&&v.currentTime<=end+0.4},{id:await el.getAttribute('id'),target,end});await el.evaluate(v=>v.pause());await p.waitForTimeout(30);assert(!(await article.locator('.play-status').textContent()).includes('未能播放'));
   await article.locator('[data-speed]').selectOption('0.5');assert.equal(await el.evaluate(v=>v.playbackRate),0.5);await article.locator('[data-speed]').selectOption('1');scene.roleViews=await buttons.count();scene.stepSeek=true;
  }else assert(await article.locator('.no-video').isVisible());
  scenes.push(scene);console.log('Verified scene '+(i+1));
 }
 assert.equal(videos.size,result.videos.length);await p.locator('img').evaluateAll(nodes=>nodes.forEach(n=>n.loading='eager'));await p.locator('.evidence-images').evaluateAll(nodes=>nodes.forEach(n=>n.open=true));await p.waitForFunction(()=>[...document.images].every(n=>n.complete&&n.naturalWidth>0),null,{timeout:20000});await p.locator('.evidence-images').evaluateAll(nodes=>nodes.forEach(n=>n.open=false));
 await p.locator('#step-3').scrollIntoViewIfNeeded();await p.screenshot({path:path.join(directory,'report-desktop.png')});const body=p.locator('#step-3 .scene-body');assert.equal(await body.evaluate(n=>getComputedStyle(n).gridTemplateColumns.split(' ').length),2);
 await p.setViewportSize({width:390,height:844});await p.locator('#step-3').evaluate(n=>n.scrollIntoView({block:'start'}));assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.equal(await body.evaluate(n=>getComputedStyle(n).gridTemplateColumns.split(' ').length),1);await p.screenshot({path:path.join(directory,'report-mobile.png')});assert.deepEqual(errors,[]);
 const verification={passed:true,layout:'scene-first',videos:[...videos.values()],scenes,images:await p.locator('img').count(),byteRanges:true,stepSeek:true,roleSwitch:true,speedControl:true,mobileNoOverflow:true,errors};await writeFile(path.join(directory,'report-verification.json'),JSON.stringify(verification,null,2));console.log(JSON.stringify({passed:true,scenes:scenes.length,inlineScenes:scenes.filter(s=>s.inlineVideo).length,uniqueVideos:videos.size,images:verification.images,errors}));
}finally{await browser.close()}
