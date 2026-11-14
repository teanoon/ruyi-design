import type { HostedState } from '../contracts/hosted.js';

/** Only an explicit acceptance of the latest result establishes a retention anchor. */
export function expiredArchiveRequests(state: HostedState): string[] {
  const expired = new Set(state.revisions.filter(r => r.status === 'expired' && r.source !== undefined).map(r => r.id));
  const busy = new Set(state.batches.filter(b => b.status === 'queued' || b.status === 'processing').flatMap(b => b.items.map(i => i.request.id)));
  return state.requests.filter(request => {
    const acceptance = request.acceptances.at(-1), result = request.results.at(-1);
    return request.status === 'resolved' && !busy.has(request.id) && acceptance && result &&
      acceptance.resultId === result.id && acceptance.revisionId === result.revisionId && expired.has(acceptance.revisionId);
  }).map(r => r.id);
}

/** Replayed tombstones are authoritative, including when restoring an older backup. */
type ArchiveState = Pick<HostedState, 'requests' | 'messages' | 'batches' | 'discussions' | 'prunedRequestIds'> & { operations?: HostedState['operations'] };
export function eraseArchivedRequests(state: ArchiveState, requestIds: readonly string[]): boolean {
  const ids = new Set(requestIds);
  const roots = new Set(state.requests.filter(r => ids.has(r.id)).map(r => r.messageId));
  const removedMessages = state.messages.filter(m => roots.has(m.id) || ids.has(m.requestId ?? ''));
  const identifiers = [...ids, ...removedMessages.map(m => m.id)];
  const before = JSON.stringify(state);
  state.requests = state.requests.filter(r => !ids.has(r.id));
  state.messages = state.messages.filter(m => !roots.has(m.id) && !ids.has(m.requestId ?? ''));
  for (const batch of state.batches) batch.items = batch.items.filter(i => !ids.has(i.request.id));
  state.batches = state.batches.filter(b => b.items.length);
  // A generic discussion reply has no requestId and outlives any single request.
  const discussions = new Set([...state.requests.map(r => r.discussionId), ...state.messages.map(m => m.discussionId)]);
  state.discussions = state.discussions.filter(d => discussions.has(d.id));
  for (const operation of Object.values(state.operations ?? {})) {
    const body = JSON.stringify(operation.result);
    if (body && identifiers.some(id => body.includes(id))) operation.result = { feedbackExpired: true };
  }
  state.prunedRequestIds = [...new Set([...(state.prunedRequestIds ?? []), ...ids])];
  return before !== JSON.stringify(state);
}
