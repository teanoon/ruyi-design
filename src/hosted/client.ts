import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { assertHostedServiceOrigin, hostedServiceOrigin, isHostedServiceOrigin } from "../contracts/hosted-service.js";
import { HOSTED_PROTOCOL_VERSION, type HostedSnapshot } from "../contracts/hosted.js";
import { HostedMirror, type HostedAssociation } from "./mirror.js";
import { hostedProjection } from "./projection.js";
import { assetHash, hostedDigest, readHostedAsset, validateHostedRevision } from "./assets.js";
import { ensure } from "../core/errors.js";
import type { ReviewSession } from "../core/sessions/index.js";
import type { Revision } from "../core/revisions/index.js";
import type { PublicationInput } from "../contracts/publication.js";

export class HostedConnection {
  readonly mirror: HostedMirror;
  private controller = new AbortController();
  private running?: Promise<void>;
  private syncTail: Promise<unknown> = Promise.resolve();
  connected = false;
  lastSynchronized?: number;
  error?: string;
  private lastAcknowledged = 0;
  constructor(readonly session: ReviewSession) { this.mirror = new HostedMirror(session.store); }
  get ready() { const value = this.mirror.association(); return !!value?.initialized && !value.ended && isHostedServiceOrigin(value.baseUrl); }
  association() { const value = this.mirror.association(); ensure(value && !value.ended, "share_closed", "No active share", 410); assertHostedServiceOrigin(value.baseUrl); return value; }
  info() {
    const value = this.mirror.association();
    if (value && !isHostedServiceOrigin(value.baseUrl)) return { shareId: value.shareId, initialized: false, ended: value.ended, connected: false, error: "untrusted_hosted_origin", reviewUrl: undefined, managementUrl: undefined };
    return value ? { shareId: value.shareId, baseUrl: value.baseUrl, initialized: value.initialized, ended: value.ended, connected: this.connected, lastSynchronized: this.lastSynchronized, error: this.error, remoteCursor: this.mirror.snapshot()?.cursor ?? 0,
      ...(value.initialized ? {
      reviewUrl: `${value.baseUrl}/?session=${value.shareId}&hosted=1#token=${value.invitationCredential}`,
      managementUrl: `${value.baseUrl}/?session=${value.shareId}&hosted=1#token=${value.ownerCredential}&invitation=${value.invitationCredential}` } : {}) } : undefined;
  }
  project() { const snapshot = this.mirror.snapshot(); return snapshot ? hostedProjection(snapshot) : undefined; }
  async api(route: string, body?: unknown, method?: string, credential?: string, signal?: AbortSignal) {
    const association = this.association();
    const response = await fetch(`${association.baseUrl}${route}`, {
      redirect: "error",
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { Authorization: `Bearer ${credential ?? association.ownerCredential}`, "Content-Type": "application/json" },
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
      this.mirror.apply(snapshot, resyncRequired);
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
      association = { id: "association", shareId: randomUUID(), baseUrl: url.origin, ownerCredential: randomBytes(32).toString("hex"), invitationCredential: randomBytes(32).toString("hex"), creationOperation: randomUUID(), creationName: this.session.active()!.manifest.name.slice(0, 80), initialized: false, ended: false };
      this.mirror.bind(association);
    }
    ensure(association.baseUrl === url.origin, "share_conflict", "A different hosted origin is already associated");
    if (!association.initialized) {
      const result = await this.api("/api/shares", { protocolVersion: 1, operationId: association.creationOperation, name: association.creationName ?? this.session.active()!.manifest.name,
        ownerCredential: association.ownerCredential, invitationCredential: association.invitationCredential });
      // Provisional UUID is not a cloud identity and cannot hold any feedback yet.
      this.session.store.put("hosted", { ...association, shareId: result.shareId });
      association = this.mirror.association()!;
      const revision = this.session.active()!;
      await validate(revision);
      const snapshot = await this.sync();
      if (snapshot.state.activeRevision !== revision.id) await this.uploadAndPublish(revision, { source: snapshot.state.activeRevision ? "conversation" : "initial", operationId: `${association.creationOperation}:initial:${revision.id}`, expectedBaseRevision: snapshot.state.activeRevision,
        ...(snapshot.state.activeRevision ? { request: "创建分享时同步当前已发布的本地原型" } : {}) });
      // Source records are preserved locally. Historical ownership is never assigned by name.
      for (let attempt = 0; attempt < 10; attempt++) {
        const originals = this.session.store.all<any>("comment").filter(comment => !comment.originShareId);
        for (let offset = 0; offset < originals.length; offset += 50) {
          const comments = originals.slice(offset, offset + 50);
          await this.command("import", { comments }, `${association.creationOperation}:feedback:${offset}:${hostedDigest(comments)}`);
        }
        const current = this.session.store.all<any>("comment").filter(comment => !comment.originShareId);
        if (hostedDigest(current) === hostedDigest(originals)) {
          const retainedLegacyIds = originals.map(comment => comment.id);
          await this.command("import", { comments: [], retainedLegacyIds }, `${association.creationOperation}:retained:${hostedDigest(retainedLegacyIds)}`);
          if (hostedDigest(this.session.store.all<any>("comment").filter(comment => !comment.originShareId)) !== hostedDigest(originals)) continue;
          this.mirror.bind({ ...association, initialized: true }); break;
        }
      }
      ensure(this.ready, "local_feedback_changed", "Local feedback kept changing; retry sharing without losing local input", 409);
    } else await this.sync();
    this.start(); return this.info();
  }
  async uploadAndPublish(revision: Revision, fields: { source: "initial" | "feedback" | "conversation"; operationId: string; expectedBaseRevision?: string; batchId?: string; leaseToken?: string; request?: string }) {
    const association = this.association();
    const prior = await this.api(`/api/shares/${association.shareId}/operations/${encodeURIComponent(fields.operationId)}`);
    if (prior.found) {
      ensure(prior.result.revisionId === revision.id, "key_conflict", "Publication key belongs to another revision", 409);
      await this.sync(); return prior.result;
    }
    const root = path.join(this.session.dataRoot, "revisions", revision.id);
    const files = [];
    for (const file of Object.keys(revision.hashes)) {
      const bytes = await readHostedAsset(root, file);
      files.push({ path: file, size: bytes.length, sha256: assetHash(bytes) });
    }
    const candidate = validateHostedRevision({ id: revision.id, manifest: revision.manifest, files });
    await this.command("candidate", { revision: candidate, expectedBaseRevision: fields.expectedBaseRevision }, `${fields.operationId}:candidate`);
    for (const file of candidate.files) {
      const bytes = await readHostedAsset(root, file.path);
      const response = await fetch(`${association.baseUrl}/api/shares/${association.shareId}/assets/${candidate.id}/${file.sha256}`, { method: "PUT", redirect: "error", headers: { Authorization: `Bearer ${association.ownerCredential}`, "Content-Type": "application/octet-stream" }, body: new Uint8Array(bytes), signal: AbortSignal.timeout(30000) });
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
        const value = await this.api("/api/shares", { protocolVersion: 1, operationId: association.creationOperation, name: association.creationName ?? this.session.active()!.manifest.name, ownerCredential: association.ownerCredential, invitationCredential: association.invitationCredential });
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
        const association = this.association(); await this.sync();
        const response = await fetch(`${association.baseUrl}/api/shares/${association.shareId}/events?cursor=${this.mirror.snapshot()?.cursor ?? 0}`, { redirect: "error", headers: { Authorization: `Bearer ${association.ownerCredential}` }, signal: this.controller.signal });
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
              if (data.resyncRequired || data.nextCursor > (this.mirror.snapshot()?.cursor ?? 0)) await this.sync(!!data.resyncRequired);
              else if (Date.now() - this.lastAcknowledged >= 5000) await this.acknowledgeSynchronization();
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
