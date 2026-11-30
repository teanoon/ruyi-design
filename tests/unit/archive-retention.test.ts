import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expiredArchiveRequests, eraseArchivedRequests } from '../../packages/shared/src/hosted/archive-retention.js';
import type { HostedState, HostedRequest, HostedSnapshot } from '../../packages/shared/src/contracts/hosted.js';
import { HostedMirror } from '../../packages/mcp/src/hosted/mirror.js';
import { Store } from '../../packages/mcp/src/storage/index.js';
function fixture() {
  const original = randomUUID(), accepted = randomUUID(), discussion = randomUUID();
  const target = { kind: 'page' as const, objectId: 'home', stateId: 'default', deviceId: 'desktop', revisionId: original, context: {} };
  const result = { id: randomUUID(), batchId: randomUUID(), message: 'private fix', scope: 'page', action: 'modified', revisionId: accepted };
  const request: HostedRequest = { id: randomUUID(), discussionId: discussion, authorId: 'owner', messageId: randomUUID(), target, status: 'resolved', results: [result], acceptances: [{ actorId: 'owner', resultId: result.id, revisionId: accepted, at: 1 }] };
  const state = { cursor: 1, name: 'test', ownerHash: '', invitationHash: '', activeRevision: accepted, members: [], requests: [request], discussions: [{ id: discussion, target }], messages: [{ id: request.messageId, discussionId: discussion, authorId: 'owner', text: 'private root', version: 1, at: 1 }], batches: [], revisions: [{ id: original, source: 'initial', status: 'expired' }, { id: accepted, source: 'feedback', status: 'published' }], operations: {}, audit: [] } as unknown as HostedState;
  return { state, request, original, accepted, discussion };
}
describe('archive retention', () => {
  it('anchors retention to acceptance rather than the original revision', () => {
    const { state, request } = fixture(); expect(expiredArchiveRequests(state)).toEqual([]);
    state.revisions[1].status = 'expired'; expect(expiredArchiveRequests(state)).toEqual([request.id]);
  });
  it('protects reopened, frozen, unmapped legacy and mismatched acceptance records', () => {
    for (const kind of ['reopened', 'busy', 'legacy', 'mismatch']) {
      const { state, request } = fixture(); state.revisions[1].status = 'expired';
      if (kind === 'reopened') request.status = 'draft';
      if (kind === 'legacy') request.acceptances = [];
      if (kind === 'mismatch') request.results.push({ ...request.results[0], id: randomUUID() });
      if (kind === 'busy') state.batches.push({ id: randomUUID(), status: 'queued', items: [{ request, message: state.messages[0], replies: [] }] });
      expect(expiredArchiveRequests(state)).toEqual([]);
    }
  });
  it('erases exclusive content and cached snapshots while preserving a mixed discussion', () => {
    const { state, request, discussion } = fixture();
    const other = { ...structuredClone(request), id: randomUUID(), messageId: randomUUID(), status: 'draft' as const, results: [], acceptances: [] };
    state.requests.push(other);
    state.messages.push({ ...state.messages[0], id: other.messageId, text: 'keep root' }, { ...state.messages[0], id: randomUUID(), requestId: request.id, text: 'private reply' }, { ...state.messages[0], id: randomUUID(), text: 'shared reply' });
    state.batches.push({ id: randomUUID(), status: 'awaiting_review', items: [{ request: structuredClone(request), message: structuredClone(state.messages[0]), replies: [] }, { request: other, message: state.messages[1], replies: [] }] });
    state.operations.test = { hash: 'hash', actorId: 'owner', result: structuredClone(state.batches[0]) };
    expect(eraseArchivedRequests(state, [request.id])).toBe(true);
    expect(state.requests.map(r => r.id)).toEqual([other.id]);
    expect(state.messages.map(m => m.text)).toEqual(['keep root', 'shared reply']);
    expect(state.discussions.map(d => d.id)).toEqual([discussion]);
    expect(state.batches[0].items).toHaveLength(1);
    expect(state.operations.test.result).toEqual({ feedbackExpired: true });
    expect(JSON.stringify(state)).not.toContain('private');
    expect(eraseArchivedRequests(state, [request.id])).toBe(false);
  });
  it('replays deletion against a pre-acceptance backup and removes an empty discussion', () => {
    const { state, request } = fixture(); request.status = 'draft'; request.acceptances = [];
    eraseArchivedRequests(state, [request.id]);
    expect(state.requests).toEqual([]); expect(state.discussions).toEqual([]);
    expect(state.prunedRequestIds).toEqual([request.id]);
  });
  it('redacts older recovery snapshots when restoring a lower server cursor', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'ruyi-prune-recovery-')); const store = new Store(root);
    try {
      const mirror = new HostedMirror(store), shareId = randomUUID(), { state, request } = fixture();
      state.cursor = 10;
      mirror.bind({ id: 'association', shareId, baseUrl: 'https://test', ownerCredential: 'owner', invitationCredential: 'invite', creationOperation: 'create', initialized: true, ended: false });
      const old = { protocolVersion: 1, shareId, cursor: 10, state } as HostedSnapshot;
      mirror.apply(structuredClone(old));
      store.put('hosted-recovery', { id: 'earlier-recovery', snapshot: structuredClone(old) });
      eraseArchivedRequests(state, [request.id]); state.cursor = 2;
      mirror.apply({ ...old, cursor: 2 }, true);
      expect(JSON.stringify(store.all('hosted-recovery'))).not.toContain('private');
      expect(mirror.snapshot()!.state.requests).toEqual([]);
      expect(store.all('hosted-recovery')).toHaveLength(2);
    } finally { store.close(); await rm(root, { recursive: true, force: true }); }
  });
  it('replaces the SQLite mirror at the cleanup event cursor without keeping deleted bodies', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'ruyi-prune-mirror-')); const store = new Store(root);
    try {
      const mirror = new HostedMirror(store), shareId = randomUUID(), { state, request } = fixture();
      mirror.bind({ id: 'association', shareId, baseUrl: 'https://test', ownerCredential: 'owner', invitationCredential: 'invite', creationOperation: 'create', initialized: true, ended: false });
      const snapshot = { protocolVersion: 1, shareId, cursor: state.cursor, state } as HostedSnapshot;
      mirror.apply(snapshot); expect(mirror.snapshot()!.state.requests).toHaveLength(1);
      eraseArchivedRequests(state, [request.id]); state.cursor++;
      mirror.apply({ ...snapshot, cursor: state.cursor });
      expect(mirror.snapshot()!.state.requests).toEqual([]);
      expect(JSON.stringify(mirror.snapshot())).not.toContain('private');
    } finally { store.close(); await rm(root, { recursive: true, force: true }); }
  });
});
