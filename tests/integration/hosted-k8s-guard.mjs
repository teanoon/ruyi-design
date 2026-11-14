import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const namespace = `ruyi-hosted-test-guard-${randomUUID().slice(0, 8)}`;
const kubectl = args => execFileSync('kubectl', ['--context', 'kind-local', ...args], { encoding: 'utf8' });
try {
  // This empty fixture namespace is created by this test, with a deliberately
  // nonmatching ownership label. No existing project namespace is touched.
  execFileSync('kubectl', ['--context', 'kind-local', 'apply', '-f', '-'], { input: JSON.stringify({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: namespace, labels: { 'app.kubernetes.io/part-of': 'unrelated-test-fixture' } } }), encoding: 'utf8' });
  const result = spawnSync(process.execPath, ['scripts/hosted-k8s.mjs', 'destroy', '--context', 'kind-local', '--namespace', namespace], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert(result.stderr.includes('unowned namespace'));
  assert(kubectl(['get', 'namespace', namespace, '-o', 'name']).includes(namespace));
  console.log('Local Kubernetes namespace ownership guard passed');
} finally { kubectl(['delete', 'namespace', namespace, '--ignore-not-found', '--wait=false']); }
