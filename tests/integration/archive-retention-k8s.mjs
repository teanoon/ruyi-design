// Run inside the ruyi-local API pod, with this file on stdin to node --input-type=module.
// Every test record and object uses an isolated schema and disposable buckets.
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { S3Client, CreateBucketCommand, PutObjectCommand, ListObjectsV2Command, DeleteObjectsCommand, DeleteBucketCommand } from '@aws-sdk/client-s3';
import { HostedDatabase } from './dist/apps/hosted/src/hosted/database.js';
import { HostedService } from './dist/apps/hosted/src/hosted/service.js';
import { S3Assets } from './dist/apps/hosted/src/hosted/s3.js';
import { DeletionLedger } from './dist/apps/hosted/src/hosted/deletions.js';
import { HostedBackups } from './dist/apps/hosted/src/hosted/backup.js';
import { assetHash, hostedDigest, validateHostedRevision } from './dist/packages/shared/src/hosted/assets.js';
const suffix = randomUUID().replaceAll('-', '').slice(0, 12), schema = `archive_test_${suffix}`;
const resource = `ruyi-archive-test-${suffix}`;
const singleBucket = process.env.RUYI_TEST_SINGLE_OSS_BUCKET === '1';
const buckets = singleBucket ? [resource] : [resource, `${resource}-deletions`, `${resource}-backups`];
const admin = new Pool({ connectionString: process.env.DATABASE_URL });
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}` });
const client = new S3Client({ endpoint: process.env.RUYI_HOSTED_S3_ENDPOINT, region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: process.env.RUYI_HOSTED_S3_KEY, secretAccessKey: process.env.RUYI_HOSTED_S3_SECRET } });
let initialized = false;
try {
  await admin.query(`CREATE SCHEMA ${schema}`); initialized = true;
  for (const Bucket of buckets) await client.send(new CreateBucketCommand({ Bucket }));
  const db = new HostedDatabase(pool); await db.migrate();
  const ledger = new DeletionLedger(client, singleBucket ? resource : buckets[1], singleBucket ? 'deletions/' : '');
  const assets = new S3Assets(client, resource, singleBucket ? 'assets/' : '');
  await assets.health();
  const service = new HostedService(db, assets, ledger, 2);
  const backups = new HostedBackups(db, client, resource, singleBucket ? resource : buckets[2], ledger, undefined,
    { resources: assets.prefix, backups: singleBucket ? 'backups/' : '' });
  const owner = randomBytes(32).toString('hex'), invitation = randomBytes(32).toString('hex');
  const { shareId } = await service.create({ protocolVersion: 1, operationId: randomUUID(), name: 'archive test', ownerCredential: owner, invitationCredential: invitation });
  const command = (action, fields = {}, operationId = randomUUID()) => service.command(owner, { protocolVersion: 1, shareId, operationId, action, ...fields });
  const context = () => service.context(shareId, owner);
  const manifest = { schemaVersion: 1, id: 'test', name: 'Test', devices: [{ id: 'desktop', name: 'Desktop', width: 1280, height: 800 }], pages: [{ id: 'home', name: 'Home', states: [{ id: 'default', name: 'Default', entries: { desktop: { path: 'index.html' } } }] }] };
  async function publish(source = 'conversation', extra = {}) {
    const expectedBaseRevision = (await context()).state.activeRevision;
    const content = { 'manifest.json': JSON.stringify(manifest), 'index.html': `<button>${randomUUID()}</button>` };
    const revision = validateHostedRevision({ id: randomUUID(), manifest, files: Object.entries(content).map(([path, body]) => ({ path, sha256: assetHash(body), size: Buffer.byteLength(body) })) });
    await command('candidate', { revision, expectedBaseRevision });
    for (const file of revision.files) await service.upload(shareId, owner, revision.id, file.sha256, Buffer.from(content[file.path]));
    await command('publish', { revisionId: revision.id, expectedBaseRevision, validationDigest: hostedDigest(revision), source, ...(source === 'conversation' ? { request: 'retention test update' } : {}), ...extra });
    return revision.id;
  }
  const original = await publish('initial');
  const target = { kind: 'page', objectId: 'home', stateId: 'default', deviceId: 'desktop', revisionId: original, context: { anchor: { selector: 'button', reviewId: 'button' } } };
  const operation = randomUUID();
  const archived = await command('request', { target, text: 'EXCLUSIVE_ARCHIVE_BODY' }, operation);
  const reopened = await command('request', { target, text: 'reopened survives' });
  const newer = await command('request', { target, text: 'newer archive survives' });
  const active = await command('request', { target, text: 'ongoing survives' });
  const legacyId = randomUUID();
  await command('import', { comments: [{ id: legacyId, target, text: 'unmapped legacy survives', status: 'resolved', results: [], thread: [] }] });
  await command('reply', { discussionId: archived.discussionId, requestId: archived.id, text: 'EXCLUSIVE_ARCHIVE_REPLY', intent: 'discussion' });
  await command('reply', { discussionId: archived.discussionId, text: 'shared reply survives', intent: 'discussion' });
  async function fix(ids) {
    const batch = await command('prepare', { requestIds: ids }), leaseToken = randomBytes(32).toString('hex');
    await command('claim', { batchId: batch.id, owner: 'test agent', leaseToken });
    for (const requestId of ids) await command('update', { batchId: batch.id, leaseToken, requestId, update: 'modified', message: requestId === archived.id ? 'EXCLUSIVE_ARCHIVE_RESULT' : 'fixed', scope: 'instance' });
    return publish('feedback', { batchId: batch.id, leaseToken });
  }
  const acceptedVersion = await fix([archived.id, reopened.id]);
  for (const requestId of [archived.id, reopened.id]) {
    const r = (await context()).state.requests.find(r => r.id === requestId);
    await command('accept', { requestId, resultId: r.results.at(-1).id });
  }
  await command('reopen', { requestId: reopened.id });
  const newerVersion = await fix([newer.id]);
  const newerResult = (await context()).state.requests.find(r => r.id === newer.id).results.at(-1);
  await command('accept', { requestId: newer.id, resultId: newerResult.id });
  await service.cleanup();
  assert((await context()).state.requests.some(r => r.id === archived.id), 'original expiry must not delete a later acceptance');
  await assert.rejects(service.resource(shareId, invitation, original, 'index.html'), /expired/);
  const scheduledAt = new Date().toISOString();
  const send = client.send.bind(client);
  client.send = (command, ...options) => {
    if (command instanceof PutObjectCommand && command.input.Key?.endsWith('/state.json')) {
      throw new Error('simulated interruption before backup manifest');
    }
    return send(command, ...options);
  };
  try { await assert.rejects(backups.create(scheduledAt), /simulated interruption/); }
  finally { client.send = send; }
  const backup = await backups.create(scheduledAt);
  assert.deepEqual(await backups.create(scheduledAt), backup);
  const snapshots = await client.send(new ListObjectsV2Command({ Bucket: backups.bucket, Prefix: backups.prefixes.backups, Delimiter: '/' }));
  assert.equal(snapshots.CommonPrefixes?.length, 1, 'retry must finish the same backup');
  await publish();
  const cursorBefore = (await context()).cursor;
  // Crash after a durable deletion marker but before SQL commit; retry must replay it.
  const record = ledger.recordArchives.bind(ledger); let interrupted = false;
  ledger.recordArchives = async (...args) => { await record(...args); if (!interrupted) { interrupted = true; throw new Error('simulated commit interruption'); } };
  await assert.rejects(service.cleanup(), /simulated/);
  ledger.recordArchives = record;
  await service.cleanup();
  const cleaned = await context();
  assert(cleaned.cursor > cursorBefore, 'cleanup must emit an event and advance the cursor');
  assert(!cleaned.state.requests.some(r => r.id === archived.id));
  for (const id of [reopened.id, newer.id, active.id, legacyId]) assert(cleaned.state.requests.some(r => r.id === id));
  assert(cleaned.state.messages.some(m => m.text === 'shared reply survives'));
  assert(!JSON.stringify((await db.read(shareId)).state).includes('EXCLUSIVE_ARCHIVE'));
  assert.deepEqual(await ledger.archivedRequests(shareId), [archived.id]);
  await assert.rejects(command('request', { target, text: 'EXCLUSIVE_ARCHIVE_BODY' }, operation), /expired/);
  await command('import', { comments: [{ id: archived.id, target, text: 'EXCLUSIVE_ARCHIVE_BODY', status: 'resolved', results: [], thread: [] }] });
  assert(!(await context()).state.requests.some(r => r.id === archived.id), 'reimport must not resurrect a tombstone');
  const events = await db.events(shareId, cursorBefore); assert(events.length);
  await pool.query('TRUNCATE ruyi_events, ruyi_shares CASCADE');
  assert.equal((await backups.restore(backup.id)).restored, 1);
  const restored = await context();
  assert(!JSON.stringify((await db.read(shareId)).state).includes('EXCLUSIVE_ARCHIVE'));
  assert(restored.state.requests.some(r => r.id === newer.id));
  assert(restored.state.requests.some(r => r.id === reopened.id));
  await backups.prune(Date.now() + backups.ttl);
  assert.deepEqual(await ledger.archivedRequests(shareId), [archived.id]);
  assert((await client.send(new ListObjectsV2Command({ Bucket: resource, Prefix: `${assets.prefix}${shareId}/` }))).KeyCount > 0);
  assert.equal((await client.send(new ListObjectsV2Command({ Bucket: backups.bucket, Prefix: backups.prefixes.backups || undefined }))).KeyCount, 0);
  console.log(JSON.stringify({ passed: true, singleBucket, originalVersion: original, acceptedVersion, newerVersion, mixedDiscussionProtected: true, legacyProtected: true, crashReplayed: true, cleanupEvent: true, replayCannotResurrect: true, backupCannotResurrect: true, schema }));
} finally {
  await pool.end();
  if (initialized) await admin.query(`DROP SCHEMA ${schema} CASCADE`);
  await admin.end();
  for (const Bucket of buckets) {
    try {
      for (;;) {
        const page = await client.send(new ListObjectsV2Command({ Bucket }));
        if (!page.Contents?.length) break;
        await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: page.Contents.map(o => ({ Key: o.Key })) } }));
      }
      await client.send(new DeleteBucketCommand({ Bucket }));
    } catch (error) { if (error.$metadata?.httpStatusCode !== 404) throw error; }
  }
  client.destroy();
}
