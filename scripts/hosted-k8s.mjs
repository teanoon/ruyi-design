import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { context: { type: 'string' }, namespace: { type: 'string' }, image: { type: 'string' }, 'objects-image': { type: 'string' } } });
if (values.context !== 'kind-local' || !/^ruyi-hosted-test-[a-z0-9-]+$/.test(values.namespace ?? '')) throw new Error('Require --context kind-local and --namespace ruyi-hosted-test-<run>. No cluster is selected implicitly.');
const namespace = values.namespace, context = values.context;
const stateDir = path.join('/tmp', namespace);
function run(command, args, input, capture = false) {
  const result = spawnSync(command, args, { input, encoding: 'utf8', stdio: capture || input !== undefined ? ['pipe', 'pipe', 'pipe'] : 'inherit' });
  if (result.status !== 0) throw new Error(`${command} failed (${result.status}): ${capture ? 'see local cluster diagnostics' : result.stderr ?? ''}`);
  return result.stdout;
}
const kubectl = (args, input, capture = false) => run('kubectl', ['--context', context, '--namespace', namespace, ...args], input, capture);
function apply(items) {
  const result = kubectl(['apply', '-f', '-'], JSON.stringify({ apiVersion: 'v1', kind: 'List', items }));
  process.stdout.write(result);
}
const label = name => ({ app: name, 'app.kubernetes.io/part-of': 'ruyi-hosted-test' });
const metadata = name => ({ name, namespace, labels: label(name) });
const service = (name, port, targetPort = port) => ({ apiVersion: 'v1', kind: 'Service', metadata: metadata(name), spec: { selector: label(name), ports: [{ port, targetPort }] } });
const pvc = name => ({ apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: metadata(name), spec: { accessModes: ['ReadWriteOnce'], storageClassName: 'standard', resources: { requests: { storage: '1Gi' } } } });
function workload(name, image, port, env, volume, args = []) {
  return { apiVersion: 'apps/v1', kind: 'Deployment', metadata: metadata(name), spec: { replicas: 1, strategy: { type: 'Recreate' }, selector: { matchLabels: label(name) }, template: { metadata: { labels: label(name) }, spec: {
    containers: [{ name, image, imagePullPolicy: 'IfNotPresent', args, env, ports: [{ containerPort: port }],
      resources: { requests: { cpu: '50m', memory: '96Mi' }, limits: { cpu: '1', memory: '512Mi' } },
      readinessProbe: { tcpSocket: { port }, initialDelaySeconds: 3, periodSeconds: 2 },
      ...(volume ? { volumeMounts: [{ name: 'data', mountPath: volume.mount }] } : {}) }],
    ...(volume ? { volumes: [{ name: 'data', persistentVolumeClaim: { claimName: volume.name } }] } : {}) } } } };
}
const secretEnv = (name, key) => ({ name, valueFrom: { secretKeyRef: { name: 'credentials', key } } });
const action = positionals[0];
function checkNamespace() {
  const value = run('kubectl', ['--context', context, 'get', 'namespace', namespace, '--ignore-not-found', '-o', 'json'], undefined, true);
  if (!value.trim()) return false;
  const ns = JSON.parse(value);
  if (ns.metadata.labels?.['app.kubernetes.io/part-of'] !== 'ruyi-hosted-test') throw new Error('Refusing to operate on an unowned namespace');
  return true;
}
if (action === 'setup') {
  run('kubectl', ['--context', context, 'get', 'nodes'], undefined, true);
  checkNamespace();
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  let config;
  try { config = JSON.parse(await readFile(path.join(stateDir, 'state.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; config = { postgresPassword: randomBytes(24).toString('hex'), s3Key: randomBytes(16).toString('hex'), s3Secret: randomBytes(32).toString('hex'), signingKey: randomBytes(32).toString('hex') }; }
  await writeFile(path.join(stateDir, 'state.json'), JSON.stringify(config), { mode: 0o600 });
  const ns = { apiVersion: 'v1', kind: 'Namespace', metadata: { name: namespace, labels: { 'app.kubernetes.io/part-of': 'ruyi-hosted-test' } } };
  apply([ns]);
  apply([{ apiVersion: 'v1', kind: 'Secret', metadata: metadata('credentials'), type: 'Opaque', stringData: config },
    pvc('postgres-data'), pvc('objects-data'),
    workload('postgres', 'postgres:17.6-alpine', 5432, [{ name: 'POSTGRES_DB', value: 'ruyi' }, { name: 'POSTGRES_USER', value: 'ruyi' }, secretEnv('POSTGRES_PASSWORD', 'postgresPassword')], { name: 'postgres-data', mount: '/var/lib/postgresql/data' }), service('postgres', 5432),
    workload('objects', values['objects-image'] ?? 'ruyi-hosted-objects:minio-9e49d5e7a648', 9000, [secretEnv('MINIO_ROOT_USER', 's3Key'), secretEnv('MINIO_ROOT_PASSWORD', 's3Secret')], { name: 'objects-data', mount: '/data' }, ['server', '/data']), service('objects', 9000),
  ]);
  console.log(`Infrastructure requested in ${context}/${namespace}. Private state: ${stateDir}/state.json`);
} else if (action === 'deploy') {
  if (!checkNamespace()) throw new Error('Run setup for this test namespace first');
  if (!values.image || values.image.endsWith(':latest') || !/(:[^/:]+|@sha256:[a-f0-9]{64})$/.test(values.image)) throw new Error('Supply an explicit built --image tag or digest');
  const config = JSON.parse(await readFile(path.join(stateDir, 'state.json'), 'utf8'));
  const cert = path.join(stateDir, 'tls.crt'), key = path.join(stateDir, 'tls.key');
  run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,DNS:*.preview.localhost,IP:127.0.0.1,IP:::1', '-days', '7'], undefined, true);
  apply([{ apiVersion: 'v1', kind: 'Secret', metadata: metadata('review-tls'), type: 'kubernetes.io/tls', stringData: { 'tls.crt': await readFile(cert, 'utf8'), 'tls.key': await readFile(key, 'utf8') } }]);
  const env = [
    { name: 'DATABASE_URL', value: `postgresql://ruyi:${config.postgresPassword}@postgres:5432/ruyi` },
    { name: 'RUYI_HOSTED_WORKSPACE_ORIGIN', value: 'https://localhost:8443' }, { name: 'RUYI_HOSTED_PREVIEW_DOMAIN', value: 'preview.localhost' },
    secretEnv('RUYI_HOSTED_SIGNING_KEY', 'signingKey'), { name: 'RUYI_HOSTED_S3_ENDPOINT', value: 'http://objects:9000' },
    { name: 'RUYI_HOSTED_S3_BUCKET', value: 'ruyi-hosted' }, secretEnv('RUYI_HOSTED_S3_KEY', 's3Key'), secretEnv('RUYI_HOSTED_S3_SECRET', 's3Secret'),
    { name: 'RUYI_HOSTED_TLS_CERT', value: '/tls/tls.crt' }, { name: 'RUYI_HOSTED_TLS_KEY', value: '/tls/tls.key' },
    { name: 'RUYI_HOSTED_RETAIN', value: '2' },
    { name: 'RUYI_HOSTED_ROLE', value: 'api' },
  ];
  // DATABASE_URL includes credentials and belongs in a Secret, not a Deployment field.
  apply([{ apiVersion: 'v1', kind: 'Secret', metadata: metadata('database-url'), type: 'Opaque', stringData: { url: env[0].value } }]);
  env[0] = { name: 'DATABASE_URL', valueFrom: { secretKeyRef: { name: 'database-url', key: 'url' } } };
  const app = workload('review', values.image, 8443, env);
  app.spec.template.spec.volumes = [{ name: 'tls', secret: { secretName: 'review-tls' } }];
  const container = app.spec.template.spec.containers[0];
  container.volumeMounts = [{ name: 'tls', mountPath: '/tls', readOnly: true }];
  container.readinessProbe = { httpGet: { path: '/health/ready', port: 8443, scheme: 'HTTPS' }, initialDelaySeconds: 3, periodSeconds: 2 };
  container.livenessProbe = { httpGet: { path: '/health/live', port: 8443, scheme: 'HTTPS' }, initialDelaySeconds: 10, periodSeconds: 5 };
  container.securityContext = { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, runAsNonRoot: true, runAsUser: 1000, capabilities: { drop: ['ALL'] } };
  const migrationName = `migrate-${Date.now()}`;
  apply([{ apiVersion: 'batch/v1', kind: 'Job', metadata: metadata(migrationName), spec: { backoffLimit: 2, ttlSecondsAfterFinished: 3600, template: { metadata: { labels: label('review-migrate') }, spec: { restartPolicy: 'Never', containers: [{ name: 'migrate', image: values.image, imagePullPolicy: 'IfNotPresent', env: [...env, { name: 'RUYI_HOSTED_MIGRATE_ONLY', value: '1' }], resources: container.resources }] } } } }]);
  kubectl(['wait', '--for=condition=complete', `job/${migrationName}`, '--timeout=60s']);
  const worker = structuredClone(app);
  worker.metadata = metadata('review-worker'); worker.spec.selector.matchLabels = label('review-worker'); worker.spec.template.metadata.labels = label('review-worker');
  worker.spec.template.spec.containers[0].name = 'review-worker';
  worker.spec.template.spec.containers[0].env = env.map(item => item.name === 'RUYI_HOSTED_ROLE' ? { name: item.name, value: 'worker' } : item);
  apply([app, worker, service('review', 8443)]);
  const scheduled = (name, schedule, action) => ({ apiVersion: 'batch/v1', kind: 'CronJob', metadata: metadata(name), spec: { schedule, concurrencyPolicy: 'Forbid', successfulJobsHistoryLimit: 1, failedJobsHistoryLimit: 2, jobTemplate: { spec: { backoffLimit: 2, template: { metadata: { labels: label(name) }, spec: { restartPolicy: 'Never', containers: [{ name, image: values.image, imagePullPolicy: 'IfNotPresent', env: [...env, { name: 'RUYI_HOSTED_BACKUP_ACTION', value: action }], resources: container.resources }] } } } } } });
  apply([scheduled('review-backup', '0 3 * * *', 'create'), scheduled('review-backup-prune', '*/15 * * * *', 'prune')]);
  console.log(`TLS CA for local clients: ${cert}. Port-forward service/review 8443:8443; workspace: https://localhost:8443`);
} else if (action === 'diagnose') {
  kubectl(['get', 'pods,pvc,services,jobs', '-o', 'wide']);
  kubectl(['get', 'events', '--sort-by=.lastTimestamp']);
} else if (action === 'destroy') {
  if (checkNamespace()) run('kubectl', ['--context', context, 'delete', 'namespace', namespace, '--wait=false']);
  await rm(stateDir, { recursive: true, force: true });
} else throw new Error('Use setup, diagnose or destroy with explicit context and namespace');
