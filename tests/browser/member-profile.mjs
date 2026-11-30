import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {ReviewServer,startSchema} from '../../packages/mcp/dist/packages/mcp/src/server/index.js';
import {launchValidationBrowser} from '../../packages/mcp/dist/packages/mcp/src/core/browser/index.js';
const root=await mkdtemp(path.join(os.tmpdir(),'ruyi-member-profile-')),design=path.join(root,'design');
let server,browser;
try{
 await mkdir(design);await writeFile(path.join(design,'manifest.json'),JSON.stringify({schemaVersion:1,id:'profile',name:'Profile',devices:[{id:'desktop',name:'Desktop',width:1280,height:800}],pages:[{id:'home',name:'Home',states:[{id:'default',name:'Default',entries:{desktop:{path:'index.html'}}}]}]}));await writeFile(path.join(design,'index.html'),'<button>Review target</button>');
 server=await ReviewServer.start(startSchema.parse({projectRoot:root,designRoot:design}));({browser}=await launchValidationBrowser());
 const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[],commands=[];let name='小满';
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/context',async route=>{const response=await route.fetch(),context=await response.json();context.hosted={actor:{id:'self',name,role:'participant'},members:[{id:'self',name,role:'participant'},{id:'other',name:'以安',role:'participant'}]};await route.fulfill({response,json:context})});
 await page.route('**/hosted/commands',async route=>{const command=route.request().postDataJSON();assert.equal(command.action,'rename');commands.push(command);name=command.fields.name;await route.fulfill({json:{id:'self',name}})});
 await page.goto(server.info().reviewUrl);
 await page.locator('.collaborators').getByRole('button',{name:'小满 · 参与者',exact:true}).click();
 const modal=page.locator('.member-profile-dialog');await modal.waitFor();assert((await modal.textContent()).includes('这是你的当前浏览器身份'));
 assert.equal(await modal.locator('input').count(),0,'Avatar opens summary before editing');
 const avatar=await modal.locator('.member-profile>.member-avatar').boundingBox(),details=await modal.locator('.member-profile>div').boundingBox();assert(details.x>=avatar.x+avatar.width+12&&Math.abs(details.y+details.height/2-avatar.y-avatar.height/2)<2);
 assert.equal(Math.round((await modal.boundingBox()).width),440);
 await modal.getByRole('button',{name:'修改我的名字',exact:true}).click();
 const input=page.getByLabel('你的名字',{exact:true});assert.equal(await input.inputValue(),'小满');await input.fill('小满的新名字');await page.getByRole('button',{name:'保存名字',exact:true}).click();
 await page.locator('.collaborators').getByRole('button',{name:'小满的新名字 · 参与者',exact:true}).waitFor();assert.equal(commands.length,1);assert.deepEqual(commands[0].fields,{name:'小满的新名字'});
 await page.reload();await page.locator('.collaborators').getByRole('button',{name:'小满的新名字 · 参与者',exact:true}).click();await modal.waitFor();assert(await modal.getByRole('button',{name:'修改我的名字',exact:true}).isVisible());await modal.getByRole('button',{name:'关闭',exact:true}).click();
 await page.locator('.collaborators').getByRole('button',{name:'以安 · 参与者',exact:true}).click();assert.equal(await modal.getByRole('button',{name:'修改我的名字',exact:true}).count(),0,'Other members cannot rename another identity');await modal.getByRole('button',{name:'关闭',exact:true}).click();
 await page.setViewportSize({width:390,height:844});await page.locator('#feedback-open').click();await page.locator('.collaborators').getByRole('button',{name:'小满的新名字 · 参与者',exact:true}).click();assert(await modal.getByRole('button',{name:'修改我的名字',exact:true}).isVisible());assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
 assert.deepEqual(errors,[]);await mkdir('test-results/member-profile',{recursive:true});const report={passed:true,summaryBeforeEditing:true,alignedAvatarAndName:true,renameSelf:true,identityIdUnchanged:true,renameOtherNotOffered:true,mobileNoOverflow:true,mode:'temporary project with isolated API responses; no real project writes',errors};await writeFile('test-results/member-profile/result.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await browser?.close();await server?.close();await rm(root,{recursive:true,force:true})}
