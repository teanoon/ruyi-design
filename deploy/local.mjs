import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile, chmod } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { context: { type: 'string' }, image: { type: 'string' } } });
const action = positionals[0];
if (values.context !== 'kind-local' || !['up', 'status'].includes(action)) throw new Error('Use up|status --context kind-local. Namespace is fixed to ruyi-local.');
const namespace = 'ruyi-local', release = 'ruyi-membership', context = values.context;
const secretName = `${release}-credentials`;
const stateDir = path.join('/tmp', namespace);
function run(command, args, input, capture = false) {
  const result = spawnSync(command, args, { input, encoding: 'utf8', stdio: capture || input !== undefined ? ['pipe', 'pipe', 'pipe'] : 'inherit' });
  if (result.status !== 0) throw new Error(`${command} failed; inspect ruyi-local workloads and local prerequisites`);
  return result.stdout;
}
const kubectl = (args, input, capture = false) => run('kubectl', ['--context', context, '--namespace', namespace, ...args], input, capture);
const current = run('kubectl', ['--context', context, 'get', 'namespace', namespace, '--ignore-not-found', '-o', 'json'], undefined, true);
if (current.trim() && JSON.parse(current).metadata.labels?.['app.kubernetes.io/part-of'] !== 'ruyi-local') throw new Error('Refusing an unowned ruyi-local namespace');
if (action !== 'up' && !current.trim()) throw new Error('ruyi-local is not deployed; run up first');
if (action === 'up') {
  const image = values.image;
  if (!image || image.endsWith(':latest') || !/^.+:[^/:@]+$/.test(image)) throw new Error('Supply an explicit --image repository:tag');
  run('helm', ['lint', path.join(import.meta.dirname, 'helm/ruyi-review')]);
  await mkdir(stateDir, { recursive: true, mode: 0o700 }); await chmod(stateDir, 0o700);
  if (!current.trim()) kubectl(['apply', '-f', '-'], JSON.stringify({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: namespace, labels: { 'app.kubernetes.io/part-of': 'ruyi-local' } } }));
  const secret = kubectl(['get', 'secret', secretName, '--ignore-not-found', '-o', 'json'], undefined, true);
  let config;
  if (secret.trim()) config = Object.fromEntries(Object.entries(JSON.parse(secret).data).map(([key, value]) => [key, Buffer.from(value, 'base64').toString()]));
  else {
    const claims = JSON.parse(kubectl(['get', 'pvc', '-l', `app.kubernetes.io/instance=${release}`, '-o', 'json'], undefined, true));
    if (claims.items.length) throw new Error('Existing data volumes lack their credential Secret; restore credentials before deploying');
    const postgresPassword = randomBytes(24).toString('hex');
    config = { postgresPassword, s3Key: randomBytes(16).toString('hex'), s3Secret: randomBytes(32).toString('hex'), signingKey: randomBytes(32).toString('hex'), databaseUrl: `postgresql://ruyi:${postgresPassword}@${release}-postgres:5432/ruyi` };
    kubectl(['apply', '-f', '-'], JSON.stringify({ apiVersion: 'v1', kind: 'Secret', metadata: { name: secretName, namespace }, type: 'Opaque', stringData: config }));
  }
  await writeFile(path.join(stateDir, 'membership-state.json'), JSON.stringify(config), { mode: 0o600 });
  const split = image.lastIndexOf(':');
  run('helm', ['upgrade', '--install', release, path.join(import.meta.dirname, 'helm/ruyi-review'), '--kube-context', context, '--namespace', namespace,
    '--set-string', `image.repository=${image.slice(0, split)}`, '--set-string', `image.tag=${image.slice(split + 1)}`, '--wait', '--wait-for-jobs', '--timeout', '180s', '--history-max', '3']);
  console.log('ruyi-local retained for user review: https://ruyi.dev.test:34000 (shared dev gateway -> NodePort 30086).');
} else if (action === 'status') {
  run('helm', ['status', release, '--kube-context', context, '--namespace', namespace]);
  kubectl(['get', 'deployments,pods,pvc,services,jobs,cronjobs']);
}
