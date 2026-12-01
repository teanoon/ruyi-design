import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { ReviewServer } from "../../packages/mcp/dist/packages/mcp/src/server/index.js";
import { hostedHttp } from "../../apps/hosted/dist/apps/hosted/src/hosted/http.js";

const root = await mkdtemp(path.join(os.tmpdir(), "ruyi-component-overview-"));
const design = path.join(root, "design");
const samples = ["first", "last"];
const entry = { path: "example.html" };
const manifest = {
  schemaVersion: 1, id: "overview-fixture", name: "组件总览验证",
  devices: [{ id: "desktop", name: "桌面", width: 1000, height: 740 },
    { id: "mobile", name: "手机", width: 390, height: 844 }],
  components: [{
    id: "sample", name: "示例组件", implementation: ["example.html"],
    examples: samples.map(id => ({ id, name: id, entries: { desktop: entry, ...(id === "first" && { mobile: entry }) } })),
  }],
};
const layout = content => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body>${content}</body></html>`;
const source = (id, label) => `<section data-ruyi-example="${id}" style="height:580px"><h2>${label}</h2><div class="example-content"></div></section>`;
const buildOverview = (sequence) => layout(`
  <main></main>
  <script type="module">
    await new Promise(resolve => setTimeout(resolve, 130));
    const labels = await (await fetch(new URL("./labels.json", import.meta.url))).json();
    document.querySelector("main").innerHTML = ${JSON.stringify(sequence.map(id => source(id, id)).join(""))};
    for (const container of document.querySelectorAll(".example-content")) {
      const root = container.attachShadow({ mode: "open" });
      const label = container.parentElement.dataset.ruyiExample;
      const disabled = label === "last" ? " disabled" : "";
      root.innerHTML = '<button id="new-selector" data-review-id="shared"' + disabled + '>' + labels[label] + '</button><input id="draft">';
    }
  </script>`);
const componentUrl = (base, device = "desktop") => {
  const url = new URL(base);
  for (const [key, value] of Object.entries({ kind: "component", id: "sample", device })) url.searchParams.set(key, value);
  return url.href;
};
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
await mkdir(design);
await writeFile(path.join(design, "manifest.json"), JSON.stringify(manifest));
await writeFile(path.join(design, "example.html"), layout('<button id="legacy-selector" data-review-id="shared">Legacy target</button><input id="draft">'));
await writeFile(path.join(design, "labels.json"), JSON.stringify({ first: "first target", last: "last target" }));

function openPage(browser) {
  return browser.newPage({ viewport: { width: 1400, height: 900 } }).then(async page => {
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => window.addEventListener("message", ({ data }) => {
      if (data?.channel === "ruyi-design" && data.type === "examples-ready") window.readyOverview = data.frameId;
      if (data?.channel === "ruyi-design" && data.type === "restored" && data.payload?.ok)
        window.restoredFrame = data.frameId;
      if (data?.channel === "ruyi-design" && data.type === "selection" && data.payload?.exampleId === "unknown")
        window.receivedUnknown = true;
    }));
    return page;
  });
}
async function save(page, text) {
  await page.getByLabel("评论内容").fill(text);
  const [response] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/comments")),
    page.getByRole("button", { name: "保存评论", exact: true }).click(),
  ]);
  assert(response.ok());
  await page.locator(".comment-card").filter({ hasText: text }).waitFor();
}
async function verifyOverview(page, name, before) {
  const frame = page.locator("#canvas iframe");
  const preview = page.frameLocator("#canvas iframe");
  await page.waitForFunction(() => window.readyOverview && document.querySelector("#canvas iframe")?.name === window.readyOverview);
  assert.equal(await frame.count(), 1);
  assert.equal(await frame.getAttribute("width"), name === "desktop" ? "1000" : "390");
  const expected = name === "desktop" ? samples : samples.slice(0, 1);
  assert.deepEqual(await preview.locator("[data-ruyi-example]").evaluateAll(roots => roots.map(root => root.dataset.ruyiExample)), expected);
  assert(before() === 1, "Expected exactly one overview document request for this navigation");
  return preview;
}
async function assertLocation(page, text, original = false) {
  const discussion = page.locator(".discussion-group").filter({ hasText: text });
  await discussion.getByRole("button", { name: original ? "查看原版本" : "定位元素", exact: true }).click();
  await page.getByText(original ? "已在原版本中定位元素。" : "已切换到评论对应的设计并定位元素。", { exact: true }).waitFor();
}

async function hostedFixture(server, revisions) {
  const owner = "fixture-owner";
  const credential = randomUUID();
  const id = randomUUID();
  const member = { id: owner, name: "评审参与者", role: "member", credentialHash: digest(credential) };
  const snapshots = await Promise.all(revisions.map(async revision => {
    const files = await Promise.all(Object.entries(revision.hashes).map(async ([file, sha256]) => ({
      path: file, sha256, size: (await readFile(path.join(server.session.dataRoot, "revisions", revision.id, file))).length,
    })));
    return { ...revision, files, status: "published" };
  }));
  const snapshot = () => {
    const comments = server.session.context().comments;
    const requests = comments.map(comment => ({
      ...comment, authorId: owner, discussionId: comment.id, messageId: comment.id,
    }));
    const messages = comments.map(comment => ({
      id: comment.id, requestId: comment.id, authorId: owner, text: comment.text, version: 1, at: comment.createdAt,
    }));
    return { shareId: id, actor: member, cursor: 0, state: {
      activeRevision: revisions.at(-1).id, revisions: snapshots, requests, messages, batches: [], members: [member],
    } };
  };
  const socket = createServer();
  await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  const origin = `http://localhost:${port}`;
  const app = hostedHttp({
    assertOpen: async requested => assert.equal(requested, id),
    contextWithAccess: async () => ({ snapshot: snapshot(), access: {} }),
    context: async () => snapshot(),
    command: async (bearer, command) => {
      assert.equal(bearer, credential);
      assert.equal(command.action, "request");
      server.session.validateTarget(command.target);
      const saved = server.session.feedback.add(command.text, command.target);
      return { ...saved, discussionId: saved.id };
    },
    db: { read: async () => ({ status: "active", state: snapshot().state }), events: async () => [] },
    assets: { get: async key => {
      const [, revision, sha256] = key.split("/");
      const file = snapshots.find(item => item.id === revision)?.files.find(item => item.sha256 === sha256);
      return readFile(path.join(server.session.dataRoot, "revisions", revision, file.path));
    } },
  }, { workspaceOrigin: origin, previewDomain: "localhost", signingKey: randomUUID(), cleanupEnabled: false });
  await app.listen({ host: "127.0.0.1", port });
  return { app, url: `${origin}/?hosted=1&session=${id}#token=${credential}` };
}

