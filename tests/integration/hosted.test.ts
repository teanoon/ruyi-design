import { vi } from "vitest";
vi.mock("../../packages/mcp/src/contracts/hosted-service-origin.js", () => ({ HOSTED_SERVICE_ORIGIN: "http://127.0.0.1:58443" }));
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { readFile, mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { S3Client, CreateBucketCommand, ListObjectsV2Command, DeleteObjectsCommand, DeleteBucketCommand } from "@aws-sdk/client-s3";
import { HostedDatabase } from "../../apps/hosted/src/hosted/database.js";
import { HostedService } from "../../apps/hosted/src/hosted/service.js";
import { S3Assets } from "../../apps/hosted/src/hosted/s3.js";
import { assetHash, hostedDigest, validateHostedRevision, objectKey } from "../../packages/shared/src/hosted/assets.js";
import { hostedHttp } from "../../apps/hosted/src/hosted/http.js";
import { DeletionLedger } from "../../apps/hosted/src/hosted/deletions.js";
import { HostedBackups } from "../../apps/hosted/src/hosted/backup.js";
import { ReviewSession } from "../../packages/mcp/src/core/sessions/index.js";
import { HostedConnection } from "../../packages/mcp/src/hosted/client.js";

// Explicit opt-in: this suite requires PostgreSQL and S3 from the local k8s namespace.
const statePath = process.env.RUYI_HOSTED_TEST_STATE;
const secret = () => randomBytes(32).toString("hex");
describe.skipIf(!statePath)("hosted service against local Kubernetes dependencies", () => {
  let pool: Pool, db: HostedDatabase, service: HostedService, assets: S3Assets, ledger: DeletionLedger;
  let admin: Pool;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const schema = `hosted_test_${suffix}`, resourceBucket = `ruyi-test-${suffix}`, backupBucket = `${resourceBucket}-backups`;
  const created: string[] = [];
  beforeAll(async () => {
    const config = JSON.parse(await readFile(statePath!, "utf8"));
    const connection = { host: "::1", port: 55432, user: "ruyi", password: config.postgresPassword, database: "ruyi" };
    admin = new Pool(connection); await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({ ...connection, options: `-c search_path=${schema}` });
    db = new HostedDatabase(pool); await db.migrate(); await db.migrate();
    const client = new S3Client({ endpoint: "http://[::1]:59000", region: "us-east-1", forcePathStyle: true, credentials: { accessKeyId: config.s3Key, secretAccessKey: config.s3Secret } });
    for (const bucket of [resourceBucket, `${resourceBucket}-deletions`, backupBucket]) {
      try { await client.send(new CreateBucketCommand({ Bucket: bucket })); }
      catch (error: any) { if (!["BucketAlreadyOwnedByYou", "BucketAlreadyExists"].includes(error.name)) throw error; }
    }
    assets = new S3Assets(client, resourceBucket);
    ledger = new DeletionLedger(client, `${resourceBucket}-deletions`);
    service = new HostedService(db, assets, ledger, 2, 3600000);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const id of created) await db.mutate(id, async (row, tx) => {
      if (row.status === "deleted") return;
      row.status = "closing";
      await tx.query("INSERT INTO ruyi_deletions(share_id) VALUES($1) ON CONFLICT DO NOTHING", [id]);
    });
    await service.cleanup(); await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end();
    for (const bucket of [resourceBucket, `${resourceBucket}-deletions`, backupBucket]) {
      for (;;) {
        const page = await assets.client.send(new ListObjectsV2Command({ Bucket: bucket }));
        if (!page.Contents?.length) break;
        await assets.client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: page.Contents.map(object => ({ Key: object.Key! })) } }));
      }
      await assets.client.send(new DeleteBucketCommand({ Bucket: bucket }));
    }
    assets.client.destroy();
  });
  async function share() {
    const owner = secret(), invitation = secret();
    const body = { protocolVersion: 1, operationId: randomUUID(), name: "Team", ownerCredential: owner, invitationCredential: invitation };
    const first = await service.create(body); created.push(first.shareId);
    expect(await service.create(body)).toEqual(first);
    const id = first.shareId;
    const command = (credential: string, action: string, fields: object = {}, operationId = randomUUID()) => service.command(credential, { protocolVersion: 1, shareId: id, operationId, action, ...fields });
    const member = async (name = "同名") => {
      const credential = secret();
      const actor = await service.join(id, invitation, { protocolVersion: 1, name, credential });
      return { ...actor, credential };
    };
    async function publish(source: "initial" | "conversation" | "feedback" = "conversation", extra: object = {}) {
      const snapshot = await service.context(id, owner), expectedBaseRevision = snapshot.state.activeRevision;
      const manifest = { schemaVersion: 1, id: "demo", name: "Demo", devices: [{ id: "desktop", name: "Desktop", width: 1280, height: 800 }], pages: [{ id: "home", name: "Home", states: [{ id: "default", name: "Default", entries: { desktop: { path: "index.html" } } }] }] };
      const content = { "manifest.json": JSON.stringify(manifest), "index.html": `<html><head></head><body><button data-review-id="button">${randomUUID()}</button></body></html>` };
      const revision = validateHostedRevision({ id: randomUUID(), manifest, files: Object.entries(content).map(([path, bytes]) => ({ path, size: Buffer.byteLength(bytes), sha256: assetHash(bytes) })) });
      await command(owner, "candidate", { revision, expectedBaseRevision });
      for (const file of revision.files) await service.upload(id, owner, revision.id, file.sha256, Buffer.from(content[file.path as keyof typeof content]));
      await command(owner, "publish", { revisionId: revision.id, expectedBaseRevision, source, ...(source === "conversation" ? { request: "Make the requested change" } : {}), validationDigest: hostedDigest(revision), ...extra });
      return revision;
    }
    const revision = await publish("initial");
    const target = { kind: "page", objectId: "home", stateId: "default", deviceId: "desktop", revisionId: revision.id, context: { anchor: { selector: "button", reviewId: "button" } } };
    return { id, owner, invitation, command, member, publish, revision, target };
  }
  it("migrates idempotently and persists across independent pools", async () => {
    const s = await share();
    const other = new Pool(pool.options);
    try {
      const recovered = new HostedDatabase(other); await recovered.migrate();
      expect((await recovered.read(s.id)).state?.activeRevision).toBe(s.revision.id);
    } finally { await other.end(); }
  });
  it("separates names, enforces ownership and audits owner overrides", async () => {
    const s = await share(), a = await s.member(), b = await s.member();
    const request = await s.command(a.credential, "request", { target: s.target, text: "甲的要求" });
    await expect(s.command(b.credential, "edit", { messageId: request.messageId, expectedVersion: 1, text: "冒领" })).rejects.toThrow(/another participant/);
    await s.command(s.owner, "edit", { messageId: request.messageId, expectedVersion: 1, text: "代为修订" });
    const context = await service.context(s.id, b.credential);
    expect(context.state.messages[0].authorId).toBe(a.id);
    expect(context.state.audit.at(-1)?.actorId).toBe("owner");
    expect(JSON.stringify(context)).not.toContain(assetHash(a.credential));
    await expect(s.command(a.credential, "edit", { messageId: request.messageId, expectedVersion: 1, text: "陈旧覆盖" })).rejects.toThrow(/has changed/);
    await s.command(a.credential, "rename", { name: "新名字" });
    expect((await service.context(s.id, a.credential)).actor.id).toBe(a.id);
  });
  it("serializes simultaneous element requests into one discussion", async () => {
    const s = await share(), a = await s.member(), b = await s.member();
    await Promise.all([s.command(a.credential, "request", { target: s.target, text: "文案" }), s.command(b.credential, "request", { target: s.target, text: "尺寸" })]);
    const context = await service.context(s.id, s.owner);
    expect(context.state.discussions).toHaveLength(1); expect(context.state.requests).toHaveLength(2);
    const other = await share();
    await expect(service.context(other.id, a.credential)).rejects.toThrow(/Invalid/);
  });
  it("freezes batch input, retries safely and accepts requests independently", async () => {
    const s = await share(), a = await s.member(), b = await s.member();
    const ra = await s.command(a.credential, "request", { target: s.target, text: "文案" });
    const rb = await s.command(b.credential, "request", { target: s.target, text: "尺寸" });
    const op = randomUUID(), batch = await s.command(s.owner, "prepare", {}, op);
    expect((await s.command(s.owner, "prepare", {}, op)).id).toBe(batch.id);
    await expect(s.command(s.owner, "prepare", { requestIds: [ra.id] }, op)).rejects.toThrow(/another request/);
    const leaseToken = secret();
    await s.command(s.owner, "claim", { batchId: batch.id, owner: "AI", leaseToken });
    await expect(s.command(s.owner, "edit", { messageId: ra.messageId, expectedVersion: 1, text: "改写冻结输入" })).rejects.toThrow(/Frozen/);
    for (const r of [ra, rb]) await s.command(s.owner, "update", { batchId: batch.id, leaseToken, requestId: r.id, update: "modified", message: "已修改" });
    await s.publish("feedback", { batchId: batch.id, leaseToken });
    const result = (await service.context(s.id, a.credential)).state.requests.find(r => r.id === ra.id)!.results.at(-1)!;
    await expect(s.command(b.credential, "accept", { requestId: ra.id, resultId: result.id })).rejects.toThrow(/another participant/);
    await s.command(a.credential, "accept", { requestId: ra.id, resultId: result.id });
    const context = await service.context(s.id, s.owner);
    expect(context.state.requests.find(r => r.id === ra.id)?.status).toBe("resolved");
    expect(context.state.requests.find(r => r.id === rb.id)?.status).toBe("awaiting_review");
    await s.command(b.credential, "reply", { discussionId: ra.discussionId, text: "普通讨论", intent: "discussion" });
    expect((await service.context(s.id, a.credential)).state.requests.find(r => r.id === ra.id)?.status).toBe("resolved");
    await expect(s.command(s.owner, "delete", { requestId: ra.id })).rejects.toThrow(/unprocessed/);
  });
  it("keeps new change replies for the next round", async () => {
    const s = await share(), a = await s.member();
    const r = await s.command(a.credential, "request", { target: s.target, text: "修改" });
    const batch = await s.command(s.owner, "prepare"), leaseToken = secret();
    await s.command(s.owner, "claim", { batchId: batch.id, owner: "AI", leaseToken });
    await s.command(a.credential, "reply", { discussionId: r.discussionId, requestId: r.id, text: "新增要求", intent: "change" });
    await s.command(s.owner, "update", { batchId: batch.id, leaseToken, requestId: r.id, update: "modified", message: "旧要求已处理" });
    await s.publish("feedback", { batchId: batch.id, leaseToken });
    expect((await service.context(s.id, a.credential)).state.requests[0].status).toBe("draft");
    expect((await service.context(s.id, s.owner)).state.batches[0].items[0].replies).toHaveLength(0);
  });
  it("retains bounded history and removes only scoped objects", async () => {
    const s = await share();
    await s.publish(); await s.publish(); await service.cleanup();
    const context = await service.context(s.id, s.owner);
    expect(context.state.revisions.filter(r => r.status === "published")).toHaveLength(2);
    await expect(service.resource(s.id, s.invitation, s.revision.id, "index.html")).rejects.toThrow(/expired/);
    const objects = await assets.client.send(new ListObjectsV2Command({ Bucket: assets.bucket, Prefix: `${s.id}/${s.revision.id}/` }));
    expect(objects.KeyCount).toBe(0);
  });
  it("revokes existing credentials and rejects old invitations", async () => {
    const s = await share(), a = await s.member();
    await s.command(s.owner, "revoke", { participantId: a.id });
    await expect(service.context(s.id, a.credential)).rejects.toThrow(/revoked/);
    await s.command(s.owner, "rotate", { invitationCredential: secret() });
    await expect(service.context(s.id, s.invitation)).rejects.toThrow(/Invalid/);
  });
  it("rejects incomplete candidates and undeclared or corrupt resources", async () => {
    const s = await share();
    const revision = { ...s.revision, id: randomUUID() };
    await s.command(s.owner, "candidate", { revision, expectedBaseRevision: s.revision.id });
    const file = revision.files[0];
    await expect(service.upload(s.id, s.owner, revision.id, file.sha256, Buffer.from("wrong"))).rejects.toThrow(/mismatch/);
    await expect(s.command(s.owner, "publish", { revisionId: revision.id, expectedBaseRevision: s.revision.id, source: "conversation", request: "explicit", validationDigest: hostedDigest(revision) })).rejects.toBeDefined();
    expect((await service.context(s.id, s.owner)).state.activeRevision).toBe(s.revision.id);
    await expect(s.command(s.owner, "candidate", { revision: { ...revision, id: randomUUID() }, expectedBaseRevision: randomUUID() })).rejects.toThrow(/active revision/);
  });
  it("allows one concurrent publisher and recovers an expired batch lease", async () => {
    const s = await share();
    const candidates = [randomUUID(), randomUUID()].map(id => ({ ...s.revision, id }));
    for (const revision of candidates) {
      await s.command(s.owner, "candidate", { revision, expectedBaseRevision: s.revision.id });
      for (const file of revision.files) await service.upload(s.id, s.owner, revision.id, file.sha256, await assets.get(objectKey(s.id, s.revision.id, file.sha256)));
    }
    const attempts = await Promise.allSettled(candidates.map(r => s.command(s.owner, "publish", { revisionId: r.id, expectedBaseRevision: s.revision.id, source: "conversation", request: "explicit", validationDigest: hostedDigest(r) })));
    expect(attempts.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const member = await s.member(), current = await service.context(s.id, s.owner);
    const request = await s.command(member.credential, "request", { target: { ...s.target, revisionId: current.state.activeRevision }, text: "测试租约恢复" });
    const batch = await s.command(s.owner, "prepare"), oldToken = secret();
    await s.command(s.owner, "claim", { batchId: batch.id, owner: "old", leaseToken: oldToken });
    await db.mutate(s.id, row => { row.state!.batches.find(b => b.id === batch.id)!.leaseUntil = Date.now() - 1; });
    const nextToken = secret();
    await s.command(s.owner, "claim", { batchId: batch.id, owner: "new", leaseToken: nextToken });
    await expect(s.command(s.owner, "update", { batchId: batch.id, leaseToken: oldToken, requestId: request.id, update: "modified", message: "stale" })).rejects.toThrow(/lease/);
    await s.command(s.owner, "update", { batchId: batch.id, leaseToken: nextToken, update: "release" });
  });
  it("imports local history without assigning it to a matching nickname", async () => {
    const s = await share(), originalId = randomUUID();
    await s.command(s.owner, "import", { comments: [{ id: originalId, target: s.target, text: "原有本地反馈", status: "draft", thread: [], results: [] }] });
    const member = await s.member("历史本地用户");
    const imported = (await service.context(s.id, member.credential)).state.requests.find(r => r.id === originalId)!;
    await expect(s.command(member.credential, "edit", { messageId: imported.messageId, expectedVersion: 1, text: "冒领" })).rejects.toThrow(/another participant/);
  });
  it("recovers lost create and publish responses without duplicate shares or versions", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ruyi-hosted-fault-")), design = path.join(root, "design");
    await mkdir(design);
    const manifest = { schemaVersion: 1, id: "fault", name: "Fault", devices: [{ id: "desktop", name: "Desktop", width: 1000, height: 700 }], pages: [{ id: "home", name: "Home", states: [{ id: "default", name: "Default", entries: { desktop: { path: "index.html" } } }] }] };
    await writeFile(path.join(design, "manifest.json"), JSON.stringify(manifest));
    await writeFile(path.join(design, "index.html"), "<button>Before</button>");
    let session = await ReviewSession.open(root, design);
    let connection = new HostedConnection(session);
    session.hosted = connection;
    const original = session.feedback.add("Existing local feedback", { kind: "page", objectId: "home", stateId: "default", deviceId: "desktop", revisionId: session.active()!.id });
    const removable = session.feedback.add("Remove during interrupted sharing", { kind: "page", objectId: "home", stateId: "default", deviceId: "desktop", revisionId: session.active()!.id });
    const app = hostedHttp(service, { workspaceOrigin: "http://127.0.0.1:58443", previewDomain: "preview.localhost", signingKey: secret() });
    const originalFetch = globalThis.fetch;
    try {
      await app.listen({ host: "127.0.0.1", port: 58443 });
      let dropped = false;
      globalThis.fetch = async (input, init) => {
        const response = await originalFetch(input, init);
        if (!dropped && String(input).endsWith("/api/shares") && init?.method === "POST" && response.ok) { dropped = true; await response.body?.cancel(); throw new TypeError("Simulated lost create response"); }
        return response;
      };
      // This fault test injects an already-verified candidate callback; real browser validation is exercised by tests/browser/hosted.mjs.
      await expect(connection.create(async () => {})).rejects.toThrow(/lost create/);
      expect(connection.ready).toBe(false); expect(connection.info()?.reviewUrl).toBeUndefined();
      dropped = false;
      globalThis.fetch = async (input, init) => {
        const response = await originalFetch(input, init);
        if (!dropped && String(input).endsWith("/commands") && JSON.parse(String(init?.body ?? "{}")).action === "import" && response.ok) { dropped = true; await response.body?.cancel(); throw new TypeError("Simulated lost import response"); }
        return response;
      };
      await expect(connection.create(async () => {})).rejects.toThrow(/lost import/);
      globalThis.fetch = originalFetch;
      session.close(); session = await ReviewSession.open(root, design); connection = session.hosted!;
      expect(connection.info()?.initialized).toBe(false); expect(connection.ready).toBe(false);
      session.feedback.edit(original.id, "Updated during interrupted sharing");
      session.feedback.edit(removable.id);
      await writeFile(path.join(design, "index.html"), "<button>Locally updated while sharing was interrupted</button>");
      await session.publish({ source: "conversation", request: "Local update during interrupted sharing", idempotencyKey: "local-before-retry", expectedBaseRevision: session.active()!.id }, async () => {});
      expect(connection.ready).toBe(false);
      await connection.create(async () => {});
      const association = connection.association(); created.push(association.shareId);
      if (!association.ownerCredential) throw new Error("Legacy integration fixture must use a legacy owner credential");
      expect((await service.context(association.shareId, association.ownerCredential)).state.requests.filter(r => r.id === original.id)).toHaveLength(1);
      const imported = (await service.context(association.shareId, association.ownerCredential)).state;
      expect(imported.requests.some(r => r.id === removable.id)).toBe(false);
      expect(imported.messages.find(m => m.id === imported.requests.find(r => r.id === original.id)!.messageId)!.text).toBe("Updated during interrupted sharing");
      const versionsBeforePublish = imported.revisions.filter(r => r.status === "published").length;
      const base = session.active()!.id;
      await writeFile(path.join(design, "index.html"), "<button>After</button>");
      const args = { source: "conversation" as const, request: "Explicit fault test change", idempotencyKey: "lost-publish", expectedBaseRevision: base };
      dropped = false;
      globalThis.fetch = async (input, init) => {
        const response = await originalFetch(input, init);
        if (!dropped && String(input).endsWith("/commands") && JSON.parse(String(init?.body ?? "{}")).action === "publish" && response.ok) { dropped = true; await response.body?.cancel(); throw new TypeError("Simulated lost publish response"); }
        return response;
      };
      await expect(session.publish(args, async () => {})).rejects.toThrow(/lost publish/);
      globalThis.fetch = originalFetch;
      const recovered = await session.publish(args, async () => {});
      expect(recovered.id).not.toBe(base);
      const remote = await service.context(association.shareId, association.ownerCredential);
      expect(remote.state.activeRevision).toBe(recovered.id);
      expect(remote.state.revisions.filter(r => r.status === "published")).toHaveLength(versionsBeforePublish + 1);
      expect(session.store.get("comment", original.id).text).toBe("Updated during interrupted sharing");
      // A restored server can have a lower event head than a durable client cursor.
      const head = remote.cursor;
      connection.mirror.apply({ ...remote, cursor: head + 100 });
      connection.close(); connection = new HostedConnection(session); session.hosted = connection; connection.start();
      for (let n = 0; n < 50 && connection.mirror.snapshot()!.cursor > head; n++) await new Promise(resolve => setTimeout(resolve, 100));
      expect(connection.mirror.snapshot()!.cursor).toBe(head);
      expect(session.store.all("hosted-recovery")).toHaveLength(1);
      await connection.end(true);
      const pending = session.feedback.add("Cancel pending setup", { kind: "page", objectId: "home", stateId: "default", deviceId: "desktop", revisionId: session.active()!.id });
      connection = new HostedConnection(session); session.hosted = connection; dropped = false;
      globalThis.fetch = async (input, init) => {
        const response = await originalFetch(input, init);
        if (!dropped && String(input).endsWith("/commands") && JSON.parse(String(init?.body ?? "{}")).action === "import" && response.ok) { dropped = true; await response.body?.cancel(); throw new TypeError("Lost setup import before cancel"); }
        return response;
      };
      await expect(connection.create(async () => {})).rejects.toThrow(/before cancel/);
      globalThis.fetch = originalFetch; created.push(connection.association().shareId);
      session.feedback.edit(pending.id, "Newest local text survives cancellation");
      await connection.end(true);
      expect(session.store.get("comment", pending.id).text).toBe("Newest local text survives cancellation");
    } finally {
      globalThis.fetch = originalFetch; session.close(); await app.close(); await rm(root, { recursive: true, force: true });
    }
  });
  it("gates closing before cleanup and prevents restore from reviving shares", async () => {
    const s = await share();
    await expect(s.command(s.owner, "end", { synchronizedCursor: 0 })).rejects.toThrow(/not synchronized/);
    await s.command(s.owner, "end", { synchronizedCursor: 0, discardUnsynchronized: true });
    await expect(service.context(s.id, s.owner)).rejects.toThrow(/ended/);
    await expect(s.publish()).rejects.toThrow(/ended/);
    await db.enforceDeletionLedger(); await service.cleanup();
    const row = await db.read(s.id);
    expect(row.status).toBe("deleted"); expect(row.state).toBeNull();
    expect(await db.events(s.id, 0)).toHaveLength(0);
    const objects = await assets.client.send(new ListObjectsV2Command({ Bucket: assets.bucket, Prefix: `${s.id}/` }));
    expect(objects.KeyCount).toBe(0);
  });
  it("rejects management requests on preview hosts", async () => {
    const s = await share();
    const app = hostedHttp(service, { workspaceOrigin: "https://localhost:8443", previewDomain: "preview.localhost", signingKey: secret() });
    try {
      const response = await app.inject({ method: "GET", url: `/api/shares/${s.id}/snapshot`, headers: { host: `${s.id}.preview.localhost:8443`, authorization: `Bearer ${s.owner}` } });
      expect(response.statusCode).toBe(403);
      const forged = await app.inject({ method: "POST", url: `/api/shares/${s.id}/commands`, headers: { host: "localhost:8443", origin: "null", authorization: `Bearer ${s.owner}` }, payload: {} });
      expect(forged.statusCode).toBe(403);
      const a = await s.member(), b = await s.member();
      const request = await s.command(a.credential, "request", { target: s.target, text: "ownership" });
      const denied = await app.inject({ method: "POST", url: `/api/shares/${s.id}/commands`, headers: { host: "localhost:8443", authorization: `Bearer ${b.credential}` }, payload: { protocolVersion: 1, shareId: s.id, operationId: randomUUID(), action: "edit", messageId: request.messageId, expectedVersion: 1, text: "forged" } });
      expect(denied.statusCode).toBe(403);
    } finally { await app.close(); }
  });
  it("limits anonymous write traffic before processing oversized or invalid commands", async () => {
    const app = hostedHttp(service, { workspaceOrigin: "https://localhost:8443", previewDomain: "preview.localhost", signingKey: secret() });
    try {
      let last;
      for (let n = 0; n < 301; n++) last = await app.inject({ method: "POST", url: "/api/shares", headers: { host: "localhost:8443" }, payload: {} });
      expect(last!.statusCode).toBe(429);
    } finally { await app.close(); }
  });
  it("restores a bounded backup without reviving an ended share", async () => {
    const s = await share(), backups = new HostedBackups(db, assets.client, assets.bucket, backupBucket, ledger, 60000);
    const backup = await backups.create();
    await s.command(s.owner, "end", { synchronizedCursor: 0, discardUnsynchronized: true });
    await service.cleanup();
    const schema = `restore_${randomUUID().replaceAll("-", "")}`;
    await pool.query(`CREATE SCHEMA ${schema}`);
    const restoredPool = new Pool({ ...pool.options, options: `-c search_path=${schema}` });
    try {
      const restoredDb = new HostedDatabase(restoredPool); await restoredDb.migrate();
      const restorer = new HostedBackups(restoredDb, assets.client, assets.bucket, backupBucket, ledger, 60000);
      await restorer.restore(backup.id);
      await expect(restoredDb.read(s.id)).rejects.toThrow(/not found/);
      await backups.prune(Date.now() + 60001);
      const objects = await assets.client.send(new ListObjectsV2Command({ Bucket: backupBucket, Prefix: `${backup.id}/` }));
      expect(objects.KeyCount).toBe(0);
    } finally { await restoredPool.end(); await pool.query(`DROP SCHEMA ${schema} CASCADE`); }
  });
});
