import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { PoolClient } from "pg";
import { expect, it, vi } from "vitest";
import { ReviewSession } from "../../packages/mcp/src/core/sessions/index.js";
import { snapshot } from "../../packages/mcp/src/core/revisions/index.js";
import { assetHash } from "../../packages/shared/src/hosted/assets.js";
import { HostedConnection } from "../../packages/mcp/src/hosted/client.js";
import type { HostedDatabase, ShareRow } from "../../apps/hosted/src/hosted/database.js";
import type { DeletionLedger } from "../../apps/hosted/src/hosted/deletions.js";
import { hostedHttp } from "../../apps/hosted/src/hosted/http.js";
import { HostedService } from "../../apps/hosted/src/hosted/service.js";

vi.mock("../../packages/mcp/src/contracts/hosted-service-origin.js", () => ({ HOSTED_SERVICE_ORIGIN: "http://127.0.0.1:58443" }));

it("reconciles a divergent original share with local data, retries committed writes and retains later remote-only changes", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ruyi-reconcile-"));
  const design = path.join(root, "design");
  await mkdir(design);
  await writeFile(path.join(design, "manifest.json"), JSON.stringify({ schemaVersion: 1, id: "sync", name: "Sync", devices: [{ id: "desktop", name: "Desktop", width: 1000, height: 700 }], pages: [{ id: "home", name: "Home", states: [{ id: "default", name: "Default", entries: { desktop: { path: "index.html" } } }] }] }));
  const page = path.join(design, "index.html");
  await writeFile(page, "<!doctype html><h1>Shared base</h1>");
  const session = await ReviewSession.open(root, design);
  const initial = session.active()!;
  const owner = "original-owner", invite = "original-invitation", participant = "participant", shareId = randomUUID();
  const origin = "http://127.0.0.1:58443";
  const participantId = randomUUID();
  let row: ShareRow = { id: shareId, status: "active", creation_hash: "", creation_key: "", state: {
    name: "Sync", ownerHash: assetHash(owner), invitationHash: assetHash(invite), cursor: 0,
    members: [{ id: participantId, name: "Reviewer", role: "participant", credentialHash: assetHash(participant), revoked: false }],
    discussions: [], messages: [], requests: [], batches: [], audit: [], operations: {},
    revisions: [{ id: initial.id, manifest: initial.manifest, files: [], status: "published", source: "initial", created: initial.created }],
    activeRevision: initial.id,
  } };
  const database = {
    read: async () => structuredClone(row),
    mutate: async <T>(id: string, work: (stored: ShareRow, database: PoolClient) => Promise<T>, event?: string) => {
      expect(id).toBe(shareId);
      const transaction = structuredClone(row);
      const result = await work(transaction, {} as PoolClient);
      if (event) transaction.state!.cursor++;
      row = transaction;
      return result;
    },
  } as unknown as HostedDatabase;
  const files = new Map<string, Uint8Array>();
  const service = new HostedService(database, {
    async put(key, bytes) { files.set(key, bytes); },
    async get(key) { return files.get(key)!; },
    async deletePrefix() {},
  }, { has: async () => false } as unknown as DeletionLedger);
  const app = hostedHttp(service, { workspaceOrigin: origin, previewDomain: "localhost", signingKey: "x".repeat(32) });
  const command = (credential: string, action: string, fields: object) => service.command(credential, { protocolVersion: 1, shareId, operationId: randomUUID(), action, ...fields });
  const target = { kind: "page" as const, objectId: "home", stateId: "default", deviceId: "desktop", revisionId: initial.id, context: {} };
  const lost = new Set<string>();
  let injectFailures = false;
  let connection = new HostedConnection(session);
  session.hosted = connection;
  connection.mirror.bind({ id: "association", shareId, baseUrl: origin, ownerCredential: owner, invitationCredential: invite, creationOperation: randomUUID(), initialized: true, ended: false });
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/events")) {
      let tick: ReturnType<typeof setInterval>;
      let stop: () => void;
      return new Response(new ReadableStream({
        start(stream) {
          if (init?.signal?.aborted) { stream.close(); return; }
          tick = setInterval(() => stream.enqueue(Buffer.from(`data: ${JSON.stringify({ nextCursor: row.state!.cursor })}\n\n`)), 50);
          stop = () => { clearInterval(tick); stream.close(); };
          init?.signal?.addEventListener("abort", stop, { once: true });
        },
        cancel() {
          clearInterval(tick);
          init?.signal?.removeEventListener("abort", stop);
        },
      }));
    }
    const response = await app.inject({ method: (init?.method ?? "GET") as "GET" | "POST" | "PUT", url: url.pathname + url.search,
      headers: { ...init?.headers as Record<string, string>, host: url.host },
      payload: init?.body instanceof Uint8Array ? Buffer.from(init.body) : init?.body as string | undefined });
    const category = typeof init?.body === "string" && url.pathname.endsWith("/commands") && JSON.parse(init.body).action;
    if (injectFailures && (category === "publish" || category === "import") && response.statusCode === 200 && !lost.has(category)) {
      lost.add(category);
      throw new TypeError("Response lost after server commit");
    }
    return new Response(response.body, { status: response.statusCode });
  });
  try {
    const original = session.feedback.add("Original", target);
    await connection.create(async () => {});
    connection.close();
    const remote = (await service.context(shareId, owner)).state.requests.find(request => request.id === original.id)!;
    await command(owner, "edit", { messageId: remote.messageId, expectedVersion: 1, text: "Remote edit" });
    const reply = await command(participant, "reply", { requestId: remote.id, discussionId: remote.discussionId, text: "Remote-only reply" });
    const remoteOnly = await command(participant, "request", { target, text: "Remote-only comment" });
    const awaiting = row.state!.requests.find(request => request.id === original.id)!;
    const resultId = randomUUID();
    awaiting.status = "awaiting_review";
    awaiting.results.push({ id: resultId, batchId: randomUUID(), revisionId: initial.id, message: "Already reviewed", scope: "instance", action: "modified" });
    await command(owner, "accept", { requestId: original.id, resultId });
    const accepted = (await service.context(shareId, owner)).state.requests.find(request => request.id === original.id)!;
    await writeFile(page, "<!doctype html><h1>Cloud branch</h1>");
    const cloud = await snapshot(design, session.dataRoot);
    await connection.uploadAndPublish(cloud, { source: "conversation", expectedBaseRevision: initial.id, request: "Cloud update", operationId: randomUUID() });

    session.hosted = undefined;
    session.feedback.edit(original.id, "Local edit wins");
    await writeFile(page, "<!doctype html><h1>Local branch</h1>");
    const local = await session.publish({ source: "conversation", expectedBaseRevision: initial.id, request: "Local update", idempotencyKey: randomUUID() }, async () => {});
    connection = new HostedConnection(session);
    session.hosted = connection;
    expect(session.context().localAhead).toBe(true);
    injectFailures = true;
    connection.start();
    await vi.waitFor(() => {
      expect(connection.connected).toBe(true);
      expect(session.context()).toMatchObject({ localAhead: false, revision: { id: local.id } });
      expect(session.context().comments.find(comment => comment.id === original.id)?.text).toBe("Local edit wins");
      expect(session.store.get("hosted-feedback-sync", shareId)?.generation).toBe(2);
    }, { timeout: 3500 });
    expect(lost).toEqual(new Set(["publish", "import"]));
    const reconciled = (await service.context(shareId, owner)).state;
    expect(connection.association()).toMatchObject({ shareId, invitationCredential: invite });
    expect(reconciled.revisions.filter(revision => revision.id === local.id)).toEqual([expect.objectContaining({ baseRevision: cloud.id, source: "sync", status: "published" })]);
    expect(reconciled.requests.filter(request => request.id === original.id)).toHaveLength(1);
    expect(reconciled.requests.find(request => request.id === original.id)).toMatchObject({ status: "resolved", acceptances: accepted.acceptances, results: accepted.results });
    expect(reconciled.requests.some(request => request.id === remoteOnly.id)).toBe(true);
    expect(reconciled.messages.find(message => message.id === reply.id)).toEqual(reply);
    const rootMessage = reconciled.messages.find(message => message.id === remote.messageId)!;
    expect(rootMessage.text).toBe("Local edit wins");
    await command(owner, "edit", { messageId: remote.messageId, expectedVersion: rootMessage.version, text: "A later remote-only edit" });
    await connection.create(async () => {});
    expect(session.context().comments.find(comment => comment.id === original.id)?.text).toBe("A later remote-only edit");
  } finally {
    session.close();
    vi.unstubAllGlobals();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
