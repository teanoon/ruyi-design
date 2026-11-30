import assert from 'node:assert/strict';
import { collectStructure, componentMappings } from './review-structure-snapshot.mjs';
import { mkdtemp, mkdir, readFile, writeFile, cp, rm, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { ReviewServer, startSchema } from '../packages/mcp/dist/packages/mcp/src/server/index.js';
import { launchValidationBrowser } from '../packages/mcp/dist/packages/mcp/src/core/browser/index.js';
import { routedUrl } from '../packages/mcp/dist/packages/shared/src/contracts/urls.js';
import { hostedServiceOrigin } from '../packages/mcp/dist/packages/mcp/src/contracts/hosted-service.js';

const root = path.resolve(import.meta.dirname, '..');
const out = process.env.RUYI_COMPARISON_OUT ? path.resolve(process.env.RUYI_COMPARISON_OUT) : path.join(root, 'reports/design-implementation-review'); await mkdir(path.join(out, 'images'), { recursive: true });
const base = hostedServiceOrigin();
const implementationImage = execFileSync('kubectl', ['--context', 'kind-local', '-n', 'ruyi-local', 'get', 'deployment/ruyi-api', '-o', 'jsonpath={.spec.template.spec.containers[0].image}'], { encoding: 'utf8', timeout: 15000 }).trim();
const entry = JSON.parse(await readFile(path.join(root, '.ruyi-design/hosted-entry.json'), 'utf8'));
const expectedRevision = '40f93b9c-4e4b-49d7-8615-46762c30e2c6';
const tokenOf = url => new URLSearchParams(new URL(url).hash.slice(1)).get('token');
const response = await fetch(`${base}/api/sessions/${entry.sharing.shareId}/context`, { headers: { Authorization: `Bearer ${tokenOf(entry.sharing.managementUrl)}` } }); assert(response.ok);
const approvedContext = await response.json(); assert.equal(approvedContext.revision.id, expectedRevision, 'The approved reference must not move');
const manifest = JSON.parse(await readFile(path.join(root, 'design/manifest.json'), 'utf8'));
const scenes = manifest.pages.find(p => p.id === 'team-review').states.map(s => ({ id: s.id, name: s.name }));
const sizes = { desktop: { width: 1280, height: 900 }, mobile: { width: 390, height: 844 } };
const refUrl = state => { const u = routedUrl(approvedContext.previewBase, `r/${expectedRevision}/pages/team-review.html`); u.searchParams.set('state', state); return u.href; };
const temp = await mkdtemp(path.join(os.tmpdir(), 'ruyi-comparison-'));
const privatePath = '/tmp/ruyi-comparison-private.json';
const privateState = { temp, shares: [] }; const remember = () => writeFile(privatePath, JSON.stringify(privateState), { mode: 0o600 }); await remember();
const records = new Map();
const forceStates = new Set((process.env.RUYI_CAPTURE_STATES ?? '').split(',').filter(Boolean));
try { const prior = JSON.parse(await readFile(path.join(out, 'captures.json'), 'utf8')); if (prior.approvedRevision === expectedRevision && prior.implementationImage === implementationImage) for (const record of prior.records) records.set(`${record.state}:${record.device}`, record); } catch { /* First capture. */ }
let browser, server, localServer, mainShare, member, second, invitation, owner;
const waiting = ms => new Promise(r => setTimeout(r, ms));
const errors = [];
async function until(fn, message, count = 100) { for (let n = 0; n < count; n++) { if (await fn()) return; await waiting(120); } throw Error(`Timed out: ${message}`); }
async function api(route, credential, body) { const r = await fetch(`${base}${route}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${credential}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); const value = await r.json(); assert(r.ok, `${route}: ${value.error?.message ?? r.status}`); return value; }
async function command(action, fields = {}, credential = owner, share = mainShare) { return api(`/api/shares/${share}/commands`, credential, { protocolVersion: 1, shareId: share, operationId: randomUUID(), action, ...fields }); }
const snapshot = () => api(`/api/shares/${mainShare}/snapshot`, owner);
function reviewUrl(credential, ownerEntry = false) { const u = new URL('/', base); u.searchParams.set('session', mainShare); u.searchParams.set('hosted', '1'); u.searchParams.set('kind', 'page'); u.searchParams.set('id', 'home'); u.searchParams.set('state', 'default'); u.searchParams.set('device', 'desktop'); u.hash = new URLSearchParams({ token: credential, ...(ownerEntry ? { invitation } : {}) }).toString(); return u.href; }
async function join(name) { const credential = randomBytes(32).toString('hex'); const result = await api(`/api/shares/${mainShare}/join`, invitation, { protocolVersion: 1, name, credential }); return { ...result, credential }; }
async function newPage(device) { const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: sizes[device], deviceScaleFactor: 1, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce' }); const page = await ctx.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message)); return { page, ctx }; }
async function settle(page) { await page.evaluate(() => document.fonts.ready); await page.locator('img').evaluateAll(nodes => Promise.all(nodes.map(n => n.complete ? undefined : new Promise(resolve => { n.onload = resolve; n.onerror = resolve; setTimeout(resolve, 3000); })))); await waiting(160); }
async function photograph(page, state, device, side) { await settle(page); if (process.env.RUYI_CAPTURE_STRUCTURE) { await mkdir(path.join(out, 'structure'), {recursive:true}); const structure = await page.evaluate(collectStructure, { mappings: componentMappings, side }); await writeFile(path.join(out, 'structure', `${state}-${device}-${side}.json`), JSON.stringify(structure)); } const file = `images/${state}-${device}-${side}.png`; await page.screenshot({ path: path.join(out, file), fullPage: false, animations: 'disabled' }); const key = `${state}:${device}`; const row = records.get(key) ?? { state, device, size: sizes[device] }; row[side] = file; records.set(key, row); if (process.env.RUYI_CAPTURE_STRUCTURE) await writeFile(path.join(out,'captures.json'),JSON.stringify({approvedRevision:expectedRevision,implementationImage,capturedAt:new Date().toISOString(),scenes,records:[...records.values()],browserErrors:errors},null,2)); }
async function actualPage(device, role = 'member', mode = 'base') {
  const result = await newPage(device), { page } = result;
  if (mode === 'local') { const u = new URL(localServer.info().reviewUrl); u.searchParams.set('kind', 'page'); u.searchParams.set('id', 'home'); u.searchParams.set('state', 'default'); u.searchParams.set('device', device); await page.goto(u.href); }
  else {
    const credential = role === 'owner' ? owner : role === 'guest' ? invitation : member.credential;
    const u = new URL(reviewUrl(credential, role === 'owner')); u.searchParams.set('device', device); await page.goto(u.href);
  }
  await page.locator('#activity[data-state="connected"]').waitFor({ state: 'attached' });
  await page.frameLocator('iframe').locator('#explore-button').waitFor();
  if (mode !== 'local') {
    await page.frameLocator('iframe').locator('[data-ruyi-discussion]').first().waitFor({ state: 'attached' });
    await page.frameLocator('iframe').locator('#explore-button').click();
    await page.locator('.discussion-group.selected h3').filter({ hasText: '#explore-button' }).waitFor();
  }
  return result;
}
async function openSheet(page, device) { if (device === 'mobile' && await page.locator('.feedback').isHidden() && await page.locator('#feedback-open').isVisible()) await page.locator('#feedback-open').click(); }
async function shareDialog(page, device, tab) { await openSheet(page, device); await page.getByRole('button', { name: '分享', exact: true }).click(); await page.locator('.share-dialog').waitFor(); if (tab) await page.locator('.share-tabs').getByRole('button', { name: tab, exact: true }).click(); }
async function capture(state, action, { role = 'member', mode = 'base', note = '' } = {}) {
  if (!forceStates.has(state) && Object.keys(sizes).every(device => records.get(`${state}:${device}`)?.actual && !records.get(`${state}:${device}`)?.captureError)) { console.log(`Reused actual ${state}`); return; }
  for (const device of Object.keys(sizes)) {
    const { page, ctx } = await actualPage(device, role, mode);
    try { delete records.get(`${state}:${device}`).captureError; await action(page, device); await photograph(page, state, device, 'actual'); if (note) records.get(`${state}:${device}`).captureNote = note; }
    catch (error) { records.get(`${state}:${device}`).captureError = String(error.message).replace(/https?:\/\/[^\s"']+/g, '[URL]'); await photograph(page, state, device, 'actual'); console.log(`State unavailable: ${state}/${device}: ${error.name}`); }
    finally { await ctx.close(); }
  }
  console.log(`Captured actual ${state}`);
}
async function publishRequests(ids, message, suffix) {
  const state = await snapshot(); const batch = await command('prepare', { requestIds: ids }); const leaseToken = randomBytes(32).toString('hex');
  await command('claim', { batchId: batch.id, owner: 'comparison-fixture', leaseToken });
  for (const id of ids) await command('update', { batchId: batch.id, leaseToken, requestId: id, update: 'modified', message, scope: 'instance' });
  await writeFile(path.join(temp, 'design/pages/sample.html'), sampleHtml.replace('<!--fixture-->', `<!--fixture:${suffix}-->`));
  await server.session.hosted.sync();
  await server.publish({ source: 'feedback', batchId: batch.id, leaseToken, idempotencyKey: `comparison-${suffix}`, expectedBaseRevision: state.state.activeRevision });
  return (await snapshot()).state;
}
let sampleHtml;
try {
  ({ browser } = await launchValidationBrowser());
  let sample;
  for (const scene of scenes) for (const device of Object.keys(sizes)) {
    const existing = `images/${scene.id}-${device}-approved.png`;
    const cached = await access(path.join(out, existing)).then(() => true, () => false);
    if (cached && !(scene.id === 'default' && device === 'desktop')) { records.set(`${scene.id}:${device}`, { ...records.get(`${scene.id}:${device}`), state: scene.id, device, size: sizes[device], approved: existing }); continue; }
    const { page, ctx } = await newPage(device);
    try {
      await page.goto(refUrl(scene.id)); await page.locator('#team-app').waitFor();
      if (device === 'mobile' && !await page.locator('dialog[open]').count() && scene.id !== 'ended') {
        const trigger = page.getByRole('button', { name: '打开讨论面板', exact: true }); if (await trigger.count()) await trigger.click();
      }
      if (!sample && scene.id === 'default' && device === 'desktop') sample = await page.locator('.artboard').evaluate(n => { const clone = n.cloneNode(true); clone.querySelectorAll('.pin').forEach(n => n.remove()); clone.querySelectorAll('.selected-target').forEach(n => n.classList.remove('selected-target')); clone.querySelectorAll('img').forEach(n => n.setAttribute('src', '../assets/landscape.svg')); return clone.outerHTML; });
      await photograph(page, scene.id, device, 'approved');
    } finally { await ctx.close(); }
    console.log(`Captured approved ${scene.id}/${device}`);
  }
  const design = path.join(temp, 'design');
  for (const directory of ['pages', 'components/team-review', 'tokens', 'assets']) await mkdir(path.join(design, directory), { recursive: true });
  const approvedRoot = path.join(root, '.ruyi-design/revisions', expectedRevision);
  for (const file of ['components/team-review/styles.css', 'tokens/tokens.css', 'assets/landscape.svg']) await cp(path.join(approvedRoot, file), path.join(design, file));
  sampleHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>山野拾光 · 对照测试样例</title><link rel="stylesheet" href="../components/team-review/styles.css"></head><body>${sample}<!--fixture--></body></html>`;
  await writeFile(path.join(design, 'pages/sample.html'), sampleHtml);
  const devices = [{ id: 'desktop', name: '桌面 · 1280', width: 1280, height: 800 }, { id: 'mobile', name: '手机 · 390', width: 390, height: 844 }];
  const pages = [['home', '首页'], ['story', '品牌故事'], ['journal', '山野手记'], ['contact', '联系与到访']].map(([id, name]) => ({ id, name, states: [{ id: 'default', name: '默认', entries: { desktop: { path: 'pages/sample.html' }, mobile: { path: 'pages/sample.html' } } }] }));
  await writeFile(path.join(design, 'manifest.json'), JSON.stringify({ schemaVersion: 1, id: 'comparison', name: '设计实现并排对照 · 隔离测试样例', devices, pages }));
  server = await ReviewServer.start(startSchema.parse({ projectRoot: temp, designRoot: design }));
  await server.createShare();
  const info = server.info(); mainShare = info.sharing.shareId; owner = tokenOf(info.sharing.managementUrl); invitation = tokenOf(info.sharing.reviewUrl);
  privateState.shares.push({ id: mainShare, owner }); await remember();
  member = await join('小满'); second = await join('以安');
  let state = (await snapshot()).state;
  const target = (selector, deviceId = 'desktop') => ({ kind: 'page', objectId: 'home', stateId: 'default', deviceId, revisionId: state.activeRevision, context: { anchor: { kind: 'element', selector, reviewId: selector === '#explore-button' ? 'team-sample-cta' : 'team-sample-title', tag: selector === '#explore-button' ? 'BUTTON' : 'H2' } } });
  // Keep both devices real and independent; never inject a mocked context response.
  const requests = {};
  for (const device of Object.keys(sizes)) {
    const archive = await command('request', { text: '标题与正文的左侧需要对齐。', target: target('#hero-title', device) }, member.credential);
    requests[device] = { archive: archive.id };
  }
  state = await publishRequests(Object.values(requests).map(r => r.archive), '已统一标题和正文的左对齐基线。', 'archive');
  for (const request of Object.values(requests)) {
    const r = state.requests.find(r => r.id === request.archive); await command('accept', { requestId: r.id, resultId: r.results.at(-1).id }, member.credential);
  }
  state = (await snapshot()).state;
  for (const device of Object.keys(sizes)) {
    const copy = await command('request', { text: '按钮文案改成「预约到访」，让下一步更明确。', target: target('#explore-button', device) }, member.credential);
    const touch = await command('request', { text: '手机上点击区域有点小，希望按钮高度至少 44px。', target: target('#explore-button', device) }, second.credential);
    const title = await command('request', { text: '主标题的行距可以再宽松一点。', target: target('#hero-title', device) }, member.credential);
    requests[device] = { ...requests[device], copy: copy.id, touch: touch.id, title: title.id };
    const r = (await snapshot()).state.requests.find(r => r.id === copy.id);
    await command('reply', { discussionId: r.discussionId, requestId: r.id, text: '收到，我们会一起处理。修改后各自确认就好。', intent: 'discussion' });
  }

  // Local-only state is a separate temporary project; it never shares user records.
  const localRoot = path.join(temp, 'local'); await mkdir(localRoot); await cp(design, path.join(localRoot, 'design'), { recursive: true });
  localServer = await ReviewServer.start(startSchema.parse({ projectRoot: localRoot, designRoot: path.join(localRoot, 'design') }));
  for (const device of Object.keys(sizes)) localServer.session.feedback.add('按钮文案改成「预约到访」，让下一步更明确。', { ...target('#explore-button', device), revisionId: localServer.info().revisionId });
  await capture('default', (p, d) => openSheet(p, d));
  await capture('guest', (p, d) => openSheet(p, d), { role: 'guest' });
  await capture('naming', async (p, d) => { await openSheet(p, d); await p.getByRole('button', { name: '取名参与', exact: true }).click(); }, { role: 'guest' });
  await capture('owner', (p, d) => openSheet(p, d), { role: 'owner' });
  await capture('sharing', (p, d) => shareDialog(p, d), { role: 'owner' });
  await capture('members', (p, d) => shareDialog(p, d, '成员'), { role: 'owner' });
  await capture('replying', async (p, d) => { await openSheet(p, d); await p.locator('.discussion-group.selected .comment-card').filter({ has: p.getByText('按钮文案改成「预约到访」，让下一步更明确。', { exact: true }) }).getByRole('button', { name: '回复', exact: true }).click(); });
  await capture('commenting-inline', async (p, d) => { await openSheet(p, d); await p.locator('.discussion-group.selected').getByRole('button', { name: '添加评论', exact: true }).click(); });
  await capture('member-profile', async (p, d) => { await openSheet(p, d); await p.getByRole('button', { name: '小满 · 参与者', exact: true }).click(); });
  await capture('sync-info', async (p, d) => { await shareDialog(p, d); await p.getByRole('button', { name: '了解同步', exact: true }).click(); }, { role: 'owner' });
  await capture('archived', async (p, d) => { await openSheet(p, d); await p.locator('#archive-tab').click(); const archived = (await snapshot()).state.requests.find(r => r.id === requests[d].archive); const item = p.locator(`.other-discussion[data-discussion-id="${archived.discussionId}"]`); if (await item.count()) await item.click(); await p.frameLocator('iframe').locator('#explore-button').waitFor(); await p.waitForFunction(() => !/正在打开|正在定位/.test(document.querySelector('#notice')?.textContent ?? '')); });
  await capture('local', (p,d) => openSheet(p,d), { role: 'owner', mode: 'local' });
  await capture('create-share', async (p,d) => { await openSheet(p,d); await p.getByRole('button', { name: '分享', exact: true }).click(); }, { role: 'owner', mode: 'local' });
  await capture('share-creating', async (p,d) => {
    await openSheet(p,d); await p.getByRole('button', { name: '分享', exact: true }).click();
    await p.route('**/share', route => new Promise(resolve => { p.once('close', () => { route.abort().catch(() => {}); resolve(); }); }));
    await p.getByRole('button', { name: '创建分享链接', exact: true }).click({ noWaitAfter: true }); await p.getByRole('button', { name: '正在创建分享…', exact: true }).waitFor();
  }, { role: 'owner', mode: 'local', note: '在浏览器请求层延迟创建请求，截图为实现自身的加载状态。未替换 DOM 或业务状态。' });
  await capture('share-error', async (p,d) => {
    await openSheet(p,d); await p.getByRole('button', { name: '分享', exact: true }).click(); await p.route('**/share', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: '测试故障：托管服务暂不可用，请重试。' } }) }));
    await p.getByRole('button', { name: '创建分享链接', exact: true }).click(); await p.locator('.hosted-error').filter({ hasText: '测试故障' }).waitFor();
  }, { role: 'owner', mode: 'local', note: '注入 HTTP 503 以触发真实错误组件，没有模拟成功或修改服务数据。' });
  // Create successfully once; both viewport captures show the actual post-success screen.
  for (const device of Object.keys(sizes)) {
    if (records.get(`share-created:${device}`)?.actual && !records.get(`share-created:${device}`)?.captureError) continue;
    if (localServer.info().sharing) { await localServer.session.hosted.end(true); }
    const { page, ctx } = await newPage(device);
    try {
      const localUrl = new URL(localServer.info().reviewUrl); localUrl.searchParams.set('device', device); await page.goto(localUrl.href); await page.locator('#activity[data-state="connected"]').waitFor({state:'attached'}); await openSheet(page,device); await page.getByRole('button', { name: '分享', exact: true }).click(); await page.getByRole('button', { name: '创建分享链接', exact: true }).click();
      await until(() => localServer.info().sharing?.initialized, 'share created'); await page.locator('.share-dialog .share-link input').waitFor();
      const sharing = localServer.info().sharing; privateState.shares.push({ id: sharing.shareId, owner: tokenOf(sharing.managementUrl) }); await remember();
      await photograph(page, 'share-created', device, 'actual');
    } finally { await ctx.close(); }
  }
  if (localServer.session.hosted) await localServer.session.hosted.end(true);
  state = await publishRequests(Object.values(requests).map(r => r.copy), '已将文案调整为「预约到访」，并同步更新了组件。请体验后确认。', 'updated');
  await capture('updated', (p, d) => openSheet(p, d));
  await capture('owner-updated', (p, d) => openSheet(p, d), { role: 'owner' });
  await capture('replying-review', async (p, d) => { await openSheet(p, d); await p.locator('.discussion-group.selected .comment-card').filter({ has: p.getByText('按钮文案改成「预约到访」，让下一步更明确。', { exact: true }) }).getByRole('button', { name: '回复', exact: true }).click(); });
  await capture('history', async (p, d) => { if (d === 'mobile' && await p.locator('.feedback').isVisible()) await p.locator('#feedback-close').click(); await p.getByRole('button', { name: '版本历史', exact: true }).click(); });
  await join('沐雨'); await join('知行');
  await capture('participants-overflow', (p, d) => openSheet(p, d), { role: 'owner' });
  // Expose expired history by real publications and the service's bounded retention worker.
  const needsExpired = Object.keys(sizes).some(d => !records.get(`history-expired:${d}`)?.actual || records.get(`history-expired:${d}`)?.captureError);
  for (let n = 0; needsExpired && n < 10; n++) {
    const current = (await snapshot()).state.activeRevision; await writeFile(path.join(design, 'pages/sample.html'), sampleHtml.replace('<!--fixture-->', `<!--fixture:history-${n}-->`)); await server.session.hosted.sync();
    await server.publish({ source: 'conversation', request: '并排评审样例：验证有限历史状态', idempotencyKey: `comparison-history-${n}`, expectedBaseRevision: current });
  }
  if (needsExpired) await until(async () => (await snapshot()).state.revisions.some(r => r.status === 'expired' && r.source), 'history retention worker', 180);
  await capture('history-expired', async (p, d) => { await openSheet(p, d); await p.locator('.discussion-group.selected').getByRole('button', { name: '查看原版本', exact: true }).click(); await p.locator('.expired-dialog').waitFor(); });
  await server.session.hosted.sync();
  await capture('ending', async (p, d) => { await shareDialog(p, d); await p.getByRole('button', { name: '结束分享', exact: true }).click(); await p.locator('.end-share-dialog').waitFor(); }, { role: 'owner' });
  await server.close(); server = undefined;
  await capture('disconnected', async (p, d) => { await openSheet(p,d); await p.locator('#local-sync-banner[data-state="offline"]').waitFor({timeout:22000}); }, { role: 'owner', note: '已关闭本样例本地 MCP/ReviewServer，右侧为仍在线的托管页面。实际未显示本地离线警示，保留此差异。' });
  await capture('ending-unsynced', async (p, d) => { await p.locator('#local-sync-banner[data-state="offline"]').waitFor({timeout:22000}); await shareDialog(p, d); await p.getByRole('button', { name: '结束分享', exact: true }).click(); await p.locator('.end-share-dialog').waitFor(); }, { role: 'owner', note: '停止本地同步并等待心跳过期后打开，展示实际未同步风险提示与强制删除确认。' });
  // Capture real terminal UI on both viewports before removing resources.
  const terminalPages = [];
  for (const device of Object.keys(sizes)) terminalPages.push({ device, ...(await actualPage(device, 'owner')) });
  await command('end', { synchronizedCursor: 0, discardUnsynchronized: true });
  for (const { device, page, ctx } of terminalPages) {
    await page.locator('.ended-card').waitFor(); await photograph(page, 'ended', device, 'actual'); await ctx.close();
  }
  for (const scene of scenes) for (const device of Object.keys(sizes)) assert(records.get(`${scene.id}:${device}`)?.actual, `Missing comparison ${scene.id}/${device}`);
  await writeFile(path.join(out, 'captures.json'), JSON.stringify({ approvedRevision: expectedRevision, implementationImage, capturedAt: new Date().toISOString(), viewportScale: 1, fixtures: '独立测试项目；所有测试分享将在发布报告前结束。没有修改原设计项目或用户反馈。', scenes, records: [...records.values()], browserErrors: errors }, null, 2));
  console.log(`Completed ${records.size} pairs.`);
} finally {
  for (const share of privateState.shares) await api(`/api/shares/${share.id}/commands`, share.owner, { protocolVersion: 1, shareId: share.id, operationId: randomUUID(), action: 'end', synchronizedCursor: 0, discardUnsynchronized: true }).catch(() => {});
  if (server?.session.hosted) await server.session.hosted.end(true).catch(() => {});
  if (localServer?.session.hosted) await localServer.session.hosted.end(true).catch(() => {});
  await server?.close(); await localServer?.close(); await browser?.close(); await remember();
  await rm(temp, { recursive: true, force: true });
}
