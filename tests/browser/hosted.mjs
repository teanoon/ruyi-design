import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { Pool } from 'pg';
import { S3Client, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launchValidationBrowser } from '../../packages/mcp/dist/packages/mcp/src/core/browser/index.js';
import { BRAND } from '../../packages/mcp/dist/packages/shared/src/contracts/brand.js';

const baseUrl = process.env.RUYI_HOSTED_TEST_ORIGIN;
assert(baseUrl === 'https://localhost:8443', 'Set RUYI_HOSTED_TEST_ORIGIN=https://localhost:8443 for the local k8s service');
assert(process.env.NODE_EXTRA_CA_CERTS, 'Trust the generated local test CA using NODE_EXTRA_CA_CERTS');
const root = await mkdtemp(path.join(os.tmpdir(), 'ruyi-hosted-browser-'));
const output = path.resolve('test-results/hosted'); await mkdir(output, { recursive: true });
let browser, client, transport, info;
let remoteEnded = false;
let forwarding;
const namespace = process.env.RUYI_HOSTED_TEST_K8S_NAMESPACE;
if (namespace) assert(/^ruyi-hosted-test-[a-z0-9-]+$/.test(namespace), 'Refusing an unrelated namespace');
const kubectl = args => execFileSync('kubectl', ['--context', 'kind-local', '--namespace', namespace, ...args], { encoding: 'utf8', timeout: 55000 });
async function forward() {
  if (forwarding && forwarding.exitCode === null && forwarding.signalCode === null) {
    const exited = new Promise(resolve => forwarding.once('exit', resolve));
    forwarding.kill('SIGTERM'); await exited;
  }
  forwarding = spawn('kubectl', ['--context', 'kind-local', '--namespace', namespace, 'port-forward', 'service/review', '8443:8443'], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Local review port-forward did not start')), 15000);
    forwarding.stdout.on('data', chunk => { if (chunk.toString().includes('Forwarding')) { clearTimeout(timer); resolve(); } });
    forwarding.once('exit', () => { clearTimeout(timer); reject(new Error('Local review port-forward exited')); });
  });
}
const errors = [];
async function connect() {
  transport = new StdioClientTransport({ command: process.execPath, args: [path.resolve('packages/mcp/dist/packages/mcp/src/cli/index.js'), 'mcp'], env: process.env, stderr: 'pipe' });
  // Protocol failures are reported without credentials or private URLs.
  client = new Client({ name: 'hosted-browser-acceptance', version: '1' });
  await client.connect(transport);
  assert.equal((await client.listTools()).tools.length, 9);
}
async function call(name, args) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 120000 });
  const data = JSON.parse(result.content[0].text);
  assert(!result.isError, `${name}: ${data.error?.message ?? 'failed'}`);
  return data;
}
const context = () => call('ruyi_design_get_review_context', { sessionId: info.sessionId });
async function waitFor(check, label) {
  for (let n = 0; n < 100; n++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw new Error(`Timed out: ${label}`);
}
async function nameParticipant(page, name) {
  await page.getByRole('button', { name: '取名参与', exact: true }).click();
  await page.getByLabel('你的名字', { exact: true }).fill(name);
  await page.getByRole('button', { name: '加入评审', exact: true }).click();
  await page.getByRole('button', { name: `${name} · 参与者`, exact: true }).waitFor();
}
async function saveRequest(page, text) {
  await page.getByLabel('评论内容', { exact: true }).fill(text);
  await page.getByRole('button', { name: '保存评论', exact: true }).click();
  await page.locator('#composer').waitFor({ state: 'hidden' });
}
async function clickPrototype(page, name) {
  const frame = page.locator('iframe');
  const outer = await frame.boundingBox();
  const width = Number(await frame.getAttribute('width'));
  const rect = await page.frameLocator('iframe').getByRole('button', { name, exact: true }).evaluate(node => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  // Use physical pointer coordinates for scaled out-of-process preview frames.
  await page.mouse.click(outer.x + (rect.x + rect.width / 2) * outer.width / width, outer.y + (rect.y + rect.height / 2) * outer.width / width);
}
async function remoteCommand(action, fields) {
  const management = new URL(info.sharing.managementUrl);
  const token = new URLSearchParams(management.hash.slice(1)).get('token');
  const response = await fetch(`${baseUrl}/api/shares/${info.sharing.shareId}/commands`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ protocolVersion: 1, shareId: info.sharing.shareId, operationId: randomUUID(), action, ...fields }) });
  return { status: response.status, body: await response.json() };
}
try {
  if (namespace) await forward();
  const design = path.join(root, 'design'); await mkdir(design);
  await writeFile(path.join(design, 'manifest.json'), JSON.stringify({ schemaVersion: 1, id: 'hosted-fixture', name: '团队原型', devices: [{ id: 'desktop', name: '桌面', width: 1000, height: 700 }], pages: [{ id: 'home', name: '首页', states: [{ id: 'default', name: '默认', entries: { desktop: { path: 'index.html', query: { access: 'business-value' } } } }] }] }));
  await writeFile(path.join(design, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><title>Team prototype</title></head><body><h1>Team prototype</h1><button data-review-id="save">Save</button><label>Name<input name="name"></label><script type="module" src="./app.js"></script></body></html>');
  await writeFile(path.join(design, 'app.js'), 'import { label } from "./lib.js"; document.body.dataset.ready = label;');
  await writeFile(path.join(design, 'lib.js'), 'export const label = "loaded";');
  await connect();
  info = await call('ruyi_design_start_review', { projectRoot: root, designRoot: design, share: true });
  assert(info.sharing.initialized);
  ({ browser } = await launchValidationBrowser());
  const a = await browser.newContext({ ignoreHTTPSErrors: true }), b = await browser.newContext({ ignoreHTTPSErrors: true });
  const pa = await a.newPage(), pb = await b.newPage();
  for (const page of [pa, pb]) page.on('pageerror', error => errors.push(error.message));
  await Promise.all([pa.goto(info.sharing.reviewUrl), pb.goto(info.sharing.reviewUrl)]);
  await Promise.all([nameParticipant(pa, '甲'), nameParticipant(pb, '乙')]);
  await pa.getByRole('button', { name: '首页', exact: true }).click();
  await pa.reload();
  await pa.getByRole('button', { name: '甲 · 参与者', exact: true }).waitFor();
  const newTab = await a.newPage();
  await newTab.goto(pa.url());
  await newTab.getByRole('button', { name: '甲 · 参与者', exact: true }).waitFor();
  await newTab.close();
  assert(await pa.frameLocator('iframe').locator('body').evaluate(() => { try { void window.parent.localStorage.length; return false; } catch { return true; } }), 'Prototype cannot read workbench identity');
  assert.equal(await pa.frameLocator('iframe').locator('body').evaluate(() => new URL(location.href).searchParams.get('access')), 'business-value');
  await pa.frameLocator('iframe').locator('body').evaluate((body, channel) => new Promise(resolve => {
    const nested = document.createElement('iframe'); nested.hidden = true;
    const packet = { channel, version: 1, frameId: window.name, type: 'selection', payload: { anchor: { kind: 'element', selector: 'button' } } };
    nested.srcdoc = `<script>top.postMessage(${JSON.stringify(packet)}, 'https://localhost:8443')<\/script>`;
    nested.onload = () => setTimeout(() => { nested.remove(); resolve(); }, 50); body.append(nested);
  }), BRAND.bridgeChannel);
  assert(await pa.locator('#composer').isHidden(), 'Nested-frame spoof cannot open a composer');
  await pa.frameLocator('iframe').locator('body').evaluate(() => localStorage.setItem('ruyi-isolation', 'private-prototype-state'));
  await pa.screenshot({ path: path.join(output, 'before-comment.png'), fullPage: true });
  await clickPrototype(pa, 'Save');
  await saveRequest(pa, '甲：修改按钮文案');
  await pb.locator('.comment-card').filter({ hasText: '甲：修改按钮文案' }).waitFor();
  await clickPrototype(pb, 'Save');
  await pb.getByRole('button', { name: '提出我的需求', exact: true }).click();
  await saveRequest(pb, '乙：增加按钮留白');
  await waitFor(async () => (await context()).comments.length === 2, 'cloud comments reach local mirror');
  const initial = await context(); assert.equal(initial.batches.length, 0);
  assert(!JSON.stringify(initial.comments[0].target.context).includes('__ruyi_preview'), 'Read grants are omitted from saved feedback context');
  assert.equal(new Set(initial.comments.map(c => c.discussionId)).size, 1);
  assert.equal(await pb.locator('.comment-card').filter({ hasText: '甲：修改按钮文案' }).getByRole('button', { name: '编辑', exact: true }).count(), 0);
  if (namespace) {
    await pa.locator('.comment-card').filter({ hasText: '甲：修改按钮文案' }).getByRole('button', { name: '回复', exact: true }).click();
    await pa.getByLabel('评论内容', { exact: true }).fill('连接中断时保留的草稿');
    const stopped = new Promise(resolve => forwarding.once('exit', resolve)); forwarding.kill('SIGTERM'); await stopped;
    await pa.getByRole('button', { name: '保存评论', exact: true }).click();
    await waitFor(async () => (await pa.locator('#notice').textContent()).length > 0 && await pa.getByRole('button', { name: '保存评论', exact: true }).isEnabled(), 'failed save reports error');
    assert.equal(await pa.getByLabel('评论内容', { exact: true }).inputValue(), '连接中断时保留的草稿');
    kubectl(['rollout', 'restart', 'deployment/review']);
    kubectl(['rollout', 'status', 'deployment/review', '--timeout=45s']);
    await forward();
    await saveRequest(pa, '连接中断时保留的草稿');
    await waitFor(async () => { try { return (await context()).comments.length === 2; } catch { return false; } }, 'API restart retains feedback');
  }
  await client.close(); await transport.close();
  const card = pb.locator('.comment-card').filter({ hasText: '乙：增加按钮留白' });
  await card.getByRole('button', { name: '回复', exact: true }).click();
  await saveRequest(pb, '发起人离线时仍可回复');
  await connect();
  const resumed = await call('ruyi_design_start_review', { projectRoot: root, designRoot: design });
  assert.equal(resumed.sessionId, info.sessionId);
  await waitFor(async () => (await context()).comments.some(c => c.thread.some(t => t.text === '发起人离线时仍可回复')), 'offline replies catch up');
  const pending = await context();
  await pa.getByRole('button', { name: /预览/ }).first().click();
  await pa.frameLocator('iframe').getByRole('textbox', { name: 'Name', exact: true }).fill('keep across publication');
  await pa.getByRole('button', { name: /预览/ }).first().click();
  const batch = await call('ruyi_design_prepare_update', { sessionId: info.sessionId, idempotencyKey: 'hosted-first-update' });
  assert.equal(batch.items.length, 2);
  const claimed = await call('ruyi_design_claim_batch', { sessionId: info.sessionId, batchId: batch.id, owner: 'acceptance-agent', idempotencyKey: 'claim-first-update' });
  for (const item of batch.items) {
    await call('ruyi_design_get_feedback_context', { sessionId: info.sessionId, batchId: batch.id, commentId: item.id });
    await call('ruyi_design_update_feedback', { sessionId: info.sessionId, batchId: batch.id, leaseToken: claimed.leaseToken, commentId: item.id, action: 'modified', message: '已调整文案与留白', idempotencyKey: `result-${item.id}` });
  }
  await writeFile(path.join(design, 'index.html'), (await readFile(path.join(design, 'index.html'), 'utf8')).replace('>Save</button>', '>Save updated</button>'));
  const published = await call('ruyi_design_publish_revision', { sessionId: info.sessionId, batchId: batch.id, leaseToken: claimed.leaseToken, idempotencyKey: 'publish-first-update', expectedBaseRevision: pending.revision.id });
  await pa.frameLocator('iframe').getByRole('button', { name: 'Save updated', exact: true }).waitFor();
  await pb.frameLocator('iframe').getByRole('button', { name: 'Save updated', exact: true }).waitFor();
  assert.equal(await pa.frameLocator('iframe').getByRole('textbox', { name: 'Name', exact: true }).inputValue(), 'keep across publication');
  await waitFor(async () => await pa.getByRole('button', { name: '确认解决', exact: true }).count() === 1, 'personal acceptance actions');
  await pa.getByRole('button', { name: '确认解决', exact: true }).click();
  await waitFor(async () => (await context()).comments.filter(c => c.status === 'resolved').length === 1, 'one acceptance leaves other request open');
  await pb.getByRole('button', { name: '确认解决', exact: true }).click();
  await waitFor(async () => (await context()).comments.every(c => c.status === 'resolved'), 'both requests accepted');
  const beforeThird = await context();
  await writeFile(path.join(design, 'lib.js'), 'export const label = "new revision";');
  await call('ruyi_design_publish_revision', { sessionId: info.sessionId, source: 'conversation', request: 'Update the prototype label', idempotencyKey: 'third-revision', expectedBaseRevision: beforeThird.revision.id });
  await pa.frameLocator('iframe').locator('body[data-ready="new revision"]').waitFor();
  await pa.getByRole('button', { name: /已归档/ }).click();
  await pa.screenshot({ path: path.join(output, 'desktop.png'), fullPage: true });
  await pa.setViewportSize({ width: 390, height: 844 });
  await pa.frameLocator('iframe').getByRole('button', { name: 'Save updated', exact: true }).waitFor();
  await pa.locator('iframe').scrollIntoViewIfNeeded();
  await pa.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await pa.screenshot({ path: path.join(output, 'mobile.png'), fullPage: true });
  assert(await pa.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No mobile horizontal overflow');
  assert.equal(errors.length, 0, `Browser errors: ${errors.join('; ')}`);
  const management = new URL(info.sharing.managementUrl), ownerToken = new URLSearchParams(management.hash.slice(1)).get('token');
  const snapshot = async () => (await (await fetch(`${baseUrl}/api/shares/${info.sharing.shareId}/snapshot`, { headers: { Authorization: `Bearer ${ownerToken}` } })).json());
  await waitFor(async () => (await snapshot()).state.revisions.find(r => r.id === pending.revision.id)?.status === 'expired', 'remote history expiration');
  if (await pa.locator('#feedback-open').isVisible()) await pa.locator('#feedback-open').click();
  await pa.getByRole('button', { name: '回复', exact: true }).first().click();
  await pa.getByLabel('评论内容', { exact: true }).fill('保留未保存输入');
  await pa.getByRole('button', { name: '查看原版本', exact: true }).first().click();
  await pa.getByText('该历史版本已过期，评论和讨论仍保留。', { exact: true }).waitFor();
  assert.equal(await pa.getByLabel('评论内容', { exact: true }).inputValue(), '保留未保存输入');
  assert.equal(await pa.locator('iframe').count(), 1);
  await pa.getByRole('button', { name: '取消', exact: true }).click();
  const memberB = (await snapshot()).state.members.find(m => m.name === '乙');
  const preview = new URL(await pa.locator('iframe').getAttribute('src'));
  preview.hostname = `${randomUUID()}.preview.localhost`;
  const crossShare = await a.newPage();
  const deniedPreview = await crossShare.goto(preview.href);
  assert.equal(deniedPreview.status(), 403, 'Preview grant cannot cross share origins');
  assert.equal(await crossShare.evaluate(() => localStorage.getItem('ruyi-isolation')), null, 'Another share origin cannot read prototype storage');
  await crossShare.close();
  assert.equal((await remoteCommand('revoke', { participantId: memberB.id })).status, 200);
  await pb.getByText('访问权限已失效或被撤销。', { exact: true }).waitFor();
  if (namespace) {
    const backupJob = `backup-acceptance-${randomUUID().slice(0, 8)}`;
    kubectl(['create', 'job', backupJob, '--from=cronjob/review-backup']);
    kubectl(['wait', '--for=condition=complete', `job/${backupJob}`, '--timeout=45s']);
    kubectl(['scale', 'deployment/review-worker', '--replicas=0']);
    kubectl(['wait', '--for=delete', 'pod', '-l', 'app=review-worker', '--timeout=45s']);
  }
  const ownerContext = await browser.newContext({ ignoreHTTPSErrors: true }), ownerPage = await ownerContext.newPage();
  await ownerPage.goto(info.sharing.managementUrl);
  await ownerPage.getByRole('button', { name: '分享', exact: true }).click();
  await ownerPage.getByRole('button', { name: '结束分享', exact: true }).click();
  await ownerPage.getByRole('dialog').last().getByRole('checkbox').check();
  await ownerPage.getByRole('dialog').last().getByRole('button', { name: '结束并清理', exact: true }).click();
  await ownerPage.getByRole('heading', { name: '这次分享已结束', exact: true }).waitFor();
  remoteEnded = true;
  if (namespace) {
    const config = JSON.parse(await readFile(path.join(path.dirname(process.env.NODE_EXTRA_CA_CERTS), 'state.json'), 'utf8'));
    const probe = new Pool({ host: '::1', port: 55432, database: 'ruyi', user: 'ruyi', password: config.postgresPassword });
    try { assert.equal((await probe.query('SELECT status FROM ruyi_shares WHERE id=$1', [info.sharing.shareId])).rows[0]?.status, 'closing'); }
    finally { await probe.end(); }
    kubectl(['scale', 'deployment/review-worker', '--replicas=1']);
    kubectl(['rollout', 'status', 'deployment/review-worker', '--timeout=45s']);
  }
  await waitFor(async () => (await context()).sharing.ended, 'local observes closed sharing');
  assert.equal((await context()).comments.length, 2, 'Local mirror retained after remote deletion');
  const config = JSON.parse(await readFile(path.join(path.dirname(process.env.NODE_EXTRA_CA_CERTS), 'state.json'), 'utf8'));
  const database = new Pool({ host: '::1', port: 55432, database: 'ruyi', user: 'ruyi', password: config.postgresPassword });
  const objects = new S3Client({ endpoint: 'http://[::1]:59000', region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: config.s3Key, secretAccessKey: config.s3Secret } });
  try {
    await waitFor(async () => (await database.query('SELECT status FROM ruyi_shares WHERE id=$1', [info.sharing.shareId])).rows[0]?.status === 'deleted', 'durable worker finishes erasure');
    const stored = await objects.send(new ListObjectsV2Command({ Bucket: 'ruyi-hosted', Prefix: `${info.sharing.shareId}/` }));
    assert.equal(stored.KeyCount, 0);
  } finally { await database.end(); objects.destroy(); }
  const oldShareId = info.sharing.shareId;
  info = await call('ruyi_design_start_review', { projectRoot: root, designRoot: design, share: true });
  remoteEnded = false;
  assert.notEqual(info.sharing.shareId, oldShareId);
  assert.equal((await context()).comments.length, 0, 'New share does not implicitly transfer old team feedback');
  assert.equal((await remoteCommand('end', { synchronizedCursor: 0, discardUnsynchronized: true })).status, 200);
  remoteEnded = true;
  await writeFile(path.join(output, 'workflow.json'), JSON.stringify({ environment: 'local Kubernetes', namespace, shareCreated: true, anonymousParticipants: 2, identityReloadAndNewTab: true, requests: 2, offlineCatchup: true, publishedRevision: published.id, formStatePreserved: true, independentAcceptance: true, remoteHistoryExpired: true, revokedStreamStopped: true, remoteEnded: true, remoteResourcesErased: true, localMirrorRetained: true, newShareDoesNotTransferFeedback: true, apiRestarted: !!namespace, cleanupWorkerResumed: !!namespace, browserErrors: errors }, null, 2));
  console.log('Hosted local Kubernetes browser workflow passed');
} catch (error) {
  const message = String(error.message).replace(/https?:\/\/[^\s"']+/g, '[redacted URL]');
  await writeFile(path.join(output, 'failure.json'), JSON.stringify({ name: error.name, message }, null, 2));
  throw new Error(message);
} finally {
  if (info?.sharing && !remoteEnded) await remoteCommand('end', { synchronizedCursor: 0, discardUnsynchronized: true }).catch(() => {});
  await browser?.close(); await client?.close().catch(() => {}); await transport?.close().catch(() => {});
  if (namespace) { try { kubectl(['scale', 'deployment/review-worker', '--replicas=1']); } catch {} }
  forwarding?.kill('SIGTERM');
  await rm(root, { recursive: true, force: true });
}
