import assert from 'node:assert/strict';
import path from 'node:path';
import { HostedKeyStore } from '../../packages/mcp/dist/packages/mcp/src/hosted/account-key.js';

// Only the test MCP subprocess uses a separate profile. It reads a real Key
// verified by HostedKeyStore against the same gateway as the test project.
const directory = process.env.RUYI_E2E_CREDENTIAL_DIRECTORY;
assert(directory && path.isAbsolute(directory));
const fixture = new HostedKeyStore(directory);
HostedKeyStore.prototype.read = fixture.read.bind(fixture);
