import { randomUUID } from "node:crypto";
import { createShareSchema, joinSchema, type HostedActor, type HostedState, type HostedSnapshot, type HostedRequest, type HostedBatch } from "../contracts/hosted.js";
import { combinations, manifestSchema } from "../contracts/catalog.js";
import { sameCommentElement } from "../contracts/comment-actions.js";
import { ensure } from "../core/errors.js";
import { hostedCommandSchema } from "./commands.js";
import { HostedDatabase, type ShareRow } from "./database.js";
import { assetHash, hostedDigest, objectKey, validateHostedRevision, type AssetStore } from "./assets.js";
import { DeletionLedger } from "./deletions.js";

import { expiredArchiveRequests, eraseArchivedRequests } from "./archive-retention.js";

export const OWNER_ID = "owner";
export class HostedService {
  constructor(readonly db: HostedDatabase, readonly assets: AssetStore, readonly deletions: DeletionLedger, readonly retention = 10, readonly candidateTtl = 3600000) {
    ensure(Number.isInteger(retention) && retention > 0, "invalid_retention", "At least the current revision must be retained");
  }
  async assertOpen(id: string) { ensure(!await this.deletions.has(id), "share_closed", "Share has ended", 410); }
  async restoreDeletionGate() {
    for (const record of await this.deletions.records()) {
      await this.db.pool.query("INSERT INTO ruyi_deletions(share_id) VALUES($1) ON CONFLICT DO NOTHING", [record.shareId]);
    }
    await this.db.enforceDeletionLedger();
  }
  private active(row: ShareRow): HostedState {
    ensure(row.status === "active" && row.state, "share_closed", "Share has ended", 410);
    return row.state;
  }
  actor(row: ShareRow, credential: string, allowInvitation = false): HostedActor {
    const state = this.active(row), hash = assetHash(credential);
    if (credential && hash === state.ownerHash) return { id: OWNER_ID, role: "owner", name: "发起人" };
    const member = state.members.find(m => m.credentialHash === hash && !m.revoked);
    if (credential && member) return { id: member.id, name: member.name, role: member.role };
    if (allowInvitation && credential && hash === state.invitationHash) return { id: "visitor", name: "访客", role: "participant" };
    ensure(false, "unauthorized", "Invalid or revoked share credential", 401);
  }
  private owner(actor: HostedActor) { ensure(actor.role === "owner", "forbidden", "Only the share owner may perform this operation", 403); }
  private owns(actor: HostedActor, author: string) { ensure(actor.role === "owner" || actor.id === author, "forbidden", "This content belongs to another participant", 403); }
  private busy(state: HostedState, requestId: string) {
    return state.batches.some(b => ["queued", "processing"].includes(b.status) && b.items.some(i => i.request.id === requestId));
  }
  private request(state: HostedState, id: string) {
    const value = state.requests.find(r => r.id === id);
    ensure(value, "not_found", "Request not found in this share", 404);
    return value;
  }
  private lease(state: HostedState, id: string, token: string) {
    const batch = state.batches.find(b => b.id === id);
    ensure(batch?.status === "processing" && batch.leaseTokenHash === assetHash(token) && batch.leaseUntil! > Date.now(), "lease_expired", "Invalid or expired lease", 409);
    return batch;
  }
  private recover(state: HostedState) {
    for (const batch of state.batches) if (batch.status === "processing" && batch.leaseUntil! <= Date.now()) {
      batch.status = "queued"; delete batch.leaseTokenHash; delete batch.leaseUntil;
    }
  }
  private audit(state: HostedState, actor: HostedActor, action: string, targetId?: string) {
    state.audit.push({ actorId: actor.id, action, targetId, at: Date.now() });
  }
  private validateTarget(state: HostedState, target: HostedRequest["target"]) {
    const revision = state.revisions.find(r => r.id === target.revisionId && r.status === "published");
    ensure(revision, "revision_expired", "Revision unavailable or expired", 410);
    const valid = target.kind === "token" ? revision.manifest.tokens.some(t => t.id === target.objectId)
      : combinations(revision.manifest).some(c => c.kind === target.kind && c.objectId === target.objectId && c.deviceId === target.deviceId && (c.kind === "page" ? c.stateId === target.stateId : c.exampleId === target.exampleId));
    ensure(valid, "invalid_target", "Target is not declared in this revision");
  }
  async create(input: unknown) {
    const args = createShareSchema.parse(input);
    const ownerHash = assetHash(args.ownerCredential), invitationHash = assetHash(args.invitationCredential);
    ensure(ownerHash !== invitationHash, "invalid_credential", "Owner and invitation credentials must differ");
    const state: HostedState = { name: args.name, ownerHash, invitationHash, cursor: 0, members: [], discussions: [], messages: [], requests: [], batches: [], revisions: [], operations: {}, audit: [] };
    const creationKey = assetHash(`${ownerHash}:${args.operationId}`);
    ensure(!await this.deletions.creationClosed(creationKey), "share_closed", "Share has ended", 410);
    const row = await this.db.create(randomUUID(), creationKey, hostedDigest(args), state);
    return { protocolVersion: 1, shareId: row.id };
  }
  async join(id: string, invitation: string, input: unknown) {
    await this.assertOpen(id);
    const args = joinSchema.parse(input);
    return this.db.mutate(id, row => {
      this.actor(row, invitation, true);
      const state = this.active(row), hash = assetHash(args.credential);
      ensure(hash !== state.ownerHash && hash !== state.invitationHash, "invalid_credential", "A distinct member credential is required");
      const prior = state.members.find(m => m.credentialHash === hash);
      if (prior) { ensure(!prior.revoked, "unauthorized", "Participant revoked", 401); return { id: prior.id, name: prior.name, role: prior.role }; }
      ensure(state.members.length < 500, "member_limit", "Share member limit reached", 429);
      const member = { id: randomUUID(), name: args.name, role: "participant" as const, credentialHash: hash, revoked: false };
      state.members.push(member);
      this.audit(state, member, "joined");
      return { id: member.id, name: member.name, role: member.role };
    }, "member.joined");
  }
  snapshot(row: ShareRow): HostedSnapshot {
    const state = this.active(row);
    const { ownerHash: _owner, invitationHash: _invite, operations: _ops, ...rest } = state;
    return { protocolVersion: 1, shareId: row.id, cursor: state.cursor, state: { ...rest,
      members: state.members.map(({ credentialHash: _hash, ...m }) => m),
      batches: state.batches.map(({ leaseTokenHash: _hash, ...b }) => b),
    } };
  }
  async context(id: string, credential: string) {
    await this.assertOpen(id);
    const row = await this.db.read(id), actor = this.actor(row, credential, true);
    return { ...this.snapshot(row), actor };
  }
  async acknowledgeSynchronization(id: string, credential: string, cursor: number) {
    await this.assertOpen(id);
    return this.db.mutate(id, row => {
      this.owner(this.actor(row, credential));
      const state = this.active(row);
      ensure(Number.isSafeInteger(cursor) && cursor >= 0 && cursor <= state.cursor, "invalid_cursor", "Synchronization cursor exceeds the saved cloud state", 409);
      state.localSync = { cursor: Math.max(state.localSync?.cursor ?? 0, cursor), at: Date.now() };
      return { acknowledged: true };
    }); // No domain event: acknowledging a cursor must not advance that cursor.
  }
  async command(credential: string, input: unknown): Promise<any> {
    const args = hostedCommandSchema.parse(input);
    await this.assertOpen(args.shareId);
    // Discriminated validation below follows the action field after strict schema parsing.
    return this.db.mutate(args.shareId, async (row, db) => {
      const actor = this.actor(row, credential), state = this.active(row);
      ensure(actor.id !== "visitor", "forbidden", "Choose a name before participating", 403);
      this.recover(state);
      const key = assetHash(`${actor.id}:${args.operationId}`), hash = hostedDigest(args);
      const prior = state.operations[key];
      if (prior) { ensure(prior.hash === hash, "key_conflict", "Operation key belongs to another request", 409); ensure(!(prior.result as { feedbackExpired?: boolean } | null)?.feedbackExpired, "feedback_expired", "This feedback has expired with its accepted revision", 410); return prior.result; }
      let result: any = {};
      // Commands are cast after their union schema has validated all fields.
      const a = args as any;
      switch (a.action) {
        case "import": {
          this.owner(actor);
          for (const original of a.comments) {
            if (state.prunedRequestIds?.includes(original.id)) continue;
            const existing = state.requests.find(r => r.id === original.id);
            if (existing) {
              ensure(existing.authorId === `legacy:${original.id}` && !state.batches.some(b => b.items.some(i => i.request.id === existing.id)) && !existing.acceptances.length,
                "import_conflict", "Imported feedback already has independent cloud history", 409);
              const root = state.messages.find(m => m.id === existing.messageId)!;
              if (root.text !== original.text) { root.text = original.text; root.version++; }
              existing.target = original.target; existing.status = original.status === "submitted" ? "draft" : original.status;
              const results = original.results.map((r: any) => ({ ...r, action: r.action ?? "unaddressed" }));
              if (hostedDigest(existing.results.map(({ id, ...r }) => r)) !== hostedDigest(results)) existing.results = results.map((r: any) => ({ ...r, id: randomUUID() }));
              state.messages = state.messages.filter(m => m.requestId !== original.id || ![existing.authorId, "agent"].includes(m.authorId));
              for (const message of original.thread) state.messages.push({ id: randomUUID(), authorId: message.author === "agent" ? "agent" : existing.authorId, text: message.text, version: 1, at: message.at, discussionId: existing.discussionId, requestId: original.id });
              continue;
            }
            let discussion = state.discussions.find(d => sameCommentElement(d.target, original.target));
            if (!discussion) { discussion = { id: randomUUID(), target: original.target }; state.discussions.push(discussion); }
            const authorId = `legacy:${original.id}`, messageId = randomUUID();
            state.messages.push({ id: messageId, authorId, text: original.text, version: 1, at: Date.now(), discussionId: discussion.id });
            state.requests.push({ id: original.id, discussionId: discussion.id, authorId, messageId, target: original.target,
              status: original.status === "submitted" ? "draft" : original.status, results: original.results.map((r: any) => ({ ...r, id: randomUUID(), action: r.action ?? "unaddressed" })), acceptances: [] });
            for (const message of original.thread) state.messages.push({ id: randomUUID(), authorId: message.author === "agent" ? "agent" : authorId, text: message.text, version: 1, at: message.at, discussionId: discussion.id, requestId: original.id });
          }
          if (a.retainedLegacyIds) {
            const removed = state.requests.filter(r => r.authorId === `legacy:${r.id}` && !a.retainedLegacyIds.includes(r.id));
            ensure(removed.every(r => !r.results.length && !r.acceptances.length && !state.batches.some(b => b.items.some(i => i.request.id === r.id))), "import_conflict", "Processed feedback cannot be removed by import", 409);
            const ids = new Set(removed.map(r => r.id)), messages = new Set(removed.map(r => r.messageId));
            state.requests = state.requests.filter(r => !ids.has(r.id));
            state.messages = state.messages.filter(m => !messages.has(m.id) && !ids.has(m.requestId ?? ""));
          }
          result = { imported: a.comments.length }; break;
        }
        case "rename": {
          const member = state.members.find(m => m.id === actor.id);
          ensure(member, "forbidden", "Owner name is fixed", 403);
          member.name = a.name; result = { id: member.id, name: member.name }; break;
        }
        case "request": {
          this.validateTarget(state, a.target);
          let discussion = state.discussions.find(d => sameCommentElement(d.target, a.target));
          if (!discussion) { discussion = { id: randomUUID(), target: a.target }; state.discussions.push(discussion); }
          const message = { id: randomUUID(), authorId: actor.id, text: a.text, version: 1, at: Date.now(), discussionId: discussion.id };
          const request: HostedRequest = { id: randomUUID(), discussionId: discussion.id, authorId: actor.id, messageId: message.id, target: a.target, status: "draft", results: [], acceptances: [] };
          state.messages.push(message); state.requests.push(request); result = request; break;
        }
        case "edit": {
          const message = state.messages.find(m => m.id === a.messageId);
          ensure(message, "not_found", "Message not found", 404); this.owns(actor, message.authorId);
          const request = state.requests.find(r => r.messageId === message.id || r.id === message.requestId);
          ensure(!request || !this.busy(state, request.id), "batch_active", "Frozen batch input cannot be edited", 409);
          ensure(message.version === a.expectedVersion, "edit_conflict", "Message has changed; reload before editing", 409);
          message.text = a.text; message.version++; result = message; break;
        }
        case "reply": {
          ensure(state.discussions.some(d => d.id === a.discussionId), "not_found", "Discussion not found", 404);
          const request = a.requestId ? this.request(state, a.requestId) : undefined;
          ensure(!request || request.discussionId === a.discussionId, "invalid_target", "Request belongs to another discussion");
          ensure(a.intent !== "change" || request, "invalid_target", "A change reply needs a request");
          const message = { id: randomUUID(), discussionId: a.discussionId, requestId: a.requestId, authorId: actor.id, text: a.text, version: 1, at: Date.now() };
          state.messages.push(message);
          if (request && (a.intent === "change" || request.status === "needs_clarification")) {
            if (this.busy(state, request.id)) request.pendingChanges = true;
            else request.status = "draft";
          }
          result = message; break;
        }
        case "accept": {
          const request = this.request(state, a.requestId); this.owns(actor, request.authorId);
          ensure(!this.busy(state, request.id) && request.status === "awaiting_review", "not_reviewable", "Request is not ready for acceptance", 409);
          const result = request.results.at(-1);
          ensure(result && result.id === a.resultId && result.revisionId, "stale_result", "Acceptance must reference the latest published result", 409);
          request.acceptances.push({ actorId: actor.id, resultId: result.id, revisionId: result.revisionId, at: Date.now() });
          request.status = "resolved"; break;
        }
        case "reopen": {
          const request = this.request(state, a.requestId); this.owns(actor, request.authorId);
          ensure(!this.busy(state, request.id), "batch_active", "Batch input is frozen", 409);
          request.status = "draft"; break;
        }
        case "delete": {
          const request = this.request(state, a.requestId); this.owns(actor, request.authorId);
          ensure(!this.busy(state, request.id) && !request.results.length && !state.batches.some(b => b.items.some(i => i.request.id === request.id)), "comment_has_history", "Only unprocessed requests can be deleted", 409);
          ensure(actor.role === "owner" || !state.messages.some(m => m.requestId === request.id && m.authorId !== actor.id), "forbidden", "Only the owner may remove a request containing other participants' replies", 403);
          state.requests = state.requests.filter(r => r.id !== request.id);
          state.messages = state.messages.filter(m => m.id !== request.messageId && m.requestId !== request.id); break;
        }
        case "revoke": this.owner(actor); {
          const member = state.members.find(m => m.id === a.participantId);
          ensure(member, "not_found", "Participant not found", 404); member.revoked = true; break;
        }
        case "rotate": this.owner(actor); state.invitationHash = assetHash(a.invitationCredential); break;
        case "prepare": {
          this.owner(actor);
          ensure(!state.batches.some(b => ["queued", "processing"].includes(b.status)), "batch_active", "Finish the current batch first", 409);
          const requests = state.requests.filter(r => r.status === "draft" && (!a.requestIds || a.requestIds.includes(r.id)));
          ensure(requests.length, "empty_batch", "No pending requests");
          const batch: HostedBatch = { id: randomUUID(), status: "queued", items: requests.map(request => ({ request: structuredClone(request), message: structuredClone(state.messages.find(m => m.id === request.messageId)!), replies: structuredClone(state.messages.filter(m => m.requestId === request.id)) })) };
          requests.forEach(r => { r.status = "submitted"; delete r.pendingChanges; });
          state.batches.push(batch); result = batch; break;
        }
        case "claim": {
          this.owner(actor);
          const batch = state.batches.find(b => b.id === a.batchId);
          ensure(batch?.status === "queued", "batch_active", "Batch is not available", 409);
          batch.status = "processing"; batch.owner = a.owner; batch.leaseTokenHash = assetHash(a.leaseToken); batch.leaseUntil = Date.now() + 300000;
          result = { id: batch.id, status: batch.status, leaseUntil: batch.leaseUntil }; break;
        }
        case "update": {
          this.owner(actor); const batch = this.lease(state, a.batchId, a.leaseToken);
          if (a.update === "renew") { batch.leaseUntil = Date.now() + 300000; result = { leaseUntil: batch.leaseUntil }; break; }
          if (a.update === "release") { batch.status = "completed"; batch.items.forEach(i => { const r = this.request(state, i.request.id); r.status = r.status === "needs_clarification" && !r.pendingChanges ? "needs_clarification" : "draft"; delete r.pendingChanges; }); break; }
          const request = this.request(state, a.requestId);
          ensure(batch.items.some(i => i.request.id === request.id), "not_found", "Request is outside batch", 404);
          if (["reply", "needs_clarification"].includes(a.update)) {
            state.messages.push({ id: randomUUID(), authorId: "agent", text: a.message, version: 1, at: Date.now(), discussionId: request.discussionId, requestId: request.id });
            if (a.update === "needs_clarification") {
              request.status = "needs_clarification";
            }
          } else {
            ensure(a.message.trim(), "invalid_result", "A result summary is required");
            request.results = request.results.filter(r => r.batchId !== batch.id);
            request.results.push({ id: randomUUID(), batchId: batch.id, message: a.message, scope: a.scope, action: a.update });
          }
          break;
        }
        case "location": {
          this.owner(actor); const request = this.request(state, a.requestId);
          const result = request.results.find(r => r.revisionId === a.revisionId && r.action === "modified");
          ensure(result, "not_found", "Published modified result not found", 404); result.location = a.location; break;
        }
        case "candidate": {
          this.owner(actor); const revision = validateHostedRevision(a.revision);
          ensure(state.activeRevision === a.expectedBaseRevision, "stale_revision", "Reload the active revision", 409);
          ensure(!state.revisions.some(r => r.id === revision.id), "revision_exists", "Revision already exists", 409);
          state.revisions.push({ ...revision, status: "candidate", created: Date.now(), baseRevision: a.expectedBaseRevision });
          result = { revisionId: revision.id }; break;
        }
        case "publish": {
          this.owner(actor);
          ensure(state.activeRevision === a.expectedBaseRevision, "stale_revision", "Reload the active revision", 409);
          const revision = state.revisions.find(r => r.id === a.revisionId && r.status === "candidate");
          ensure(revision && revision.baseRevision === a.expectedBaseRevision, "not_found", "Candidate not found", 404);
          ensure(a.validationDigest === hostedDigest({ id: revision.id, manifest: revision.manifest, files: revision.files }), "validation_failed", "Validation report does not match candidate");
          let batch: HostedBatch | undefined;
          if (a.source === "feedback") {
            batch = this.lease(state, a.batchId, a.leaseToken);
            ensure(batch.items.every(i => this.request(state, i.request.id).results.some(r => r.batchId === batch!.id)), "missing_results", "Every batch request needs a result");
          } else {
            ensure(!state.batches.some(b => ["queued", "processing"].includes(b.status)), "batch_active", "Feedback batch is active", 409);
            ensure(a.source !== "initial" || !state.activeRevision, "invalid_source", "Initial revision already published", 409);
            ensure(a.source !== "conversation" || a.request, "missing_request", "Explicit conversation request required");
          }
          for (const file of revision.files) {
            const bytes = await this.assets.get(objectKey(row.id, revision.id, file.sha256));
            ensure(bytes.length === file.size && assetHash(bytes) === file.sha256, "missing_asset", "Candidate is incomplete");
            if (file.path === "manifest.json") ensure(hostedDigest(manifestSchema.parse(JSON.parse(Buffer.from(bytes).toString()))) === hostedDigest(revision.manifest), "invalid_manifest", "Uploaded manifest differs from validated manifest");
          }
          revision.status = "published"; state.activeRevision = revision.id;
          revision.source = a.source; revision.request = a.request; revision.batchId = a.batchId;
          if (batch) {
            batch.status = "awaiting_review";
            for (const item of batch.items) {
              const request = this.request(state, item.request.id);
              request.results.filter(r => r.batchId === batch!.id).forEach(r => r.revisionId = revision.id);
              request.status = request.pendingChanges ? "draft" : "awaiting_review"; delete request.pendingChanges;
            }
          }
          result = { revisionId: revision.id }; break;
        }
        case "end": {
          this.owner(actor);
          ensure(a.synchronizedCursor >= state.cursor || a.discardUnsynchronized, "unsynchronized_feedback", "Feedback is not synchronized; sync first or explicitly confirm deletion", 409);
          await this.deletions.record({ shareId: row.id, creationKey: row.creation_key, closedAt: Date.now() });
          await db.query("INSERT INTO ruyi_deletions(share_id) VALUES($1) ON CONFLICT DO NOTHING", [row.id]);
          await db.query("UPDATE ruyi_shares SET closed=now() WHERE id=$1", [row.id]);
          row.status = "closing"; result = { status: "closing" }; break;
        }
      }
      if (a.action !== "end") ensure(state.messages.length <= 10000 && state.requests.length <= 5000 && Object.keys(state.operations).length < 50000 && Buffer.byteLength(JSON.stringify(state)) <= 32 * 1024 * 1024, "share_limit", "Share capacity reached", 429);
      this.audit(state, actor, a.action, a.requestId ?? a.messageId ?? a.participantId);
      state.operations[key] = { hash, actorId: actor.id, result: structuredClone(result) };
      return result;
    }, (args as any).action === "publish" ? "revision.published" : "share.changed");
  }
  async upload(id: string, credential: string, revisionId: string, digest: string, bytes: Uint8Array) {
    await this.assertOpen(id);
    return this.db.mutate(id, async row => {
      this.owner(this.actor(row, credential));
      const revision = this.active(row).revisions.find(r => r.id === revisionId && r.status === "candidate");
      ensure(revision, "not_found", "Candidate not found", 404);
      ensure(revision.files.some(f => f.sha256 === digest && f.size === bytes.length) && assetHash(bytes) === digest, "invalid_asset", "Undeclared resource or digest mismatch");
      // Locked with closing: cleanup cannot finish before an in-flight upload.
      await this.assets.put(objectKey(id, revisionId, digest), bytes);
    });
  }
  async resource(id: string, credential: string, revisionId: string, path: string) {
    await this.assertOpen(id);
    return this.db.mutate(id, async row => {
      this.actor(row, credential, true);
      const revision = this.active(row).revisions.find(r => r.id === revisionId);
      ensure(revision && revision.status !== "candidate", "not_found", "Revision not found", 404);
      ensure(revision.status !== "expired", "revision_expired", "Historical revision has expired", 410);
      const file = revision.files.find(f => f.path === path);
      ensure(file, "not_found", "Resource not found", 404);
      return this.assets.get(objectKey(id, revisionId, file.sha256));
    });
  }
  async cleanup() {
    await this.restoreDeletionGate();
    for (const id of await this.db.cleanupIds()) {
      let changed = false;
      await this.db.mutate(id, async (row, db) => {
      if (row.status === "closing") {
        await this.assets.deletePrefix(`${id}/`);
        await db.query("DELETE FROM ruyi_events WHERE share_id=$1", [id]);
        await db.query("UPDATE ruyi_deletions SET completed=now() WHERE share_id=$1", [id]);
        row.state = null; row.status = "deleted"; return;
      }
      if (row.status !== "active" || !row.state) return;
      // Replay durable intent first after a crash between object-store and SQL commits.
      const archived = await this.deletions.archivedRequests(id);
      if (archived.length) changed = eraseArchivedRequests(row.state, archived);
      const statuses = row.state.batches.map(batch => batch.status).join();
      this.recover(row.state);
      changed = changed || statuses !== row.state.batches.map(batch => batch.status).join();
      const published = row.state.revisions.filter(r => r.status === "published");
      const retained = new Set(published.slice(-this.retention).map(r => r.id));
      retained.add(row.state.activeRevision!);
      for (const revision of row.state.revisions) {
        if ((revision.status === "published" && !retained.has(revision.id)) || (revision.status === "candidate" && revision.created + this.candidateTtl < Date.now())) {
          await this.assets.deletePrefix(`${id}/${revision.id}/`);
          revision.status = "expired"; revision.files = [];
          changed = true;
        }
      }
      const expiredRequests = expiredArchiveRequests(row.state);
      if (expiredRequests.length) {
        // Persist content-free intent outside backups before erasing SQL records.
        await this.deletions.recordArchives(id, expiredRequests);
        changed = eraseArchivedRequests(row.state, expiredRequests) || changed;
      }
      }, () => changed ? "share.changed" : undefined);
    }
  }
}
