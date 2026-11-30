import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { assertHostedServiceOrigin, hostedAccountPath, hostedServiceOrigin, isHostedServiceOrigin } from "../contracts/hosted-service.js";
import { HOSTED_PROTOCOL_VERSION, type HostedSnapshot } from "../../../shared/src/contracts/hosted.js";
import { HostedMirror, type HostedAssociation } from "./mirror.js";
import { hostedProjection } from "./projection.js";
import { assetHash, hostedDigest, readHostedAsset, validateHostedRevision } from "../../../shared/src/hosted/assets.js";
import { ensure } from "../../../shared/src/core/errors.js";
import type { ReviewSession } from "../core/sessions/index.js";
import type { Revision } from "../core/revisions/index.js";
import { HostedKeyStore } from "./account-key.js";
import type { PublicationInput } from "../../../shared/src/contracts/publication.js";
import type { Comment } from "../core/feedback/index.js";

export class HostedConnection {
  readonly mirror: HostedMirror;
  readonly keys = new HostedKeyStore();
  private controller = new AbortController();
  private running?: Promise<void>;
  private syncTail: Promise<unknown> = Promise.resolve();
  private reconciling?: Promise<void>;
  private pushRetryAt = 0;
  private pushRetryDelay = 500;
  connected = false;
  lastSynchronized?: number;
  error?: string;
  pushError?: string;
  private lastAcknowledged = 0;
  constructor(readonly session: ReviewSession) { this.mirror = new HostedMirror(session.store); }
  get ready() { const value = this.mirror.association(); return !!value?.initialized && !value.ended && isHostedServiceOrigin(value.baseUrl); }
  association() { const value = this.mirror.association(); ensure(value && !value.ended, "share_closed", "No active share", 410); assertHostedServiceOrigin(value.baseUrl); return value; }
  info() {
    const value = this.mirror.association();
    if (value && !isHostedServiceOrigin(value.baseUrl)) return { shareId: value.shareId, initialized: false, ended: value.ended, connected: false, error: "untrusted_hosted_origin", reviewUrl: undefined, managementUrl: undefined };
    const accountPath = value?.accountId ? hostedAccountPath() : "";
    const sharePath = accountPath ? "/share?site=membership&" : value?.baseUrl === "https://ruyi.dev.test:34000" ? "/share?" : "/?";
    return value ? { shareId: value.shareId, baseUrl: value.baseUrl, initialized: value.initialized, ended: value.ended, connected: this.connected, lastSynchronized: this.lastSynchronized, error: this.error, pushError: this.pushError, remoteCursor: this.mirror.snapshot()?.cursor ?? 0,
      ...(value.initialized ? {
      reviewUrl: `${value.baseUrl}${sharePath}session=${value.shareId}&hosted=1#token=${value.invitationCredential}`,
      managementUrl: `${value.baseUrl}${sharePath}session=${value.shareId}&hosted=1#${value.accountId ? "" : `token=${value.ownerCredential}&`}invitation=${value.invitationCredential}` } : {}) } : undefined;
  }
  project() { const snapshot = this.mirror.snapshot(); return snapshot ? hostedProjection(snapshot) : undefined; }
  pendingRevision(snapshot = this.mirror.snapshot()) {
    const local = this.session.active();
    if (!this.ready || !local || !snapshot?.state.activeRevision || snapshot.state.activeRevision === local.id) return;
    if (snapshot.state.revisions.some(revision => revision.id === local.id && !revision.reconciling && revision.status !== "candidate")) return;
    return local;
  }

  private localComments() {
    return this.session.store.all<Comment & { originShareId?: string }>("comment").filter(comment => !comment.originShareId);
  }

  private reconcile(snapshot: HostedSnapshot) {
    if (this.reconciling) return this.reconciling;
    const task = this.reconcileLocal(snapshot).finally(() => { this.reconciling = undefined; });
    this.reconciling = task;
    return task;
  }

