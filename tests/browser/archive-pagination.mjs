import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ReviewServer, startSchema } from '../../packages/mcp/dist/packages/mcp/src/server/index.js';
import { launchValidationBrowser } from '../../packages/mcp/dist/packages/mcp/src/core/browser/index.js';
const root = await mkdtemp(path.join(os.tmpdir(), 'ruyi-pagination-')), design = path.join(root, 'design');
let server, browser;
try {
  await mkdir(design);
  await writeFile(path.join(design, 'manifest.json'), JSON.stringify({ schemaVersion: 1, id: 'pagination', name: 'Pagination test', devices: [{ id: 'desktop', name: 'Desktop', width: 1000, height: 700 }], pages: [{ id: 'home', name: 'Home', states: [{ id: 'default', name: 'Default', entries: { desktop: { path: 'index.html' } } }] }] }));
  await writeFile(path.join(design, 'index.html'), '<html><style>body{display:grid;grid-template-columns:repeat(6,1fr);gap:25px;padding:30px}button{height:40px}</style><body>' + Array.from({ length: 47 }, (_, i) => `<button id="element-${i}">Element ${i + 1}</button>`).join('') + '</body></html>');
  server = await ReviewServer.start(startSchema.parse({ projectRoot: root, designRoot: design }));
  const ids = Array.from({ length: 47 }, () => randomUUID());
  ({ browser } = await launchValidationBrowser());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let releaseContext, contextArrived;
  const blockedContext = new Promise(resolve => { releaseContext = resolve; });
  const waitingContext = new Promise(resolve => { contextArrived = resolve; });
  let firstContext = true;
  await page.route('**/context', async route => {
    if (firstContext) { firstContext = false; contextArrived(); await blockedContext; }
    const response = await route.fetch(), context = await response.json();
    context.hosted = { actor: { id: 'owner', role: 'owner', name: '发起人' }, members: [] };
    context.comments = ids.map((id, i) => ({ id, discussionId: id, authorId: 'owner', authorName: '发起人', text: `Archived ${i + 1}`, status: 'resolved', messageVersion: 1, createdAt: i, thread: [], results: [], target: { kind: 'page', objectId: 'home', stateId: 'default', deviceId: 'desktop', revisionId: context.revision.id, context: { anchor: { selector: `#element-${i}`, tag: 'button' } } } }));
    await route.fulfill({ response, json: context });
  });
  await page.goto(server.info().reviewUrl, { waitUntil: 'domcontentloaded' });
  await waitingContext;
  await page.locator('#archive-tab').click();
  releaseContext();
  await page.locator('#archive-pagination').waitFor();
  const pager = page.locator('#archive-pagination'), next = pager.getByRole('button', { name: '下一页', exact: true });
  const groups = () => page.locator('.discussion-group').evaluateAll(ns => ns.map(n => n.dataset.discussionId));
  assert.deepEqual(await groups(), ids.slice(0, 20));
  await next.click(); await next.click(); assert.deepEqual(await groups(), ids.slice(40));
  const frame = page.frameLocator('iframe');
  await frame.locator(`[data-ruyi-discussion="${ids[0]}"]`).click();
  await page.locator(`.discussion-group.selected[data-discussion-id="${ids[0]}"]`).waitFor();
  assert.deepEqual(await groups(), ids.slice(0, 20));
  // Repeating the same canvas selection after manual paging must still follow it.
  await next.click(); await next.click();
  await frame.locator(`[data-ruyi-discussion="${ids[0]}"]`).click();
  await page.locator(`.discussion-group.selected[data-discussion-id="${ids[0]}"]`).waitFor();
  assert.deepEqual(await groups(), ids.slice(0, 20));
  await frame.locator(`[data-ruyi-discussion="${ids[46]}"]`).click();
  await page.locator(`.discussion-group.selected[data-discussion-id="${ids[46]}"]`).waitFor();
  assert.deepEqual(await groups(), ids.slice(40));
  assert.deepEqual(errors, []);
  await mkdir('test-results/archive-marker-pagination', { recursive: true });
  await page.screenshot({ path: 'test-results/archive-marker-pagination/desktop.png' });
  const report = { passed: true, pageCounts: [20, 20, 7], earlyFilterBeforeContext: true, crossPageMarker: true, repeatedMarker: true, numberingStable: true, errors };
  await writeFile('test-results/archive-marker-pagination/result.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally { await browser?.close(); await server?.close(); await rm(root, { recursive: true, force: true }); }
