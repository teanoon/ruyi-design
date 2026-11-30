import { describe, it, expect } from 'vitest';
import { localSynchronization, LOCAL_SYNC_TIMEOUT_MS } from '../../apps/hosted/src/hosted/synchronization.js';

describe('durable local synchronization status', () => {
  const now = 100000;
  it('never calls an online browser or a legacy client synchronized', () => {
    expect(localSynchronization({ cursor: 20 }, now)).toEqual({ status: 'unknown', cursor: 0 });
  });
  it('distinguishes a live caught-up mirror from newly arrived unsaved feedback', () => {
    expect(localSynchronization({ cursor: 20, localSync: { cursor: 20, at: now - 10 } }, now).status).toBe('synced');
    expect(localSynchronization({ cursor: 21, localSync: { cursor: 20, at: now - 10 } }, now).status).toBe('syncing');
  });
  it('expires the persisted acknowledgement even if its cursor was caught up', () => {
    expect(localSynchronization({ cursor: 20, localSync: { cursor: 20, at: now - LOCAL_SYNC_TIMEOUT_MS } }, now).status).toBe('offline');
    expect(localSynchronization({ cursor: 20, localSync: { cursor: 20, at: now + 1 } }, now).status).toBe('offline');
  });
  it('reports recovery only after a new durable acknowledgement', () => {
    expect(localSynchronization({ cursor: 21, localSync: { cursor: 21, at: now } }, now).status).toBe('synced');
  });
});