let server, browser, hosted;
try {
  server = await ReviewServer.start({ projectRoot: root, designRoot: design, host: "127.0.0.1", port: 0, previewPort: 0 });
  browser = await chromium.launch();
  const page = await openPage(browser);
  const legacy = server.session.active();
  await page.goto(componentUrl(server.info().reviewUrl));
  assert.equal(await page.locator("#canvas iframe").count(), 2);
  await page.frameLocator("#canvas iframe").nth(1).getByText("Legacy target").click();
  await save(page, "历史示例评论");
  const comment = server.session.context().comments[0];
  assert.equal(comment.target.exampleId, "last");
  await page.getByRole("button", { name: "预览", exact: true }).click();
  await page.frameLocator("#canvas iframe").nth(1).locator("#draft").fill("保留在原示例的表单");
  const overview = { desktop: { path: "overview.html" }, mobile: { path: "mobile.html" } };
  await writeFile(path.join(design, "manifest.json"), JSON.stringify({
    ...manifest, components: [{ ...manifest.components[0], overview }],
  }));
  await writeFile(path.join(design, "overview.html"), buildOverview(["last", "first"]));
  await writeFile(path.join(design, "mobile.html"), buildOverview(["first"]));
  const publish = key => server.publish({
    source: "conversation", request: "Add component overview", idempotencyKey: key, expectedBaseRevision: legacy.id,
  });
  await assert.rejects(publish("wrong-order"), /Expected ordered example roots first, last/);
  assert.equal(server.session.active().id, legacy.id);
  await writeFile(path.join(design, "overview.html"), buildOverview(samples));
  const latest = await publish("valid-overview");
  const migrated = page.frameLocator('#canvas iframe[src*="/overview.html"]');
  await migrated.locator('[data-ruyi-example="last"] #draft').waitFor();
  await page.waitForFunction(() => {
    const frame = document.querySelector("#canvas iframe");
    return frame?.src.includes("overview.html") && frame.name === window.restoredFrame;
  });
  assert.equal(await migrated.locator('[data-ruyi-example="last"] #draft').inputValue(), "保留在原示例的表单");
  assert.equal(await migrated.locator('[data-ruyi-example="first"] #draft').inputValue(), "");
  let requests = 0;
  page.on("request", request => {
    if (request.isNavigationRequest() && /\/(?:overview|mobile)\.html/.test(request.url())) requests++;
  });
  await page.reload();
  const preview = await verifyOverview(page, "desktop", () => requests);
  await preview.locator("body").evaluate((_, origin) => parent.postMessage({
    version: 1, channel: "ruyi-design", frameId: name, type: "selection", payload: { exampleId: "unknown" },
  }, origin), new URL(page.url()).origin);
  await page.waitForFunction(() => window.receivedUnknown);
  assert.equal(await page.locator("#composer").isHidden(), true);
  const last = preview.locator('[data-ruyi-example="last"] button');
  await assertLocation(page, "历史示例评论");
  const dialogPin = preview.getByRole("button", { name: "查看讨论 01" });
  await dialogPin.waitFor();
  // Each example repeats the stable ID. The old comment still locates only the last example.
  const y = await last.evaluate(element => element.getBoundingClientRect().top);
  const outline = preview.locator("div[data-ruyi-design-overlay][aria-hidden]");
  assert(Math.abs(await outline.evaluate(element => element.getBoundingClientRect().top) - y) < 1);
  assert.equal(server.session.context().comments[0].target.revisionId, legacy.id);
  await last.scrollIntoViewIfNeeded();
  const box = await last.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.getByLabel("评论内容").waitFor();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await assertLocation(page, "历史示例评论", true);
  assert.equal(await page.locator("#canvas iframe").count(), 2);
  await page.locator("#return-latest").click();
  await page.getByText("已切换到评论对应的设计并定位元素。", { exact: true }).waitFor();
  requests = 0;
  await page.locator("#device").selectOption("mobile");
  await verifyOverview(page, "mobile", () => requests);
  await page.close();

  hosted = await hostedFixture(server, [legacy, latest]);
  const remote = await openPage(browser);
  let hostedRequests = 0;
  remote.on("request", request => {
    if (request.isNavigationRequest() && request.url().includes("/overview.html")) hostedRequests++;
  });
  await remote.goto(componentUrl(hosted.url));
  const remotePreview = await verifyOverview(remote, "desktop", () => hostedRequests);
  await remotePreview.locator('[data-ruyi-example="first"] button').click();
  await save(remote, "托管示例评论");
  const saved = server.session.context().comments.find(comment => comment.text === "托管示例评论");
  assert.equal(saved.target.exampleId, "first");
  assert.equal(saved.target.context.anchor.reviewId, "shared");
  assert(!new URL(saved.target.context.url).searchParams.has("__ruyi_preview"));
  await assertLocation(remote, "历史示例评论");
  await assertLocation(remote, "历史示例评论", true);
  assert.equal(await remote.locator("#canvas iframe").count(), 2);
  console.log("Component overview passed in local and hosted workspaces");
} finally {
  await browser?.close();
  await hosted?.app.close();
  await server?.close();
  await rm(root, { recursive: true, force: true });
}
