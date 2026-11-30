import path from 'node:path';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { parseArgs } from 'node:util';
const { values } = parseArgs({ options: { 'rebind-origin': { type: 'boolean' } } });
const root = path.resolve(import.meta.dirname, '..');
const state = '/tmp/ruyi-local';
const project = path.join(state, 'acceptance');
const { hostedServiceOrigin } = await import('../packages/mcp/dist/packages/mcp/src/contracts/hosted-service.js');
const hostedBaseUrl = hostedServiceOrigin();
await mkdir(project, { recursive: true, mode: 0o700 });
// Preserve edits and feedback when this preview process is restarted.
await cp(path.join(root, 'examples/starter/design'), path.join(project, 'design'), { recursive: true, force: false, errorOnExist: false });
// An explicit endpoint migration verifies the existing remote identity before
// changing the local association. No share or feedback is recreated.
if (values['rebind-origin']) {
  const { ReviewSession } = await import('../packages/mcp/dist/packages/mcp/src/core/sessions/index.js');
  const session = await ReviewSession.open(project, path.join(project, 'design'));
  try {
    session.hosted?.close();
    const association = session.store.get('hosted', 'association');
    if (association && !association.ended && association.baseUrl !== hostedBaseUrl) {
      const response = await fetch(`${hostedBaseUrl}/api/shares/${association.shareId}/snapshot`, { headers: { Authorization: `Bearer ${association.ownerCredential}` }, signal: AbortSignal.timeout(10000) });
      if (!response.ok || (await response.json()).shareId !== association.shareId) throw new Error('New origin does not confirm the existing share');
      session.store.put('hosted', { ...association, baseUrl: hostedBaseUrl });
    }
  } finally { session.close(); }
}
const client = new Client({ name: 'ruyi-local-user-acceptance', version: '1' });
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'packages/mcp/dist/packages/mcp/src/cli/index.js'), 'mcp'], stderr: 'inherit',
  env: { ...process.env, NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS ?? path.join(state, 'gateway-ca.crt') } });
await client.connect(transport);
const result = await client.callTool({ name: 'ruyi_design_start_review', arguments: { projectRoot: project, designRoot: path.join(project, 'design'), host: '127.0.0.1', port: 4173, previewPort: 4174, share: true } }, undefined, { timeout: 120000 });
if (result.isError) { await client.close(); throw new Error('Cannot start acceptance preview; inspect the local service and browser configuration'); }
const info = JSON.parse(result.content[0].text);
await writeFile(path.join(state, 'review.json'), JSON.stringify(info, null, 2), { mode: 0o600 });
console.log('Local acceptance workspace is ready. Private entry links: /tmp/ruyi-local/review.json');
console.log('Stopping this preview process leaves the hosted share online.');
let stopping = false;
const stop = async () => { if (stopping) return; stopping = true; await client.close(); };
process.once('SIGINT', () => void stop()); process.once('SIGTERM', () => void stop());
