import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { Store } from '../../packages/mcp/src/storage/index.js';
import type { ReviewSession } from '../../packages/mcp/src/core/sessions/index.js';
const config = vi.hoisted(() => ({ origin: undefined as string | undefined }));
vi.mock('../../packages/mcp/src/contracts/hosted-service-origin.js', () => ({ get HOSTED_SERVICE_ORIGIN() { return config.origin; } }));
import { hostedServiceOrigin, assertHostedServiceOrigin } from '../../packages/mcp/src/contracts/hosted-service.js';
import { HostedConnection } from '../../packages/mcp/src/hosted/client.js';
import { startSchema } from '../../packages/mcp/src/server/index.js';
afterEach(() => { config.origin = undefined; vi.restoreAllMocks(); });
describe('official hosted service boundary', () => {
  it('does not enable hosting or accept runtime address overrides in an unconfigured release', () => {
    expect(() => hostedServiceOrigin()).toThrow(/官方托管服务尚未配置/);
    expect(() => startSchema.parse({ projectRoot: '/project', designRoot: '/project/design', hostedBaseUrl: 'https://other.test' })).toThrow();
    expect(startSchema.parse({ projectRoot: '/project', designRoot: '/project/design', share: true }).share).toBe(true);
  });
  it('only trusts the exact address selected by the maintainer build', () => {
    config.origin = 'https://ruyi.dev.test:34000';
    expect(hostedServiceOrigin()).toBe(config.origin);
    expect(() => assertHostedServiceOrigin(config.origin!)).not.toThrow();
    for (const origin of ['https://other.test', 'https://ruyi.dev.test:34000.evil.test', 'https://ruyi.dev.test:34000/path', 'http://ruyi.dev.test:34000'])
      expect(() => assertHostedServiceOrigin(origin)).toThrow(/不属于/);
  });
  it('never sends restored credentials to an arbitrary saved address', async () => {
    config.origin = 'https://ruyi.dev.test:34000';
    const root = await mkdtemp(path.join(os.tmpdir(), 'ruyi-service-origin-')); const store = new Store(root);
    const connection = new HostedConnection({ store } as ReviewSession);
    const fetch = vi.spyOn(globalThis, 'fetch');
    try {
      connection.mirror.bind({ id: 'association', shareId: randomUUID(), baseUrl: 'https://other.test', ownerCredential: 'private', invitationCredential: 'invite', creationOperation: 'create', initialized: true, ended: false });
      expect(connection.ready).toBe(false);
      expect(connection.info()?.managementUrl).toBeUndefined();
      await expect(connection.api('/api/shares/saved/snapshot')).rejects.toThrow(/不属于/);
      expect(fetch).not.toHaveBeenCalled();
    } finally { connection.close(); store.close(); await rm(root, { recursive: true, force: true }); }
  });
  it('acknowledges only after the SQLite mirror commit and never after a failed write', async () => {
    config.origin = 'https://ruyi.dev.test:34000';
    const root = await mkdtemp(path.join(os.tmpdir(), 'ruyi-durable-ack-')), store = new Store(root);
    const connection = new HostedConnection({ store } as ReviewSession), shareId = randomUUID();
    const snapshot = { protocolVersion: 1, shareId, cursor: 7, state: { name: 'test', cursor: 7, members: [], discussions: [], messages: [], requests: [], batches: [], revisions: [], audit: [] } };
    connection.mirror.bind({ id: 'association', shareId, baseUrl: config.origin, ownerCredential: 'owner', invitationCredential: 'invite', creationOperation: 'create', initialized: true, ended: false });
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
      if (String(url).endsWith('/snapshot')) return new Response(JSON.stringify(snapshot));
      expect(String(url)).toBe(`${config.origin}/api/shares/${shareId}/synchronization`);
      expect(connection.mirror.snapshot()?.cursor).toBe(7);
      expect(JSON.parse(options!.body as string)).toEqual({ cursor: 7 });
      return new Response(JSON.stringify({ acknowledged: true }));
    });
    try {
      await connection.sync(); expect(fetch).toHaveBeenCalledTimes(2);
      fetch.mockClear(); vi.spyOn(connection.mirror, 'apply').mockImplementationOnce(() => { throw new Error('disk full'); });
      await expect(connection.sync()).rejects.toThrow('disk full');
      expect(fetch).toHaveBeenCalledTimes(1); expect(String(fetch.mock.calls[0][0])).toMatch(/snapshot$/);
    } finally { connection.close(); store.close(); await rm(root, { recursive: true, force: true }); }
  });

});
