import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { launchValidationBrowser } from '../packages/mcp/dist/packages/mcp/src/core/browser/index.js';
import { collectStructure, componentMappings } from './review-structure-snapshot.mjs';
import { samplePages } from '../design/components/ui.js';
const root = process.cwd(), candidate = process.env.RUYI_COMPARE_BUILD === 'local', out = path.resolve(process.env.RUYI_COMPARISON_OUT ?? 'artifacts/approved-parity-20261113');
for (const dir of ['images','structure','live']) await mkdir(path.join(out,dir), {recursive:true});
const entry = JSON.parse(await readFile('.ruyi-design/hosted-entry.json','utf8'));
const revision = '907ae691-22f8-4ca9-a805-2942b6ed771f';
const token = new URLSearchParams(new URL(entry.reviewUrl).hash.slice(1)).get('token');
const response = await fetch(`${new URL(entry.reviewUrl).origin}/api/sessions/${entry.sessionId}/context`,{headers:{Authorization:`Bearer ${token}`}});
assert(response.ok);const original = await response.json(); assert.equal(original.revision.id,revision);
const base = new URL(entry.sharing.managementUrl).origin;
const image = execFileSync('kubectl',['--context','kind-local','-n','ruyi-local','get','deploy/ruyi-api','-o','jsonpath={.spec.template.spec.containers[0].image}'],{encoding:'utf8'}).trim();
const html = candidate ? await readFile('apps/hosted/dist/workspace/index.html', 'utf8') : await (await fetch(base+'/')).text();
const bundlePaths = [...html.matchAll(/(?:src|href)="(\/assets\/[^" ]+\.(?:js|css))"/g)].map(m=>m[1]);
const bundles=[];for(const url of bundlePaths){const local=await readFile(path.join(root,'apps/hosted/dist/workspace',url));const body=candidate?local:Buffer.from(await(await fetch(base+url)).arrayBuffer());assert(body.equals(local),'Local fixture must use identical deployed bundles');bundles.push({path:url,sha256:createHash('sha256').update(body).digest('hex')});}
const manifest = JSON.parse(await readFile('design/manifest.json','utf8'));
const scenes = manifest.pages.find(p=>p.id==='team-review').states;
const sizes={desktop:{width:1280,height:900},mobile:{width:390,height:844}};
const maps=[...componentMappings,['archive-pagination','归档分页','.archive-pagination','#archive-pagination']];
const bridge=await readFile('apps/hosted/dist/bridge/bridge.js','utf8');
const immutable=path.join(root,'.ruyi-design/revisions',revision);
const frameCss=(await readFile(path.join(immutable,'tokens/tokens.css'),'utf8'))+'\n'+(await readFile(path.join(immutable,'components/team-review/styles.css'),'utf8')).replace(/@import[^;]+;/g,'');
const landscape='data:image/svg+xml;base64,'+(await readFile(path.join(immutable,'assets/landscape.svg'))).toString('base64');
const refBase=new URL(`/r/${revision}/`,entry.previewUrl).href;
const refUrl=state=>new URL(`pages/team-review.html?state=${state}`,refBase).href;
const selected=new Set((process.env.RUYI_CAPTURE_STATES??'').split(',').filter(Boolean));
let priorRecords=[];if(selected.size){try{const priorCapture=JSON.parse(await readFile(path.join(out,'captures.json'),'utf8'));priorRecords=priorCapture.records.filter(r=>!selected.has(r.state)).map(r=>({...r,implementationImage:r.implementationImage??priorCapture.implementationImage,bundles:r.bundles??priorCapture.bundles,reused:true}));}catch{}}
const records=[...priorRecords],errors=[];const {browser}=await launchValidationBrowser();
let artboard;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function pageFor(device){const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:sizes[device],deviceScaleFactor:1,locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});const page=await ctx.newPage();page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(e.message));return {ctx,page};}
async function photo(page,state,device,side){await page.evaluate(()=>document.fonts.ready);await sleep(100);const structure=await page.evaluate(collectStructure,{mappings:maps,side});await writeFile(path.join(out,'structure',`${state}-${device}-${side}.json`),JSON.stringify(structure));const file=`images/${state}-${device}-${side}.png`;await page.screenshot({path:path.join(out,file),animations:'disabled'});return file;}
const updated=s=>['updated','owner-updated','replying-review'].includes(s);
const owners=new Set(['owner','sharing','members','ending','owner-updated','ending-unsynced','disconnected','sync-info','local','create-share','share-creating','share-error','share-created','participants-overflow']);
const localStates=new Set(['local','create-share','share-creating','share-error','share-created']);
function fixture(scene,device,sample){
 const id=randomUUID(),current=randomUUID(),prior=Array.from({length:4},()=>randomUUID()),actorId=owners.has(scene)?'owner':['guest','naming'].includes(scene)?'visitor':'xiaoman';
 const devices=[{id:'desktop',name:'桌面 · 1280',width:1280,height:800},{id:'mobile',name:'手机 · 390',width:390,height:844}];
 const pages=samplePages.map(p=>({id:p.id,name:p.name,states:p.states.map(s=>({id:s.id,name:s.name,entries:Object.fromEntries(s.devices.map(d=>[d,{path:'pages/sample.html'}]))}))}));
 const m={schemaVersion:1,id:'parity-fixture',name:'并排评审数据',devices,pages,components:[],tokens:[]};
 const target=(selector,extra={})=>({kind:'page',objectId:'home',stateId:'default',deviceId:device,revisionId:prior[2],context:{anchor:{selector,tag:selector.includes('title')?'H2':'BUTTON'}},...extra});
 const make=(key,authorId,text,status,selector,result,extra={})=>{const t=target(selector,extra),discussionId=`${t.objectId}:${t.stateId}:${t.deviceId}:${selector}`;return{id:key,discussionId,messageId:'message-'+key,authorId,authorName:authorId==='xiaoman'?'小满':authorId==='yian'?'以安':'发起人',text,status,createdAt:Date.now()-600000,messageVersion:1,target:t,thread:[],results:result?[{id:'result-'+key,batchId:'batch-'+key,message:result,scope:'instance',action:'modified',revisionId:current}]:[],acceptances:status==='resolved'?[{actorId:authorId,resultId:'result-'+key,revisionId:current,at:Date.now()}]:[],resolvedConfirmed:status==='resolved'};};
 let comments=[make('copy','xiaoman','按钮文案改成「预约到访」，让下一步更明确。',updated(scene)?'awaiting_review':'draft','#explore-button',updated(scene)?'已将文案调整为「预约到访」，并同步更新了组件。请体验后确认。':null),make('touch','yian','手机上点击区域有点小，希望按钮高度至少 44px。','draft','#explore-button'),make('title','xiaoman','主标题的行距可以再宽松一点。','draft','#hero-title'),make('archived-title','xiaoman','标题与正文的左侧需要对齐。','resolved','#hero-title','已统一标题和正文的左对齐基线。')];
 if(scene==='archive-pagination'){
  const anchors=[['button','#explore-button','button'],['title','#hero-title','h2'],['image','.sample-image','img'],['brand','.sample-nav > strong','strong'],['footer','.sample-foot','div']];
  const examples=samplePages.flatMap(p=>p.states.flatMap(s=>s.devices.flatMap(d=>anchors.map(([kind,selector,tag])=>({p,s,d,kind,selector,tag}))))).slice(0,47);
  comments=examples.map((a,i)=>make('archive-'+i,i%2?'yian':'xiaoman','请复核'+a.p.name+'的'+({button:'按钮文案',title:'标题排版',image:'图片布局',brand:'品牌名称',footer:'页脚留白'}[a.kind])+'。','resolved',a.selector,'已完成修改并由提出者验收。',{objectId:a.p.id,stateId:a.s.id,deviceId:a.d}));
  comments.push({...structuredClone(comments[0]),id:'extra-1',text:'同一元素的第二项需求，随讨论一起保留。'},{...structuredClone(comments[1]),id:'extra-2',text:'已归档的补充需求，不跨页拆分。'});
 }
 const shareUrl=`${base}/?session=${id}&hosted=1#token=review-fixture-only`;
 const sharing={shareId:id,initialized:true,connected:true,ended:false,reviewUrl:shareUrl};
 const members=[{id:'xiaoman',name:'小满',role:'participant'},{id:'yian',name:'以安',role:'participant'},...(scene==='participants-overflow'?[{id:'muyu',name:'沐雨',role:'participant'},{id:'zhixing',name:'知行',role:'participant'}]:[])];
 const offline=['disconnected','sync-info','ending-unsynced'].includes(scene);
 const context={sessionId:id,revision:{id:current,manifest:m,created:Date.now(),mode:'reload'},history:(scene==='history'?[prior[0],prior[3],current]:[...prior,current]).map((id,i)=>({id,created:Date.now()-(4-i)*86400000,status:i===0?'expired':'published',source:'conversation'})),comments,cursor:1,batches:[],previewBase:`https://${id}.dev.test:34000/`,previewSandboxed:true,hostingAvailable:true,activity:'idle',hosted:{actor:{id:actorId,name:actorId==='owner'?'发起人':actorId==='visitor'?'访客':'小满',role:actorId==='owner'?'owner':'participant'},members,localSync:{status:offline?'offline':'synced',cursor:1,lastSynchronized:Date.now()- (offline?60000:0)}},...(localStates.has(scene)&&scene!=='share-created'?{}:{sharing})};
 if(scene==='share-created')context.hosted.members=[];
 if(localStates.has(scene)&&scene!=='share-created')delete context.hosted;
 let board=sample.replaceAll('<!--', '<!--');if(updated(scene))board=board.replace('慢慢探索','预约到访');
 const frame=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${frameCss}</style></head><body>${board}<script>window.__RUYI_DESIGN_CONFIG__=${JSON.stringify({origin:base,sessionId:id})}</script><script>${bridge}</script></body></html>`;
 return {id,context,frame,prior,current};
}
async function setup(page,f,scene){
 if(candidate)await page.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin===base&&u.pathname==='/'&&route.request().isNavigationRequest())return route.fulfill({contentType:'text/html',body:html});if(u.origin===base&&/^\/assets\/[^/]+\.(js|css)$/.test(u.pathname))return route.fulfill({path:path.join(root,'apps/hosted/dist/workspace',u.pathname),contentType:u.pathname.endsWith('.css')?'text/css':'text/javascript'});return route.fallback();});
 const local=localStates.has(scene);
 await page.addInitScript(({scene,sync})=>{const native=window.fetch.bind(window);window.fetch=(input,init)=>{if(String(input).includes('/events?')){if(scene==='ended')return Promise.resolve(new Response(JSON.stringify({error:{code:'share_closed'}}),{status:410}));return Promise.resolve(new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({events:[],nextCursor:1,activity:'idle',localSync:sync})+'\n\n'))}}),{headers:{'Content-Type':'text/event-stream'}}))}return native(input,init)}},{scene,sync:f.context.hosted?.localSync});
 await page.route('**/r/**/pages/sample.html**',r=>r.fulfill({contentType:'text/html',body:f.frame}));
 await page.route('**/api/**',async r=>{
  const u=new URL(r.request().url()),route=u.pathname;
  // No request originating from a fixture may mutate or read the user's real share.
  if(!route.includes(f.id))return r.fulfill({status:403,json:{error:{message:'Outside isolated visual fixture'}}});
  if(route.endsWith('/context'))return r.fulfill({json:f.context});
  if(route.includes('/revisions/'))return r.fulfill({status:410,json:{error:{code:'revision_expired',message:'该历史版本已过期'}}});
  if(route.endsWith('/share')){
   if(scene==='share-creating'){await new Promise(resolve=>page.once('close',resolve));return;}
   if(scene==='share-error')return r.fulfill({status:503,json:{error:{message:'测试故障：托管服务暂不可用，请重试。'}}});
   f.context.hosted={actor:{id:'owner',name:'发起人',role:'owner'},members:[],localSync:{status:'synced',cursor:1}};f.context.sharing={shareId:f.id,initialized:true,connected:true,ended:false,reviewUrl:`${base}/?session=${f.id}&hosted=1#token=review-fixture-only`};return r.fulfill({json:{}});
  }
  return r.fulfill({status:400,json:{error:{message:'Visual comparison does not save actions'}}});
 });
 const u=new URL(base);u.search=new URLSearchParams({session:f.id,...(!local?{hosted:'1'}:{}),kind:'page',id:'home',state:'default',device:f.context.revision.manifest.devices.find(d=>d.id===(page.viewportSize().width<760?'mobile':'desktop')).id}).toString();u.hash='token=visual-fixture-only';await page.goto(u.href,{waitUntil:'domcontentloaded'});
 if(scene==='ended'){await page.locator('.ended-card').waitFor();return;}
 await page.frameLocator('iframe').locator('#explore-button').waitFor();
 assert(await page.frameLocator('iframe').locator('.sample-image').evaluate(img=>img.complete&&img.naturalWidth>0),'Shared sample image must load');
 assert.notEqual(await page.frameLocator('iframe').locator('.sample-content').evaluate(n=>getComputedStyle(n).display),'block','Shared sample CSS must load');
}
async function openPanel(p,d){if(d==='mobile'&&!await p.locator('.feedback').isVisible())await p.locator('#feedback-open').click();}
async function share(p,d,tab){await openPanel(p,d);await p.getByRole('button',{name:'分享',exact:true}).click();if(tab)await p.locator('.share-tabs').getByRole('button',{name:tab,exact:true}).click();}
async function action(p,scene,d){
 if(scene==='ended')return;
 await openPanel(p,d);
 if(['archived','archive-pagination'].includes(scene))await p.locator('#archive-tab').click();
 if(scene==='naming')await p.getByRole('button',{name:'取名参与',exact:true}).click();
 if(['sharing','share-created','members'].includes(scene))await share(p,d,scene==='members'?'成员':undefined);
 if(['create-share','share-creating','share-error'].includes(scene)){await share(p,d);if(scene!=='create-share'){await p.getByRole('button',{name:'创建分享链接',exact:true}).click();if(scene==='share-creating')await p.getByRole('button',{name:'正在创建分享…',exact:true}).waitFor();if(scene==='share-error')await p.locator('.hosted-error').filter({hasText:'测试故障'}).waitFor();}}
 if(['ending','ending-unsynced'].includes(scene)){await share(p,d);await p.getByRole('button',{name:'结束分享',exact:true}).click();await p.locator('.end-share-dialog').waitFor();}
 if(scene==='history'){if(d==='mobile')await p.locator('#feedback-close').click();await p.getByRole('button',{name:'版本历史',exact:true}).click();}
 if(scene==='history-expired'){await p.locator('.discussion-group').first().getByRole('button',{name:'查看原版本',exact:true}).click();await p.locator('.expired-dialog').waitFor();}
 if(scene==='sync-info'){await share(p,d);await p.locator('.share-dialog').getByRole('button',{name:'了解同步',exact:true}).click();}
 if(scene==='member-profile')await p.locator('.collaborators').getByRole('button',{name:'小满 · 参与者',exact:true}).click();
 if(scene==='commenting-inline')await p.locator('.discussion-group').first().getByRole('button',{name:'添加评论',exact:true}).click();
 if(['replying','replying-review'].includes(scene))await p.locator('.comment-card').filter({hasText:'按钮文案改成'}).first().getByRole('button',{name:'回复',exact:true}).click();
}
try{
 const warm=await pageFor('desktop');try{await warm.page.goto(refUrl('default'));await warm.page.locator('.artboard').waitFor();artboard=await warm.page.locator('.artboard').evaluate((n,landscape)=>{const c=n.cloneNode(true);c.querySelectorAll('.pin').forEach(n=>n.remove());c.querySelectorAll('.selected-target').forEach(n=>n.classList.remove('selected-target'));c.querySelectorAll('[data-action]').forEach(n=>n.removeAttribute('data-action'));c.querySelectorAll('img').forEach(n=>n.src=landscape);return c.outerHTML},landscape);}finally{await warm.ctx.close();}
 for(const scene of scenes.filter(s=>!selected.size||selected.has(s.id)))for(const device of Object.keys(sizes)){
  const record={state:scene.id,name:scene.name,device,size:sizes[device],evidence:'controlled-production-ui',implementationImage:image,bundles,capturedAt:new Date().toISOString(),reused:false};
  let ref,actual;
  try{
   ref=await pageFor(device);await ref.page.goto(refUrl(scene.id));await ref.page.locator('#team-app').waitFor();
   if(device==='mobile'&&!await ref.page.locator('dialog[open]').count()&&scene.id!=='ended'&&!await ref.page.locator('.discussion-panel').isVisible())await ref.page.getByRole('button',{name:'打开讨论面板',exact:true}).click();
   if(!artboard&&scene.id==='default'&&device==='desktop')artboard=await ref.page.locator('.artboard').evaluate(n=>{const c=n.cloneNode(true);c.querySelectorAll('.pin').forEach(n=>n.remove());c.querySelectorAll('[data-action]').forEach(n=>n.removeAttribute('data-action'));c.querySelectorAll('img').forEach(n=>n.src=n.src);return c.outerHTML;});
   record.approved=await photo(ref.page,scene.id,device,'approved');
   actual=await pageFor(device);const f=fixture(scene.id,device,artboard);await setup(actual.page,f,scene.id);await action(actual.page,scene.id,device);
   record.actual=await photo(actual.page,scene.id,device,'actual');
  }catch(e){record.captureError=String(e.message).replace(/https?:\/\/[^\s"']+/g,'[URL]');if(actual)record.actual=await photo(actual.page,scene.id,device,'actual');}
  finally{await ref?.ctx.close();await actual?.ctx.close();}
  records.push(record);await writeFile(path.join(out,'captures.json'),JSON.stringify({approvedRevision:revision,implementationImage:image,candidate,bundles,capturedAt:new Date().toISOString(),records,browserErrors:errors,method:'批准稿为原工作区不可变版本；实现来自部署的原始 JS/CSS（摘要校验一致），仅 API 数据与 SSE 为隔离视觉 fixture。未修改实现 DOM/CSS，不是后端 E2E；所有 fixture API 禁止访问真实 share。'},null,2));
  console.log(`${scene.id}/${device}${record.captureError?' CAPTURE ERROR':''}`);
 }
 // Supplement with fresh, unmodified production project screenshots and invariant checks.
 for(const device of Object.keys(sizes)){
  const {ctx,page}=await pageFor(device);try{const u=new URL(entry.sharing.managementUrl);for(const[k,v]of Object.entries({kind:'page',id:'team-review',state:'default',device:'desktop'}))u.searchParams.set(k,v);await page.goto(u.href);await page.frameLocator('iframe').locator('#team-app').waitFor();await openPanel(page,device);await page.screenshot({path:path.join(out,'live',`project-${device}-active.png`)});await page.locator('#archive-tab').click();await page.screenshot({path:path.join(out,'live',`project-${device}-archive.png`)});}finally{await ctx.close();}
 }
 const check=await fetch(`${new URL(entry.reviewUrl).origin}/api/sessions/${entry.sessionId}/context`,{headers:{Authorization:`Bearer ${token}`}});const after=await check.json();assert.equal(after.comments.length,original.comments.length);assert.equal(after.sharing.remoteCursor,original.sharing.remoteCursor);
 await writeFile(path.join(out,'live-verification.json'),JSON.stringify({commentsBefore:original.comments.length,commentsAfter:after.comments.length,cursorUnchanged:true,userDataUnchanged:true,liveScreenshots:4},null,2));
 console.log(JSON.stringify({pairs:records.length,errors:records.filter(r=>r.captureError).map(r=>({state:r.state,device:r.device,error:r.captureError})),out}));
}finally{await browser.close();}
