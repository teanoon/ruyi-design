import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,rename} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {launchValidationBrowser} from '../../packages/mcp/dist/packages/mcp/src/core/browser/index.js';
import {HOSTED_ACCOUNT_PATH,HOSTED_SERVICE_ORIGIN} from '../../packages/mcp/dist/packages/mcp/src/contracts/hosted-service-origin.js';
import {writeReport} from './report.mjs';
import {accountFixture} from './hosted-account-fixture.mjs';

// This runner owns only its freshly created shares. No workload restart or port forwarding.
const base='https://ruyi.dev.test:34000', context='kind-local', namespace='ruyi-local';
const runId=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,6);
const directory=path.resolve('artifacts/hosted-e2e',runId);
await mkdir(path.join(directory,'videos'),{recursive:true});await mkdir(path.join(directory,'screenshots'));
const result={runId,status:'running',startedAt:new Date().toISOString(),command:'NODE_EXTRA_CA_CERTS=/tmp/ruyi-local/gateway-ca.crt npm run test:e2e',environment:{context,namespace,origin:base},steps:[],videos:[],cleanup:{summary:'尚未执行'}};
const secrets=new Set(),roles=new Map(),created=[];let root,design,browser,client,transport,info,share,owner,ownerWeb,ownerKeyId,foreignAccount,foreignKey,invitation,actorA,actorB,batch,lease,published,initialRevision,savedLocalCount;
const errors=[];
const redact=value=>{let text=String(value);for(const secret of secrets)if(secret)text=text.replaceAll(secret,'[REDACTED]');return text.replace(/(?:token|invitation|__ruyi_preview)=[^\s&"'<>]+/g,'credential=[REDACTED]').replace(/Bearer\s+\S+/g,'Bearer [REDACTED]');};
const remember=value=>{if(value)secrets.add(value);return value;};
const kubectl=args=>execFileSync('kubectl',['--context',context,'-n',namespace,...args],{encoding:'utf8',timeout:60000,maxBuffer:2*1024*1024});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label,timeout=30000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{if(await fn())return;}catch(e){last=e;}await sleep(150);}throw new Error(`${label}${last?': '+redact(last.message):''}`);}
const accounts=accountFixture({base,kubectl,until,remember});
async function api(route,credential,body,method=body?'POST':'GET'){
 for(let attempt=0;attempt<8;attempt++){
  const identity=typeof credential==='string'?{Authorization:`Bearer ${credential}`}:{Cookie:credential.cookie,'X-Ruyi-CSRF':credential.csrf,Origin:base};
  const response=await fetch(base+HOSTED_ACCOUNT_PATH+route,{method,headers:{...identity,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(30000)});
  const data=await response.json();if(response.status===429&&data.error?.code==='rate_limited'&&attempt<7){console.log('API rate limit: retrying the same operation in 10s');await sleep(10000);continue;}return{status:response.status,data};
 }
}
const snapshot=async()=>{const r=await api(`/api/shares/${share}/snapshot`,owner);assert.equal(r.status,200,redact(JSON.stringify(r.data)));return r.data;};
const command=(action,fields={},credential=owner,operationId=randomUUID())=>api(`/api/shares/${share}/commands`,credential,{protocolVersion:1,shareId:share,operationId,action,...fields});
async function okCommand(...args){const r=await command(...args);assert.equal(r.status,200,redact(JSON.stringify(r.data)));return r.data;}
async function connect(){transport=new StdioClientTransport({command:process.execPath,args:['--import',path.resolve('tests/e2e/hosted-key-fixture.mjs'),path.resolve('packages/mcp/dist/packages/mcp/src/cli/index.js'),'mcp'],env:{...process.env,RUYI_E2E_CREDENTIAL_DIRECTORY:path.join(root,'credentials')},stderr:'pipe'});client=new Client({name:'hosted-e2e-video',version:'1'});await client.connect(transport);assert.equal((await client.listTools()).tools.length,9);}
async function disconnect(){await client?.close();await transport?.close();client=undefined;transport=undefined;}
async function call(name,args={}){
 for(let attempt=0;attempt<8;attempt++){
  const r=await client.callTool({name,arguments:{...(info&&name!=='ruyi_design_start_review'?{sessionId:info.sessionId}:{}),...args}},undefined,{timeout:120000});const raw=r.content[0].text;
  if(r.isError&&raw.includes('rate_limited')&&attempt<7){console.log('MCP rate limit: retrying the same idempotency key in 10s');await sleep(10000);continue;}
  assert(!r.isError,redact(raw));return JSON.parse(raw);
 }
}
const localContext=()=>call('ruyi_design_get_review_context');
async function newRole(role,label,viewport={width:1440,height:1000}){
 const startedAt=Date.now(),ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport,recordVideo:{dir:path.join(directory,'videos'),size:viewport}});
 // Redact only secret-bearing readonly link text. No API, SSE, user data or interaction replacement.
 await ctx.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{const style=document.createElement('style');style.textContent='dialog input[readonly]{color:transparent!important;text-shadow:none!important;caret-color:transparent!important;background:repeating-linear-gradient(0deg,#e6eee8,#e6eee8 4px,#f4f7f4 4px,#f4f7f4 8px)!important}';document.head.append(style);}));
 const page=await ctx.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(redact(e.message)));
 roles.set(role,{role,label,ctx,page,startedAt,viewport,video:page.video(),closed:false});return page;
}
async function closeRole(role){const r=roles.get(role);if(!r||r.closed)return;await r.ctx.close();r.closed=true;const file=`videos/${role}.webm`;await r.video.saveAs(path.join(directory,file));const original=await r.video.path();if(original!==path.join(directory,file))await rm(original,{force:true});result.videos.push({role,label:r.label,file,startedAt:r.startedAt,width:r.viewport.width,height:r.viewport.height});}
async function evidenceShot(role,label){const file=`screenshots/${String(result.steps.length).padStart(2,'0')}-${role}-${label}.png`;await page(role).screenshot({path:path.join(directory,file)});result.steps.at(-1).screenshots.push({role,file});}
const page=role=>roles.get(role).page;
const card=(p,text)=>p.locator('.comment-card').filter({has:p.getByText(text,{exact:true})});
const isElement=(r,id)=>r.target.context.anchor?.reviewId===id||r.target.context.anchor?.selector?.includes('#'+id);
const groups=p=>p.locator('.discussion-group').evaluateAll(nodes=>nodes.map(n=>n.dataset.discussionId));
async function select(p,id){const frame=p.frameLocator('iframe'),element=frame.locator(`#${id}`);await element.waitFor();const frameBox=await p.locator('iframe').boundingBox(),width=Number(await p.locator('iframe').getAttribute('width'));const box=await element.evaluate(n=>{const r=n.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};});await p.mouse.click(frameBox.x+(box.x+box.width/2)*frameBox.width/width,frameBox.y+(box.y+box.height/2)*frameBox.width/width);}
async function save(p,text,reply=false){await p.getByLabel('评论内容',{exact:true}).fill(text);await p.getByRole('button',{name:reply?'保存回复':'保存评论',exact:true}).click();await p.locator('#composer').waitFor({state:'hidden'});}
async function join(p,name){await p.getByRole('button',{name:'取名参与',exact:true}).click();await p.getByLabel('你的名字',{exact:true}).fill(name);await p.getByRole('button',{name:'加入评审',exact:true}).click();await p.locator('dialog').waitFor({state:'hidden'});await until(()=>p.evaluate(id=>!!localStorage.getItem(`ruyi-hosted:${id}:identity`),share),'匿名身份持久保存');const credential=remember(await p.evaluate(id=>localStorage.getItem(`ruyi-hosted:${id}:identity`),share));assert(credential);const r=await api(`/api/shares/${share}/snapshot`,credential);assert.equal(r.status,200);return{...r.data.actor,credential};}
async function writePrototype(version){await writeFile(path.join(design,'index.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>E2E 团队评审</title><style>body{font:16px system-ui;padding:28px;background:#f6f5f0;color:#214a3a}header{display:flex;gap:18px;align-items:center}button{border:1px solid #95b5a0;border-radius:8px;background:white;padding:12px 18px;min-height:44px}main{display:grid;grid-template-columns:repeat(8,1fr);gap:10px;margin-top:24px}input{padding:10px}</style><body><h1>团队评审 · 第 ${version} 版</h1><header><button id="save" data-review-id="save">${version===1?'保存方案':'保存新方案'}</button><button id="other" data-review-id="other">预览方案</button><button id="later" data-review-id="later">补充方案</button><label>体验输入 <input id="name"></label></header><main>${Array.from({length:47},(_,i)=>`<button id="item-${i}" data-review-id="item-${i}">项目 ${i+1}</button>`).join('')}</main></body></html>`);}
async function processPending(key,version){const before=await localContext();const b=await call('ruyi_design_prepare_update',{idempotencyKey:`prepare-${key}`});const claimed=await call('ruyi_design_claim_batch',{batchId:b.id,owner:'e2e-test-agent',idempotencyKey:`claim-${key}`});remember(claimed.leaseToken);for(const item of b.items)await call('ruyi_design_update_feedback',{batchId:b.id,leaseToken:claimed.leaseToken,commentId:item.id,action:'modified',message:'按本轮测试需求更新并验证',scope:'instance',idempotencyKey:`result-${key}-${item.id}`});await writePrototype(version);return call('ruyi_design_publish_revision',{batchId:b.id,leaseToken:claimed.leaseToken,idempotencyKey:`publish-${key}`,expectedBaseRevision:before.revision.id});}
const steps=[];
function scenario(title,description,roleNames,run,evidence){steps.push({title,description,roles:roleNames,run,evidence});}
scenario('环境与存储前置检查','验证固定官方开发网关、kind-local/ruyi-local、工作负载、镜像及真实存储可用性。',[],async()=>{
 assert.equal(HOSTED_SERVICE_ORIGIN,base,'Run npm run build:local before E2E');assert.equal(HOSTED_ACCOUNT_PATH,'/membership');assert(process.env.NODE_EXTRA_CA_CERTS,'Trust the local gateway CA');
 const pods=JSON.parse(kubectl(['get','pods','-o','json']));result.environment.workloads=pods.items.filter(p=>/ruyi-membership-(api|worker|objects|postgres)-/.test(p.metadata.name)).map(p=>({name:p.metadata.name,images:p.spec.containers.map(c=>c.image),imageIDs:(p.status.containerStatuses??[]).map(c=>c.imageID),ready:p.status.containerStatuses?.every(c=>c.ready)}));assert(result.environment.workloads.length>=4);assert(result.environment.workloads.every(p=>p.ready));
 result.environment.storage=kubectl(['exec','deploy/ruyi-membership-objects','--','df','-h','/data']).trim();const health=await fetch(base+HOSTED_ACCOUNT_PATH+'/health/ready');assert.equal(health.status,200);
 const html=await(await fetch(base+'/')).text();const assets=[...new Set([...html.matchAll(/(?:src|href)="\/membership(\/assets\/[^"]+\.(?:js|css))"/g)].map(m=>m[1]))];
 assert(assets.some(file=>file.endsWith('.js'))&&assets.some(file=>file.endsWith('.css')),'Membership portal needs a JS entry and stylesheet');
 result.environment.frontendIntegrity=[];for(const file of assets){const remote=Buffer.from(await(await fetch(base+HOSTED_ACCOUNT_PATH+file)).arrayBuffer()),local=await readFile(path.join('apps/hosted/dist/workspace',file)).catch(()=>undefined);assert(local&&remote.equals(local),'Deployed membership JS/CSS must match the local test build');result.environment.frontendIntegrity.push({file,sha256:createHash('sha256').update(remote).digest('hex'),matchesLocal:true});}

 root=await mkdtemp(path.join(os.tmpdir(),'ruyi-hosted-e2e-'));design=path.join(root,'design');await mkdir(design);await writeFile(path.join(design,'manifest.json'),JSON.stringify({schemaVersion:1,id:'e2e-video',name:'E2E 团队验收',devices:[{id:'desktop',name:'桌面',width:1000,height:700}],pages:[{id:'home',name:'团队评审',states:[{id:'default',name:'默认',entries:{desktop:{path:'index.html'}}}]}]}));await writePrototype(1);
 const primary=await accounts.register('隔离发起人','owner');ownerWeb=primary.auth;const configured=await accounts.key(ownerWeb,path.join(root,'credentials'));owner=configured.key;ownerKeyId=configured.id;
 foreignAccount=await accounts.reset(await accounts.register('隔离评审者','peer'));foreignKey=await accounts.key(foreignAccount.auth);
 await connect();({browser}=await launchValidationBrowser());
});
scenario('本地创建官方分享','从本地工作区点击创建，真实上传资源；产品不提供托管地址输入，邀请不包含管理凭证。',['local'],async()=>{
 info=await call('ruyi_design_start_review',{projectRoot:root,designRoot:design});initialRevision=info.revisionId;const p=await newRole('local','本地发起人');await p.goto(info.reviewUrl);await p.frameLocator('iframe').locator('#save').waitFor();await p.getByRole('button',{name:'分享',exact:true}).click();assert.equal(await p.locator('dialog input').count(),0);await p.getByRole('button',{name:'创建分享链接',exact:true}).click();
 await p.locator('.share-link input').waitFor({timeout:45000});info=await call('ruyi_design_start_review',{projectRoot:root,designRoot:design});const sharing=info.sharing;assert(sharing.initialized);share=sharing.shareId;invitation=remember(new URLSearchParams(new URL(sharing.reviewUrl).hash.slice(1)).get('token'));created.push({id:share,owner});assert.equal(new URL(sharing.reviewUrl).origin,base);assert.equal(new URL(sharing.reviewUrl).searchParams.get('site'),'membership');assert(!(await p.locator('.share-link input').inputValue()).includes(owner));
 const projects=await accounts.api('/membership/api/account/projects',{auth:ownerWeb});assert.equal(projects.response.status,200);const project=projects.data.projects.find(item=>item.shareId===share);assert(project);created.at(-1).projectId=project.id;assert.equal((await api(`/api/shares/${share}/snapshot`,foreignKey.key)).status,404);await p.locator('.dialog-close').click();
});
scenario('匿名访问、同名身份与浏览器记忆','两个独立浏览器均取名小满，刷新及新标签保留独立身份。官网账号可复用其评审身份，退出后旧会话失效。',['owner','a','b','a-tab','account-peer'],async()=>{
 const op=await newRole('owner','远程发起人'),a=await newRole('a','成员甲'),b=await newRole('b','成员乙');await accounts.browserSession(op.context(),ownerWeb);await op.goto(info.sharing.managementUrl);await a.goto(info.sharing.reviewUrl);await b.goto(info.sharing.reviewUrl);await a.frameLocator('iframe').locator('#save').waitFor();assert.equal(await a.locator('.comment-card').count(),0);actorA=await join(a,'小满');actorB=await join(b,'小满');assert.notEqual(actorA.id,actorB.id);await a.reload();await a.frameLocator('iframe').locator('#save').waitFor();assert.equal((await api(`/api/shares/${share}/snapshot`,actorA.credential)).data.actor.id,actorA.id);
 const tabStartedAt=Date.now(),tab=await roles.get('a').ctx.newPage(),tabVideo=tab.video();await tab.goto(base+`/share?site=membership&session=${share}&hosted=1`);await tab.getByRole('button',{name:'小满 · 参与者',exact:true}).first().waitFor();await tab.close();await tabVideo.saveAs(path.join(directory,'videos/a-tab.webm'));await rm(await tabVideo.path(),{force:true});result.videos.push({role:'a-tab',label:'成员甲新标签',file:'videos/a-tab.webm',startedAt:tabStartedAt,width:1440,height:1000});
 const peer=await newRole('account-peer','登录账号评审者');await accounts.browserSession(peer.context(),foreignAccount.auth);await peer.goto(info.sharing.reviewUrl);
 await peer.frameLocator('iframe').locator('#save').waitFor();
 const firstPeer=await api(`/api/shares/${share}/snapshot`,foreignAccount.auth);assert.equal(firstPeer.status,200);assert.equal(firstPeer.data.actor.name,'隔离评审者');assert.notEqual(firstPeer.data.actor.id,actorA.id);
 const secondPeer=await accounts.login(foreignAccount.email,foreignAccount.password);
 assert.equal((await api(`/api/shares/${share}/snapshot`,secondPeer)).data.actor.id,firstPeer.data.actor.id);
 assert.equal((await accounts.api('/membership/api/account/session',{method:'DELETE',auth:foreignAccount.auth})).response.status,204);
 assert.equal((await api(`/api/shares/${share}/snapshot`,foreignAccount.auth)).status,401);
 assert.equal((await api(`/api/shares/${share}/snapshot`,actorA.credential)).status,200);
 foreignAccount.auth=secondPeer;
 await evidenceShot('account-peer','identity');
 await closeRole('account-peer');
});
scenario('连续评论、原地展开与实时同步','甲连续评论两个元素；乙在同一元素提出独立需求；旧评论不折叠、不移到顶部，云端自动同步本地。',['a','b','owner'],async()=>{
 const a=page('a'),b=page('b');await select(a,'save');await save(a,'甲：修改保存按钮文案');await card(b,'甲：修改保存按钮文案').waitFor();await select(a,'other');await save(a,'甲：调整预览按钮留白');await card(b,'甲：调整预览按钮留白').waitFor();const order=await groups(a);assert.equal(order.length,2);assert(await card(a,'甲：修改保存按钮文案').isVisible());await select(b,'save');await b.locator('.discussion-group.selected .new-request').click();await save(b,'乙：增大保存按钮点击区域');await card(a,'乙：增大保存按钮点击区域').waitFor();assert.deepEqual(await groups(a),order);await until(async()=>{const c=await localContext();return c.comments.length===3&&c.batches.length===0&&c.activity==='idle';},'自动同步且不启动智能体');const s=await snapshot();assert.equal(s.state.discussions.length,2);assert.equal(s.state.requests.length,3);
});
scenario('本人详情、修改名字与评论归属','通过本人头像详情进入修改我的名字，真实保存后刷新仍保留身份及原评论。',['a'],async()=>{
 const a=page('a');await a.getByRole('button',{name:'小满 · 参与者',exact:true}).first().click();await a.getByRole('button',{name:'修改我的名字',exact:true}).click();await a.getByLabel('你的名字',{exact:true}).fill('小满甲');await a.getByRole('button',{name:'保存名字',exact:true}).click();await a.getByRole('button',{name:'小满甲 · 参与者',exact:true}).waitFor();await a.reload();await card(a,'甲：修改保存按钮文案').waitFor();const s=await snapshot();assert.equal(s.state.members.find(m=>m.id===actorA.id).name,'小满甲');assert.equal(s.state.requests.filter(r=>r.authorId===actorA.id).length,2);
});
scenario('编辑、越权拒绝与项目隔离','本人可以编辑；同名成员直接越权编辑、管理及同步确认被拒绝；跨项目凭证无效，预览与工作区来源隔离。',['a','b'],async()=>{
 const a=page('a');await card(a,'甲：调整预览按钮留白').getByRole('button',{name:'编辑',exact:true}).click();await save(a,'甲：调整预览按钮留白（已编辑）');const s=await snapshot(),r=s.state.requests.find(r=>r.authorId===actorA.id&&isElement(r,'save')),m=s.state.messages.find(m=>m.id===r.messageId);assert.equal((await command('edit',{messageId:m.id,expectedVersion:m.version,text:'越权覆盖'},actorB.credential)).status,403);assert.equal((await command('revoke',{participantId:actorA.id},actorB.credential)).status,403);assert.equal((await api(`/api/shares/${share}/synchronization`,actorB.credential,{cursor:s.cursor})).status,403);
 const inv=remember(randomBytes(32).toString('hex'));const second=await api('/api/shares',foreignKey.key,{protocolVersion:1,operationId:randomUUID(),name:'E2E 隔离验证',bindingId:randomUUID(),invitationCredential:inv});assert.equal(second.status,200);created.push({id:second.data.shareId,owner:foreignKey.key});assert.equal((await api(`/api/shares/${second.data.shareId}/snapshot`,actorA.credential)).status,401);
 const frameOrigin=await a.frameLocator('iframe').locator('body').evaluate(()=>location.origin);assert.notEqual(frameOrigin,base);assert.equal(await a.frameLocator('iframe').locator('body').evaluate(()=>{try{return parent.document.body!==null;}catch{return false;}}),false);assert(!(await a.locator('iframe').getAttribute('src')).includes(owner));
});
scenario('本地停止仍可评审，恢复后自动补齐','真正关闭 MCP 本地进程，乙在线回复成功；重连同一项目后补齐回复且没有自动创建批次。',['b','local-restored'],async()=>{
 await closeRole('local');await disconnect();const b=page('b');await card(b,'甲：修改保存按钮文案').getByRole('button',{name:'回复',exact:true}).click();await save(b,'本地关闭期间的在线回复',true);assert((await snapshot()).state.messages.some(m=>m.text==='本地关闭期间的在线回复'));await connect();const resumed=await call('ruyi_design_start_review',{projectRoot:root,designRoot:design});assert.equal(resumed.sessionId,info.sessionId);assert.equal(resumed.sharing.shareId,share);info=resumed;await until(async()=>{const c=await localContext();return c.comments.some(c=>c.thread.some(t=>t.text==='本地关闭期间的在线回复'))&&c.batches.length===0;},'恢复本地镜像');const p=await newRole('local-restored','恢复后的本地发起人');await p.goto(info.reviewUrl);await card(p,'甲：修改保存按钮文案').waitFor();
});
scenario('真实断网后保留输入并恢复保存','成员浏览器切为离线，保存失败不清空输入；恢复联网后重试成功，回复只有一份。',['a'],async()=>{
 const a=page('a');await card(a,'甲：修改保存按钮文案').getByRole('button',{name:'回复',exact:true}).click();await a.getByLabel('评论内容',{exact:true}).fill('断网后保留的回复');await roles.get('a').ctx.setOffline(true);await a.getByRole('button',{name:'保存回复',exact:true}).click();await until(async()=>await a.getByRole('button',{name:'保存回复',exact:true}).isEnabled(),'失败后允许重试');assert.equal(await a.getByLabel('评论内容',{exact:true}).inputValue(),'断网后保留的回复');await roles.get('a').ctx.setOffline(false);await save(a,'断网后保留的回复',true);assert.equal((await snapshot()).state.messages.filter(m=>m.text==='断网后保留的回复').length,1);
});
scenario('固定批次、重试幂等和冻结保护','MCP 固定并领取批次；重复准备返回同一批次，成员和发起人都不能改写冻结输入，后到评论保留下一轮。',['a','b','owner'],async()=>{
 batch=await call('ruyi_design_prepare_update',{idempotencyKey:'e2e-prepare'});const retry=await call('ruyi_design_prepare_update',{idempotencyKey:'e2e-prepare'});assert.equal(retry.id,batch.id);const claimed=await call('ruyi_design_claim_batch',{batchId:batch.id,owner:'e2e-test-agent',idempotencyKey:'e2e-claim'});lease=remember(claimed.leaseToken);const s=await snapshot(),r=s.state.requests.find(r=>r.authorId===actorA.id),m=s.state.messages.find(m=>m.id===r.messageId);assert.equal((await command('edit',{messageId:m.id,expectedVersion:m.version,text:'不允许改写冻结输入'},actorA.credential)).status,409);assert.equal((await command('edit',{messageId:m.id,expectedVersion:m.version,text:'发起人也不改写冻结输入'})).status,409);await select(page('b'),'later');await save(page('b'),'乙：下一轮再处理补充按钮');assert.equal((await call('ruyi_design_prepare_update',{idempotencyKey:'e2e-prepare'})).items.length,3);
});
scenario('真实 MCP 验证发布、自动更新与草稿保留','提交修改结果后通过 MCP 完整验证并上传发布；两位成员自动收到新版本，正在输入的回复保留，后到需求仍待处理。',['a','b','owner'],async()=>{
 const a=page('a');await card(a,'甲：修改保存按钮文案').getByRole('button',{name:'回复',exact:true}).click();await a.getByLabel('评论内容',{exact:true}).fill('跨发布保留的草稿');const before=await localContext();for(const item of batch.items)await call('ruyi_design_update_feedback',{batchId:batch.id,leaseToken:lease,commentId:item.id,action:'modified',message:'已调整保存文案及按钮留白',scope:'instance',idempotencyKey:`e2e-result-${item.id}`});await writePrototype(2);published=await call('ruyi_design_publish_revision',{batchId:batch.id,leaseToken:lease,idempotencyKey:'e2e-publish',expectedBaseRevision:before.revision.id});const retry=await call('ruyi_design_publish_revision',{batchId:batch.id,leaseToken:lease,idempotencyKey:'e2e-publish',expectedBaseRevision:before.revision.id});assert.equal(retry.id,published.id);for(const p of [a,page('b')])await p.frameLocator('iframe').getByRole('button',{name:'保存新方案',exact:true}).waitFor();assert.equal(await a.getByLabel('评论内容',{exact:true}).inputValue(),'跨发布保留的草稿');await save(a,'跨发布保留的草稿',true);assert.equal((await snapshot()).state.requests.find(r=>isElement(r,'later')).status,'draft');
});
scenario('独立验收、普通回复与再次修改','甲验收自己的需求不影响乙；乙不能代甲验收；普通回复保留验收，明确再次修改只重开对应需求。',['a','b','owner'],async()=>{
 const a=page('a'),b=page('b');await a.locator('#active-tab').click();await card(a,'甲：修改保存按钮文案').getByRole('button',{name:'确认解决',exact:true}).click();await until(async()=>(await snapshot()).state.requests.some(r=>r.authorId===actorA.id&&isElement(r,'save')&&r.status==='resolved'),'确认解决已提交');let s=await snapshot();const own=s.state.requests.find(r=>r.authorId===actorA.id&&isElement(r,'save')),other=s.state.requests.find(r=>r.authorId===actorB.id&&isElement(r,'save'));assert.equal(own.status,'resolved');assert.equal(other.status,'awaiting_review');assert.equal((await command('accept',{requestId:own.id,resultId:own.results.at(-1).id},actorB.credential)).status,403);await a.locator('#archive-tab').click();await card(a,'甲：修改保存按钮文案').getByRole('button',{name:'回复',exact:true}).click();await save(a,'普通回复不撤销验收',true);assert.equal((await snapshot()).state.requests.find(r=>r.id===own.id).status,'resolved');await card(a,'甲：修改保存按钮文案').getByRole('button',{name:'回复',exact:true}).click();await a.getByLabel('评论内容',{exact:true}).fill('还需再调一次');await a.locator('#reply-change').check();await a.getByRole('button',{name:'保存回复',exact:true}).click();await a.locator('#composer').waitFor({state:'hidden'});assert.equal((await snapshot()).state.requests.find(r=>r.id===own.id).status,'draft');assert.equal((await snapshot()).state.requests.find(r=>r.id===other.id).status,'awaiting_review');await a.locator('#active-tab').click();await b.locator('#active-tab').click();
});
scenario('真实归档数据与 20/20/7 分页','通过真实 API 补齐47个元素讨论，用 MCP 处理发布后验收；分页不折叠、无遗漏，跨页草稿与画布编号正确。',['a','owner'],async()=>{
 let s=await snapshot();const needed=47-s.state.discussions.length;
 for(let i=0;i<needed;i++)await okCommand('request',{target:{kind:'page',objectId:'home',stateId:'default',deviceId:'desktop',revisionId:s.state.activeRevision,context:{anchor:{selector:`#item-${i}`,reviewId:`item-${i}`,tag:'BUTTON'}}},text:`分页验收需求 ${i+1}`});
 await until(async()=>(await localContext()).comments.length===48,'批量测试数据同步',45000);await processPending('archive',3);s=await snapshot();for(const r of s.state.requests.filter(r=>r.status==='awaiting_review'))await okCommand('accept',{requestId:r.id,resultId:r.results.at(-1).id},ownerWeb);
 const a=page('a');await until(async()=>await a.locator('#archive-tab b').textContent()==='48','全部验收同步至浏览器',30000);await a.locator('#archive-tab').click();await a.locator('#archive-pagination').waitFor();await until(async()=>await a.locator('.discussion-group').count()===20,'第一页20个讨论');const ids1=await groups(a);const pager=a.locator('#archive-pagination');await card(a,'甲：修改保存按钮文案').getByRole('button',{name:'回复',exact:true}).click();await a.getByLabel('评论内容',{exact:true}).fill('跨页保留草稿');await pager.getByRole('button',{name:'下一页',exact:true}).click();const ids2=await groups(a);assert.equal(ids2.length,20);await pager.getByRole('button',{name:'下一页',exact:true}).click();const ids3=await groups(a);assert.equal(ids3.length,7);assert.equal(new Set([...ids1,...ids2,...ids3]).size,47);assert(await pager.getByRole('button',{name:'下一页',exact:true}).isDisabled());
 await a.frameLocator('iframe').locator(`[data-ruyi-discussion="${ids1[0]}"]`).click();await a.locator(`.discussion-group.selected[data-discussion-id="${ids1[0]}"]`).waitFor();assert.deepEqual(await groups(a),ids1);await card(a,'甲：修改保存按钮文案').getByRole('button',{name:'回复',exact:true}).click();assert.equal(await a.getByLabel('评论内容',{exact:true}).inputValue(),'跨页保留草稿');await save(a,'跨页保留草稿',true);
},'真实 API 准备批量需求；MCP 验证发布；真实浏览器分页、草稿与定位');
scenario('历史查看与远程版本淘汰','真实历史保留原画布和草稿；发布至超出当前保留窗口，过期提示明确，相关归档自动清理并同步本地，进行中需求保留。',['a','owner'],async()=>{
 const a=page('a');await a.getByRole('button',{name:'版本历史',exact:true}).click();await a.locator('.history-row').last().click();await a.locator('#history-banner').waitFor();await a.frameLocator('iframe').getByRole('button',{name:'保存方案',exact:true}).waitFor();await a.locator('#return-latest').click();await a.locator('#history-banner').waitFor({state:'hidden'});
 const s=await snapshot(),keep=s.state.requests.find(r=>r.authorId===actorB.id);await okCommand('reopen',{requestId:keep.id});
 // Give the preceding bulk archive actions and each publication group a separate gateway rate-limit window.
 await sleep(61000);
 for(let version=4;version<=13;version++){
  if(version===9)await sleep(61000);
  await writePrototype(version);
  const c=await localContext();
  await call('ruyi_design_publish_revision',{source:'conversation',request:`E2E 历史窗口验证第${version}版`,idempotencyKey:`history-${version}`,expectedBaseRevision:c.revision.id});
  console.log(`history ${version}/13 published`);
 }
 await until(async()=>{const s=await snapshot();return s.state.revisions.find(r=>r.id===initialRevision)?.status==='expired'&&s.state.requests.length===1;},'历史淘汰并清理归档',45000);assert.equal((await snapshot()).state.requests[0].id,keep.id);await until(async()=>(await localContext()).comments.length===1,'归档删除同步到本地');await a.locator('#active-tab').click();await a.getByRole('button',{name:'版本历史',exact:true}).click();await a.locator('.history-row').last().click();await a.locator('.expired-dialog').waitFor();await evidenceShot('a','expired');await a.locator('.expired-dialog .dialog-close').click();
},'真实 MCP 分批发布并等待真实 worker 清理，保留配置与限流均采用本地 Helm 的实际设置');
scenario('手机完整交互与无横向溢出','独立手机上下文加入并评论，讨论抽屉、导航和取名可用；不只缩小桌面截图。',['mobile'],async()=>{
 const p=await newRole('mobile','手机成员',{width:390,height:844});await p.goto(info.sharing.reviewUrl);await p.locator('#feedback-open').click();const mobile=await join(p,'手机审核');await p.locator('#feedback-close').click();await select(p,'other');await save(p,'手机真实评论');if(!await p.locator('.feedback').isVisible())await p.locator('#feedback-open').click();await card(p,'手机真实评论').waitFor();await evidenceShot('mobile','comment');assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await p.locator('#feedback-close').click();await p.locator('#navigation-open').click();assert(await p.locator('.navigation').isVisible());await p.locator('#navigation-close').click();assert(await p.locator('.navigation').isHidden());assert.equal((await api(`/api/shares/${share}/snapshot`,mobile.credential)).status,200);
});
scenario('移除成员、撤销邀请与发起人审计','发起人从界面移除乙、撤销旧邀请；旧身份及旧邀请失效，既有其他成员继续可用，代操作记录实际操作者。',['owner','a','b'],async()=>{
 const op=page('owner');await op.getByRole('button',{name:'小满 · 参与者',exact:true}).click();await op.getByRole('button',{name:'移除此浏览器身份',exact:true}).click();await until(async()=>(await api(`/api/shares/${share}/snapshot`,actorB.credential)).status===401,'移除身份失效');assert.equal((await api(`/api/shares/${share}/snapshot`,actorA.credential)).status,200);
 await op.getByRole('button',{name:'分享',exact:true}).click();await op.getByRole('button',{name:'撤销分享入口',exact:true}).click();await op.getByRole('button',{name:'生成新入口',exact:true}).click();await op.locator('dialog').filter({has:op.getByRole('button',{name:'生成新入口',exact:true})}).waitFor({state:'hidden'});const r=await api(`/api/shares/${share}/join`,invitation,{protocolVersion:1,name:'旧链接不应加入',credential:remember(randomBytes(32).toString('hex'))});assert.equal(r.status,401);assert.equal((await api(`/api/shares/${share}/snapshot`,actorA.credential)).status,200);await op.locator('.share-dialog .dialog-close').click();const s=await snapshot();assert(s.state.audit.some(a=>a.action==='accept'&&a.actorId==='owner'));
});
scenario('未同步结束门禁与并发反馈保护','结束前必须勾选；确认期间停止本地并到达新评论时，旧水位结束请求被拒绝，分享仍有效。',['owner','a'],async()=>{
 await until(async()=>{const s=await snapshot();return s.state.localSync?.cursor===s.cursor;},'本地同步确认',20000);const before=await snapshot();const op=page('owner');await op.getByRole('button',{name:'分享',exact:true}).click();await op.getByRole('button',{name:'结束分享',exact:true}).click();assert(await op.getByRole('button',{name:'结束并清理',exact:true}).isDisabled());savedLocalCount=(await localContext()).comments.length;await closeRole('local-restored');await disconnect();const active=(await snapshot()).state.activeRevision;await okCommand('request',{target:{kind:'page',objectId:'home',stateId:'default',deviceId:'desktop',revisionId:active,context:{anchor:{selector:'#other',reviewId:'other',tag:'BUTTON'}}},text:'结束确认期间的新反馈'},actorA.credential);assert.equal((await command('end',{synchronizedCursor:before.cursor,discardUnsynchronized:false})).status,409);assert.equal((await snapshot()).shareId,share);await op.getByRole('button',{name:'继续评审',exact:true}).click();await op.locator('.share-dialog .dialog-close').click();
});
scenario('显式结束、旧链接终态与实际远程清理','用户界面确认结束后，旧链接与迟到写入失效；轮询真实数据库和对象存储，确保资源与正文清理。',['owner','a','mobile'],async()=>{
 const op=page('owner');await op.getByRole('button',{name:'分享',exact:true}).click();await op.getByRole('button',{name:'结束分享',exact:true}).click();await op.locator('.end-share-dialog input[type=checkbox]').check();await op.getByRole('button',{name:'结束并清理',exact:true}).click();await op.locator('.ended-card').waitFor();assert(await op.locator('#app').isHidden());assert.equal((await api(`/api/shares/${share}/snapshot`,owner)).status,410);assert.equal((await command('rename',{name:'迟到操作'},actorA.credential)).status,410);await page('a').reload();await page('a').locator('.ended-card').waitFor();
 const probe=`import {Pool} from 'pg';import {S3Client,ListObjectsV2Command} from '@aws-sdk/client-s3';const db=new Pool({connectionString:process.env.DATABASE_URL});const s3=new S3Client({endpoint:process.env.RUYI_HOSTED_S3_ENDPOINT,region:'us-east-1',forcePathStyle:true,credentials:{accessKeyId:process.env.RUYI_HOSTED_S3_KEY,secretAccessKey:process.env.RUYI_HOSTED_S3_SECRET}});const row=(await db.query('SELECT status,state FROM ruyi_shares WHERE id=$1',['${share}'])).rows[0];const objects=await s3.send(new ListObjectsV2Command({Bucket:process.env.RUYI_HOSTED_S3_BUCKET,Prefix:'${share}/'}));console.log(JSON.stringify({status:row?.status,stateCleared:row?.state===null,objects:objects.KeyCount}));await db.end();`;
 await until(async()=>{const text=execFileSync('kubectl',['--context',context,'-n',namespace,'exec','-i','deploy/ruyi-membership-api','--','node','--input-type=module'],{input:probe,encoding:'utf8',timeout:20000});const d=JSON.parse(text);result.environment.erasure=d;return d.status==='deleted'&&d.stateCleared&&d.objects===0;},'真实远程清理完成',45000);
});
scenario('本地记录保留与再次分享隔离','结束后恢复本地进程，已同步记录仍保留；显式再次分享创建新空间，旧评论不自动迁移。',['local-after-end'],async()=>{
 await connect();info=await call('ruyi_design_start_review',{projectRoot:root,designRoot:design});await until(async()=>(await localContext()).sharing?.ended===true,'本地确认旧分享结束');assert.equal((await localContext()).comments.length,savedLocalCount);assert(savedLocalCount>0);const p=await newRole('local-after-end','结束后保留的本地记录');await p.goto(info.reviewUrl);await p.frameLocator('iframe').locator('#save').waitFor();await evidenceShot('local-after-end','retained');
 info=await call('ruyi_design_start_review',{projectRoot:root,designRoot:design,share:true});assert.notEqual(info.sharing.shareId,share);const nextOwner=owner;remember(new URLSearchParams(new URL(info.sharing.reviewUrl).hash.slice(1)).get('token'));created.push({id:info.sharing.shareId,owner:nextOwner});assert.equal((await localContext()).comments.length,0);assert.equal((await api(`/api/shares/${share}/snapshot`,owner)).status,410);assert.equal((await api(`/api/shares/${info.sharing.shareId}/snapshot`,nextOwner)).data.state.requests.length,0);
});
scenario('清理中断、历史关联与备份恢复不复活','使用同一部署代码及真实 PostgreSQL/S3，在独立 schema 和测试桶中验证中断重放、混合讨论保护及备份恢复。',[],async()=>{
 const code=await readFile('tests/integration/archive-retention-k8s.mjs','utf8');const output=execFileSync('kubectl',['--context',context,'-n',namespace,'exec','-i','deploy/ruyi-membership-api','--','node','--input-type=module'],{input:code,encoding:'utf8',timeout:120000,maxBuffer:1024*1024});const line=output.trim().split('\n').findLast(l=>l.startsWith('{'));const d=JSON.parse(line);assert(d.passed);assert(d.crashReplayed&&d.backupCannotResurrect&&d.replayCannotResurrect);result.environment.retentionRecovery=d;
},'服务集成测试，无浏览器视频；独立 schema 与三个测试桶，执行后自行清理');


scenario('发布失败、并发冲突与清理恢复','真实数据库及对象存储验证不完整候选保护、并发发布单赢家、幂等写入、新服务连接保留数据、关停拒绝迟到上传、失败清理重试及结束后备份不复活。',[],async()=>{
 const code=await readFile('tests/integration/hosted-resilience-k8s.mjs','utf8');const output=execFileSync('kubectl',['--context',context,'-n',namespace,'exec','-i','deploy/ruyi-membership-api','--','node','--input-type=module'],{input:code,encoding:'utf8',timeout:120000,maxBuffer:1024*1024});const d=JSON.parse(output.trim().split('\n').findLast(l=>l.startsWith('{')));assert(d.passed);result.environment.resilience=d;
},'服务集成测试，无浏览器录像；独立 schema/桶；重建服务实例及连接池，不重启共享工作负载');

let failure;
try{
 for(const definition of steps){const step={title:definition.title,description:definition.description,roles:definition.roles,evidence:definition.evidence,startedAt:Date.now(),status:'not_run',screenshots:[]};result.steps.push(step);console.log(`START ${result.steps.length}: ${step.title}`);
  try{await definition.run();step.status='passed';}catch(error){step.status=result.steps.length===1?'blocked':'failed';step.error=redact(error.stack??error);failure=error;}
  for(const role of step.roles){const r=roles.get(role);if(r&&!r.closed&&!r.page.isClosed()){const file=`screenshots/${String(result.steps.length).padStart(2,'0')}-${role}.png`;try{await r.page.screenshot({path:path.join(directory,file),timeout:5000});step.screenshots.push({role,file});}catch{}}}
  step.durationMs=Date.now()-step.startedAt;console.log(`${step.status.toUpperCase()}: ${step.title}`);await writeReport(directory,result);if(failure)break;
 }
}catch(error){failure=error;}
finally{
 for(const definition of steps.slice(result.steps.length))result.steps.push({title:definition.title,description:definition.description,roles:definition.roles,evidence:definition.evidence,status:'not_run'});
 const cleanupErrors=[];
 if(client&&info){try{const last=await localContext(),sharing=last.sharing;if(sharing?.initialized&&!sharing.ended&&!created.some(s=>s.id===sharing.shareId)){if(owner)created.push({id:sharing.shareId,owner});}}catch{}}
 for(const createdShare of created){try{const r=await api(`/api/shares/${createdShare.id}/commands`,createdShare.owner,{protocolVersion:1,shareId:createdShare.id,operationId:randomUUID(),action:'end',synchronizedCursor:0,discardUnsynchronized:true});if(![200,410].includes(r.status))cleanupErrors.push('测试分享清理返回 '+r.status);}catch(e){cleanupErrors.push(redact(e.message));}}
 if(!cleanupErrors.length)for(const id of new Set(created.flatMap(item=>item.projectId?[item.projectId]:[]))){
  try{
   const deleted=await accounts.api('/membership/api/account/projects/'+id,{method:'DELETE',auth:ownerWeb,body:{confirm:true,discardUnsynchronized:true}});
   assert([200,404].includes(deleted.response.status),'仅清理本轮首次上传创建的项目');
  }catch(error){cleanupErrors.push(redact(error.message));}
 }
 if(!cleanupErrors.length)for(const [id,auth,key] of [[ownerKeyId,ownerWeb,owner],[foreignKey?.id,foreignAccount?.auth,foreignKey?.key]]){
  if(!id||!auth)continue;
  try{
   const revoked=await accounts.api('/membership/api/account/keys/'+id,{method:'DELETE',auth});
   assert.equal(revoked.response.status,204,'测试 Key 必须撤销');
   assert.equal((await api('/api/account/plugin/identity',key)).status,401);
  }catch(error){cleanupErrors.push(redact(error.message));}
 }
 await disconnect().catch(e=>cleanupErrors.push(redact(e.message)));for(const role of roles.keys())await closeRole(role).catch(e=>cleanupErrors.push(redact(e.message)));await browser?.close();if(cleanupErrors.length){await writeFile(path.join(os.tmpdir(),`ruyi-hosted-e2e-pending-${runId}.json`),JSON.stringify({runId,root,created}),{mode:0o600});}else if(root)await rm(root,{recursive:true,force:true});
 result.cleanup={summary:cleanupErrors.length?'清理存在失败，请查看错误':'仅结束本轮创建的分享，关闭测试浏览器及 MCP，删除临时项目；保留视频和截图。',errors:cleanupErrors};result.browserErrors=errors;result.finishedAt=new Date().toISOString();result.status=failure?(result.steps[0]?.status==='blocked'?'blocked':'failed'):errors.length||cleanupErrors.length?'failed':'passed';
 await writeReport(directory,JSON.parse(redact(JSON.stringify(result))));await writeFile(path.resolve('artifacts/hosted-e2e/latest.json'),JSON.stringify({runId,status:result.status,report:`${runId}/report.html`},null,2));console.log(JSON.stringify({status:result.status,report:path.join(directory,'report.html'),passed:result.steps.filter(s=>s.status==='passed').length,total:result.steps.length}));if(failure)console.error(redact(failure.message));process.exitCode=result.status==='passed'?0:1;
}