  private async reconcileInBackground(snapshot: HostedSnapshot) {
    if (Date.now() < this.pushRetryAt) return;
    try {
      await this.reconcile(snapshot);
      this.pushRetryAt = 0;
      this.pushRetryDelay = 500;
      this.pushError = undefined;
    } catch (error: any) {
      if (error.status === 410) throw error;
      this.pushError = error.code ?? "push_disconnected";
      this.pushRetryAt = Date.now() + this.pushRetryDelay;
      this.pushRetryDelay = Math.min(this.pushRetryDelay * 2, 15000);
    }
  }

  private async reconcileLocal(snapshot: HostedSnapshot) {
    if (!this.ready || this.session.sharingSetup || this.session.publishing || this.controller.signal.aborted) return;
    const busy = snapshot.state.batches.filter(batch => batch.status === "queued" || batch.status === "processing");
    const revision = this.pendingRevision(snapshot);
    const removed = new Set(snapshot.state.prunedRequestIds);
    for (const entry of snapshot.state.audit) if (entry.action === "delete" && entry.targetId) removed.add(entry.targetId);
    const known = new Set(snapshot.state.requests.map(request => request.id));
    const locked = new Set(busy.flatMap(batch => batch.items.map(item => item.request.id)));
    const checkpoint = this.session.store.get<{ id: string; digests: Record<string, string>; generation?: number }>("hosted-feedback-sync", snapshot.shareId)
      ?? { id: snapshot.shareId, digests: {} };
    const changes = this.localComments().filter(comment => !removed.has(comment.id) && !locked.has(comment.id))
      .map(comment => ({ comment, digest: hostedDigest(comment) }))
      .filter(({ comment, digest }) => checkpoint.digests[comment.id] !== digest || !known.has(comment.id));
    if ((!revision || busy.length) && !changes.length) return;

    this.session.publishing = true;
    try {
      let revisionError: unknown;
      if (revision && !busy.length) {
        try {
          await this.uploadAndPublish(revision, {
            source: "sync", expectedBaseRevision: snapshot.state.activeRevision,
            operationId: `sync-revision:${revision.id}:${snapshot.state.activeRevision}`,
          });
        } catch (error) { revisionError = error; }
      }
      for (let offset = 0; offset < changes.length; offset += 50) {
        const group = changes.slice(offset, offset + 50);
        const comments = group.map(({ comment }) => comment);
        const generation = (checkpoint.generation ?? 0) + 1;
        await this.command("import", { comments, reconcile: true }, `sync-feedback:${generation}:${hostedDigest(comments)}`);
        for (const { comment, digest } of group) checkpoint.digests[comment.id] = digest;
        checkpoint.generation = generation;
        this.session.store.put("hosted-feedback-sync", checkpoint);
      }
      if (revisionError) throw revisionError;
    } finally { this.session.publishing = false; }
  }
  private async credential(association: HostedAssociation) {
    if (!association.accountId) return association.ownerCredential;
    const key = await this.keys.read();
    ensure(key, "account_key_required", "请先通过 ruyi-design key set 配置账号 API Key。", 401);
    ensure(key.origin === association.baseUrl && key.accountId === association.accountId, "account_changed",
      "此项目属于原账号。配置同账号的 Key 可恢复原分享。", 409);
    return key.key;
  }

  private createInput(association: HostedAssociation) {
    return {
      protocolVersion: 1, operationId: association.creationOperation,
      name: association.creationName ?? this.session.active()!.manifest.name,
      invitationCredential: association.invitationCredential,
      ...(association.accountId ? { bindingId: association.bindingId } : { ownerCredential: association.ownerCredential }),
    };
  }

  private endpoint(association: HostedAssociation, route: string) {
    return association.baseUrl + (association.accountId ? hostedAccountPath() : "") + route;
  }

