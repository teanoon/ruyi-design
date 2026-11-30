import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {chromium} from 'playwright';
import {launchValidationBrowser} from '../packages/mcp/dist/packages/mcp/src/core/browser/index.js';
import {manifestSchema} from '../packages/mcp/dist/packages/shared/src/contracts/catalog.js';
const manifest=manifestSchema.parse(JSON.parse(await readFile('design/manifest.json','utf8'))),pages=manifest.pages.filter(p=>p.id.startsWith('site-')||p.id.startsWith('account-')||p.id.startsWith('console-')||p.id.startsWith('admin-')||p.id==='plugin-connection');
const out=path.resolve('artifacts/website-design-20261114');await mkdir(out,{recursive:true});
const{browser}=await launchValidationBrowser({launch:opts=>chromium.launch({...opts,args:[...(opts.args??[]),'--allow-file-access-from-files']})});
const results=[],errors=[];const shotStates=new Set(['site-home/default','account-login/default','account-register/default','account-verify/default','account-recovery/reset','console-projects/default','console-project/default','console-project/ended','console-project/restricted','console-keys/create','console-keys/created','console-account/default','console-claim/default','plugin-connection/default','admin-overview/default','admin-accounts/default','admin-accounts/disable','admin-projects/default','admin-projects/restrict','admin-quotas/default','admin-jobs/default','admin-audit/default','admin-overview/forbidden']);
async function open(p,id,state='default'){const url=pathToFileURL(path.resolve('design/pages/portal.html'));url.searchParams.set('screen',id);url.searchParams.set('state',state);await p.goto(url.href);await p.locator('#portal-app>*').first().waitFor();}
try{
 for(const deviceId of ['desktop','mobile']){
  const device=manifest.devices.find(d=>d.id===deviceId),ctx=await browser.newContext({viewport:{width:device.width,height:device.height}}),p=await ctx.newPage();p.setDefaultTimeout(6000);let where='';p.on('pageerror',e=>errors.push(where+': '+e.message));
  for(const object of pages)for(const state of object.states){where=`${object.id}/${state.id}/${deviceId}`;await open(p,object.id,state.id);await p.waitForTimeout(25);const overflow=await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);if(overflow){const bad=await p.locator('body *').evaluateAll(nodes=>nodes.filter(n=>n.getBoundingClientRect().right>innerWidth+1).slice(0,5).map(n=>({tag:n.tagName,cls:n.className,right:n.getBoundingClientRect().right})));errors.push(where+': horizontal overflow '+JSON.stringify(bad))}
   const imageErrors=await p.locator('img').evaluateAll(ns=>ns.filter(n=>n.complete&&n.naturalWidth===0).map(n=>n.getAttribute('src')));if(imageErrors.length)errors.push(where+': images '+imageErrors.join(','));
   if(shotStates.has(`${object.id}/${state.id}`))await p.screenshot({path:path.join(out,`${object.id}-${state.id}-${deviceId}.png`),fullPage:object.id==='site-home'});results.push({page:object.id,state:state.id,device:deviceId,noOverflow:!overflow});
  }
  console.log(`${deviceId}: ${results.filter(r=>r.device===deviceId).length} entries checked`);
  // Real prototype interactions, all local mock state; never call hosted APIs.
  await open(p,'account-login');await p.getByLabel('邮箱',{exact:true}).fill('linzhi@example.test');await p.getByLabel('密码',{exact:true}).fill('design-password-123');await p.getByRole('button',{name:'登录',exact:false}).last().click();await p.getByRole('heading',{name:'我的项目',exact:true}).waitFor();
  await p.getByRole('button',{name:'新建项目',exact:true}).first().click();await p.getByLabel('项目名称',{exact:true}).fill('我的交互审核项目');await p.getByRole('button',{name:'创建项目',exact:true}).click();await p.getByRole('heading',{name:'我的交互审核项目',exact:true}).waitFor();
  await open(p,'console-keys','create');await p.getByLabel('名称',{exact:true}).fill('设计连接');await p.locator('#scope-read').check();await p.locator('#scope-publish').check();await p.getByRole('button',{name:'创建 Key',exact:true}).click();await p.getByLabel('账号密码',{exact:true}).fill('design-password-123');await p.getByRole('button',{name:'验证并继续',exact:true}).click();await p.getByRole('heading',{name:'你的 Key，准备好了'}).waitFor();assert(await p.getByRole('button',{name:'完成',exact:true}).isDisabled());await p.locator('#saved-key').check();await p.getByRole('button',{name:'完成',exact:true}).click();assert.equal(await p.locator('.key-secret').count(),0,'Full Key is absent after closing');
  await open(p,'admin-accounts','disable');assert(await p.getByRole('button',{name:'停用账号',exact:true}).isDisabled());await p.getByLabel('操作原因',{exact:true}).fill('隔离设计演示');await p.locator('#admin-confirm').check();await p.getByRole('button',{name:'停用账号',exact:true}).click();await p.getByLabel('账号密码',{exact:true}).fill('design-password-123');await p.getByRole('button',{name:'验证并继续',exact:true}).click();await p.locator('.pill').filter({hasText:'已停用'}).first().waitFor();
  await open(p,'admin-quotas','override');await p.locator('dialog').getByLabel('存储限额（MiB）',{exact:true}).fill('32');await p.locator('dialog').getByLabel('操作原因',{exact:true}).fill('查看超额提示');await p.getByRole('button',{name:'保存账号覆盖',exact:true}).click();await p.getByLabel('账号密码',{exact:true}).fill('design-password-123');await p.getByRole('button',{name:'验证并继续',exact:true}).click();await p.getByText('林知当前用量超过调整后的额度',{exact:true}).waitFor();
  await open(p,'console-project','ending');assert(await p.getByRole('button',{name:'结束并清理',exact:true}).isDisabled());await p.locator('#confirm-danger').check();await p.getByRole('button',{name:'结束并清理',exact:true}).click();await p.getByText('远程内容正在清理',{exact:true}).waitFor();
  await open(p,'console-project','ended');assert(!await p.getByText('小满确认了一项修改',{exact:true}).count(),'Ended share has no retained review body');
  await open(p,'admin-overview','forbidden');assert(!await p.locator('.console-sidebar').count(),'Unauthorized page does not expose admin data');
  await ctx.close();console.log(`${deviceId}: interactive flows checked`);
 }
 const result={passed:errors.length===0,pages:pages.length,entries:results.length,checks:results,errors,mode:'repository prototype assets and local simulated interactions; no account/service implementation'};await writeFile(path.join(out,'verification.json'),JSON.stringify(result,null,2));if(errors.length)console.log(errors.join('\n'));assert.equal(errors.length,0);
 console.log(JSON.stringify({passed:true,pages:pages.length,entries:results.length,errors:0}));
}finally{await browser.close()}
