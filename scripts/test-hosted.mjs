import { spawnSync } from 'node:child_process';
if (!process.env.RUYI_HOSTED_TEST_STATE) throw new Error('Set RUYI_HOSTED_TEST_STATE to the private state.json of the local Kubernetes test namespace. See docs/hosted-review.md.');
const result = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'tests/integration/hosted.test.ts'], { stdio: 'inherit', env: process.env });
process.exitCode = result.status ?? 1;
