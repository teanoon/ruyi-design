import type { HostedState } from '../../../../packages/shared/src/contracts/hosted.js';

export const LOCAL_SYNC_TIMEOUT_MS = 15000;
/** A browser connection is never evidence that the local mirror was persisted. */
export function localSynchronization(state: Pick<HostedState, 'cursor' | 'localSync'>, now = Date.now()) {
  const ack = state.localSync;
  if (!ack) return { status: 'unknown' as const, cursor: 0 };
  const online = now >= ack.at && now - ack.at < LOCAL_SYNC_TIMEOUT_MS;
  return { status: !online ? 'offline' as const : ack.cursor >= state.cursor ? 'synced' as const : 'syncing' as const, cursor: ack.cursor, lastSynchronized: ack.at };
}