  async api(route: string, body?: unknown, method?: string, credential?: string, signal?: AbortSignal) {
    const association = this.association();
    const response = await fetch(this.endpoint(association, route), {
      redirect: "error",
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { Authorization: `Bearer ${credential ?? await this.credential(association)}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body), signal: signal ?? AbortSignal.timeout(30000),
    });
    const data = await response.json() as any;
    if (!response.ok) throw Object.assign(new Error(data.error?.message ?? "Hosted request failed"), { code: data.error?.code, status: response.status });
    return data;
  }
  sync(resyncRequired = false): Promise<HostedSnapshot> {
    const work = this.syncTail.catch(() => {}).then(async () => {
      const value = this.association();
      const snapshot = await this.api(`/api/shares/${value.shareId}/snapshot`) as HostedSnapshot;
      ensure(snapshot.protocolVersion === HOSTED_PROTOCOL_VERSION && snapshot.shareId === value.shareId, "protocol_mismatch", "Unexpected hosted snapshot");
      this.mirror.apply(snapshot, resyncRequired || snapshot.cursor < (this.mirror.snapshot()?.cursor ?? 0));
      await this.acknowledgeSynchronization();
      this.connected = true; this.lastSynchronized = Date.now(); this.error = undefined;
      return snapshot;
    });
    this.syncTail = work;
    return work;
  }
  private async acknowledgeSynchronization() {
    const value = this.association(), cursor = this.mirror.snapshot()?.cursor;
    if (cursor === undefined) return;
    await this.api(`/api/shares/${value.shareId}/synchronization`, { cursor });
    this.lastAcknowledged = Date.now();
  }
  async command(action: string, fields: object = {}, operationId: string = randomUUID()) {
    const association = this.association();
    const result = await this.api(`/api/shares/${association.shareId}/commands`, { protocolVersion: 1, shareId: association.shareId, operationId, action, ...fields });
    if (action === "rotate") this.mirror.bind({ ...association, invitationCredential: (fields as { invitationCredential: string }).invitationCredential });
    if (action !== "end") await this.sync();
    return result;
  }
  async create(validate: (revision: Revision) => Promise<void>) {
    const url = new URL(hostedServiceOrigin());
    let association = this.mirror.association();
    if (!association || association.ended) {
      const configured = await this.keys.read();
      const development = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.hostname.endsWith(".dev.test");
      ensure(configured || development, "account_key_required", "请先通过 ruyi-design key set 配置账号 API Key。", 401);
      ensure(!configured || !association?.accountId || association.accountId === configured.accountId, "account_changed",
        "此项目属于原账号，无法使用其他账号的 Key 重新分享。", 409);
      ensure(!association?.accountId || configured, "account_key_required", "请配置原账号的 API Key。", 401);
      association = {
        id: "association", shareId: randomUUID(), baseUrl: url.origin, invitationCredential: randomBytes(32).toString("hex"),
        creationOperation: randomUUID(), creationName: this.session.active()!.manifest.name.slice(0, 80), initialized: false, ended: false,
        ...(configured ? { accountId: configured.accountId, bindingId: association?.bindingId ?? randomUUID(), projectId: association?.projectId }
          : { ownerCredential: randomBytes(32).toString("hex") }),
      };
      this.mirror.bind(association);
    }
    ensure(association.baseUrl === url.origin, "share_conflict", "A different hosted origin is already associated");
    if (!association.initialized) {
      const result = await this.api("/api/shares", this.createInput(association));
      if (association.accountId) ensure(result.accountId === association.accountId && (!association.projectId || result.projectId === association.projectId),
        "share_conflict", "官方服务返回了其他账号或项目，已保留原关联。", 409);
      // Provisional UUID is not a cloud identity and cannot hold any feedback yet.
      this.session.store.put("hosted", { ...association, shareId: result.shareId, ...(result.projectId && { projectId: result.projectId }) });
      association = this.mirror.association()!;
      const revision = this.session.active()!;
      await validate(revision);
      const snapshot = await this.sync();
      if (snapshot.state.activeRevision !== revision.id) await this.uploadAndPublish(revision, { source: snapshot.state.activeRevision ? "conversation" : "initial", operationId: `${association.creationOperation}:initial:${revision.id}`, expectedBaseRevision: snapshot.state.activeRevision,
        ...(snapshot.state.activeRevision ? { request: "创建分享时同步当前已发布的本地原型" } : {}) });
      // Source records are preserved locally. Historical ownership is never assigned by name.
      for (let attempt = 0; attempt < 10; attempt++) {
        const originals = this.localComments();
        for (let offset = 0; offset < originals.length; offset += 50) {
          const comments = originals.slice(offset, offset + 50);
          await this.command("import", { comments }, `${association.creationOperation}:feedback:${offset}:${hostedDigest(comments)}`);
        }
        const current = this.localComments();
        if (hostedDigest(current) === hostedDigest(originals)) {
          const retainedLegacyIds = originals.map(comment => comment.id);
          await this.command("import", { comments: [], retainedLegacyIds }, `${association.creationOperation}:retained:${hostedDigest(retainedLegacyIds)}`);
          if (hostedDigest(this.localComments()) !== hostedDigest(originals)) continue;
          this.session.store.transaction(() => {
            this.session.store.put("hosted-feedback-sync", {
              id: association!.shareId, digests: Object.fromEntries(originals.map(comment => [comment.id, hostedDigest(comment)])),
            });
            this.mirror.bind({ ...association!, initialized: true });
          });
          break;
        }
      }
      ensure(this.ready, "local_feedback_changed", "Local feedback kept changing; retry sharing without losing local input", 409);
    } else await this.reconcile(await this.sync());
    this.start(); return this.info();
  }
  async uploadAndPublish(revision: Revision, fields: { source: "initial" | "feedback" | "conversation" | "sync"; operationId: string; expectedBaseRevision?: string; batchId?: string; leaseToken?: string; request?: string }) {
    const association = this.association();
    const prior = await this.api(`/api/shares/${association.shareId}/operations/${encodeURIComponent(fields.operationId)}`);
    if (prior.found) {
      ensure(prior.result.revisionId === revision.id, "key_conflict", "Publication key belongs to another revision", 409);
      await this.sync(); return prior.result;
    }
    const root = path.join(this.session.dataRoot, "revisions", revision.id);
    const files = [];
    for (const [file, expectedHash] of Object.entries(revision.hashes)) {
      const bytes = await readHostedAsset(root, file);
      const sha256 = assetHash(bytes);
      ensure(sha256 === expectedHash, "snapshot_changed", "Published local asset no longer matches its snapshot");
      files.push({ path: file, size: bytes.length, sha256 });
    }
    const candidate = validateHostedRevision({ id: revision.id, manifest: revision.manifest, files });
    const existing = this.mirror.snapshot()?.state.revisions.find(item => item.id === revision.id);
    const reconcile = fields.source === "sync";
    const retry = reconcile && existing?.status === "expired" ? `:${existing.created}` : "";
    await this.command("candidate", { revision: candidate, expectedBaseRevision: fields.expectedBaseRevision, ...(reconcile ? { reconcile: true } : {}) }, `${fields.operationId}:candidate${retry}`);
    const uploadCredential = association.accountId
      ? (await this.api(`/api/shares/${association.shareId}/uploads/${candidate.id}/credential`, {}, "POST")).token
      : await this.credential(association);
    for (const file of candidate.files) {
      const bytes = await readHostedAsset(root, file.path);
      const response = await fetch(this.endpoint(association, `/api/shares/${association.shareId}/assets/${candidate.id}/${file.sha256}`), { method: "PUT", redirect: "error", headers: { Authorization: `Bearer ${uploadCredential}`, "Content-Type": "application/octet-stream" }, body: new Uint8Array(bytes), signal: AbortSignal.timeout(30000) });
      ensure(response.ok, "upload_failed", "Local design verified, but shared upload failed", 503);
    }
    const { operationId, ...publication } = fields;
    return this.command("publish", { ...publication, revisionId: candidate.id, validationDigest: hostedDigest(candidate) }, operationId);
  }
  async publish(input: PublicationInput, revision: Revision) {
    return this.uploadAndPublish(revision, { source: input.source ?? "feedback", operationId: input.idempotencyKey, expectedBaseRevision: input.expectedBaseRevision,
      ...(input.source === "conversation" ? { request: input.request } : { batchId: input.batchId, leaseToken: input.leaseToken }) });
  }
  async end(discardUnsynchronized = false) {
    let association = this.association();
    try {
      if (!association.initialized) {
        const value = await this.api("/api/shares", this.createInput(association));
        association = { ...association, shareId: value.shareId }; this.session.store.put("hosted", association);
      }
      const synchronizedCursor = this.mirror.snapshot()?.cursor ?? 0;
      await this.command("end", { synchronizedCursor, discardUnsynchronized }, `${association.creationOperation}:end:${synchronizedCursor}:${discardUnsynchronized}`);
    }
    catch (error: any) { if (error.status !== 410) throw error; }
    this.finishLocally();
    return { status: "closing", localDataRetained: true };
  }
  private finishLocally() {
    const association = this.mirror.association(), projection = association?.initialized ? this.project() : undefined;
    this.session.store.transaction(() => {
      if (projection) {
        for (const comment of projection.comments) this.session.store.put("comment", { ...comment, originShareId: association?.shareId, status: comment.status === "submitted" ? "draft" : comment.status });
        for (const batch of projection.batches) this.session.store.put("batch", { ...batch, status: ["queued", "processing"].includes(batch.status) ? "completed" : batch.status, originShareId: association?.shareId });
      }
      this.mirror.end(); this.session.store.event("hosted.ended", { shareId: association?.shareId });
    });
    this.close(); if (this.session.hosted === this) this.session.hosted = undefined;
  }
  start() { if (!this.running) this.running = this.loop(); }
  close() { this.controller.abort(); this.connected = false; }
  private async loop() {
    let delay = 500;
    while (!this.controller.signal.aborted) {
      try {
        const association = this.association(); await this.reconcileInBackground(await this.sync());
        const response = await fetch(this.endpoint(association, `/api/shares/${association.shareId}/events?cursor=${this.mirror.snapshot()?.cursor ?? 0}`), { redirect: "error", headers: { Authorization: `Bearer ${await this.credential(association)}` }, signal: this.controller.signal });
        ensure(response.ok && response.body, "sync_failed", "Shared event connection unavailable", response.status);
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        try {
          while (!this.controller.signal.aborted) {
            const { value, done } = await reader.read(); if (done) throw new Error("Shared event connection closed");
            buffer += value;
            ensure(buffer.length < 1024 * 1024, "protocol_mismatch", "Shared event exceeds limit");
            let boundary;
            while ((boundary = buffer.indexOf("\n\n")) >= 0) {
              const event = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
              const line = event.split("\n").find(line => line.startsWith("data: "));
              if (!line) continue;
              const data = JSON.parse(line.slice(6));
              const cached = this.mirror.snapshot();
              if (data.resyncRequired || data.nextCursor > (cached?.cursor ?? 0)) await this.reconcileInBackground(await this.sync(!!data.resyncRequired));
              else {
                if (Date.now() - this.lastAcknowledged >= 5000) await this.acknowledgeSynchronization();
                if (cached && this.pushError) await this.reconcileInBackground(cached);
              }
            }
            delay = 500;
          }
        } finally { await reader.cancel().catch(() => {}); }
      } catch (error: any) {
        this.connected = false; this.error = error.code ?? "sync_disconnected";
        if (this.controller.signal.aborted) break;
        if (error.status === 410) { this.finishLocally(); break; }
        await new Promise<void>(resolve => {
          const done = () => { clearTimeout(timer); this.controller.signal.removeEventListener("abort", done); resolve(); };
          const timer = setTimeout(done, delay); this.controller.signal.addEventListener("abort", done, { once: true });
        });
        delay = Math.min(delay * 2, 15000);
      }
    }
  }
}
