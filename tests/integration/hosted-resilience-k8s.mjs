// Execute via stdin in the existing local API image. Own schema and buckets only.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {Pool} from 'pg';
import {S3Client,CreateBucketCommand,ListObjectsV2Command,DeleteObjectsCommand,DeleteBucketCommand} from '@aws-sdk/client-s3';
import {HostedDatabase} from './dist/apps/hosted/src/hosted/database.js';
import {HostedService} from './dist/apps/hosted/src/hosted/service.js';
import {S3Assets} from './dist/apps/hosted/src/hosted/s3.js';
import {DeletionLedger} from './dist/apps/hosted/src/hosted/deletions.js';
import {HostedBackups} from './dist/apps/hosted/src/hosted/backup.js';
import {assetHash,hostedDigest,validateHostedRevision} from './dist/packages/shared/src/hosted/assets.js';
const suffix=randomUUID().replaceAll('-','').slice(0,12),schema=`resilience_test_${suffix}`,bucket=`ruyi-resilience-test-${suffix}`,buckets=[bucket,`${bucket}-deletions`,`${bucket}-backups`];
const connection={connectionString:process.env.DATABASE_URL},admin=new Pool(connection);
let pool,service,db,initialized=false;
const client=new S3Client({endpoint:process.env.RUYI_HOSTED_S3_ENDPOINT,region:'us-east-1',forcePathStyle:true,credentials:{accessKeyId:process.env.RUYI_HOSTED_S3_KEY,secretAccessKey:process.env.RUYI_HOSTED_S3_SECRET}});
const assets=new S3Assets(client,bucket),ledger=new DeletionLedger(client,buckets[1]);
async function start(){pool=new Pool({...connection,options:`-c search_path=${schema}`});db=new HostedDatabase(pool);await db.migrate();service=new HostedService(db,assets,ledger,2);await service.restoreDeletionGate();}
try{
 await admin.query(`CREATE SCHEMA ${schema}`);initialized=true;for(const Bucket of buckets)await client.send(new CreateBucketCommand({Bucket}));await start();
 const owner=randomBytes(32).toString('hex'),invite=randomBytes(32).toString('hex');const {shareId}=await service.create({protocolVersion:1,operationId:randomUUID(),name:'resilience test',ownerCredential:owner,invitationCredential:invite});
 const command=(action,fields={},operationId=randomUUID())=>service.command(owner,{protocolVersion:1,shareId,operationId,action,...fields});
 const context=()=>service.context(shareId,owner);
 const manifest={schemaVersion:1,id:'resilience',name:'Test',devices:[{id:'desktop',name:'Desktop',width:1000,height:700}],pages:[{id:'home',name:'Home',states:[{id:'default',name:'Default',entries:{desktop:{path:'index.html'}}}]}]};
 async function candidate(base){const content={'manifest.json':JSON.stringify(manifest),'index.html':`<button>${randomUUID()}</button>`};const revision=validateHostedRevision({id:randomUUID(),manifest,files:Object.entries(content).map(([path,body])=>({path,sha256:assetHash(body),size:Buffer.byteLength(body)}))});await command('candidate',{revision,expectedBaseRevision:base});return{revision,content};}
 const upload=async c=>{for(const file of c.revision.files)await service.upload(shareId,owner,c.revision.id,file.sha256,Buffer.from(c.content[file.path]));};
 const publish=(c,base,source='conversation')=>command('publish',{revisionId:c.revision.id,expectedBaseRevision:base,validationDigest:hostedDigest(c.revision),source,...(source==='conversation'?{request:'test explicit update'}:{})});
 const first=await candidate();await upload(first);await publish(first,undefined,'initial');
 const incomplete=await candidate(first.revision.id);await assert.rejects(publish(incomplete,first.revision.id));assert.equal((await context()).state.activeRevision,first.revision.id);
 const left=await candidate(first.revision.id),right=await candidate(first.revision.id);await upload(left);await upload(right);const races=await Promise.allSettled([publish(left,first.revision.id),publish(right,first.revision.id)]);assert.equal(races.filter(r=>r.status==='fulfilled').length,1);assert.equal(races.filter(r=>r.status==='rejected').length,1);
 let state=(await context()).state;const target={kind:'page',objectId:'home',stateId:'default',deviceId:'desktop',revisionId:state.activeRevision,context:{anchor:{selector:'button'}}};const operation=randomUUID();const request=await command('request',{target,text:'persisted across fresh connection'},operation);assert.equal((await command('request',{target,text:'persisted across fresh connection'},operation)).id,request.id);
 await pool.end();await start();state=(await context()).state;assert.equal(state.requests.length,1);assert.equal(state.requests[0].id,request.id);
 const closingCandidate=await candidate(state.activeRevision);await upload(closingCandidate);const backups=new HostedBackups(db,client,bucket,buckets[2],ledger);const backup=await backups.create();
 await command('end',{synchronizedCursor:0,discardUnsynchronized:true});await assert.rejects(publish(closingCandidate,state.activeRevision),e=>e.status===410);const f=closingCandidate.revision.files[0];await assert.rejects(service.upload(shareId,owner,closingCandidate.revision.id,f.sha256,Buffer.from(closingCandidate.content[f.path])),e=>e.status===410);
 const original=assets.deletePrefix.bind(assets);let interrupted=false;assets.deletePrefix=async prefix=>{if(!interrupted){interrupted=true;throw new Error('controlled cleanup failure');}return original(prefix);};await assert.rejects(service.cleanup(),/controlled cleanup failure/);assert.equal((await db.read(shareId)).status,'closing');assets.deletePrefix=original;
 await pool.end();await start();await service.cleanup();const row=await db.read(shareId);assert.equal(row.status,'deleted');assert.equal(row.state,null);assert.equal((await client.send(new ListObjectsV2Command({Bucket:bucket,Prefix:`${shareId}/`}))).KeyCount,0);
 await pool.query('TRUNCATE ruyi_events,ruyi_shares CASCADE');const restored=await new HostedBackups(db,client,bucket,buckets[2],ledger).restore(backup.id);assert.equal(restored.restored,0);await assert.rejects(service.context(shareId,owner),e=>e.status===410);
 console.log(JSON.stringify({passed:true,incompleteCandidateKeepsOld:true,concurrentPublisherWinner:1,idempotentRequest:true,freshServiceAndPoolRetainState:true,closedUploadRejected:true,closedPublishRejected:true,cleanupFailureResumed:true,resourcesErased:true,endedBackupCannotResurrect:true,schema,scope:'real PostgreSQL/S3; fresh service instances and pools, not a shared workload rollout'}));
}finally{
 await pool?.end();if(initialized)await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();
 for(const Bucket of buckets){try{for(;;){const p=await client.send(new ListObjectsV2Command({Bucket}));if(!p.Contents?.length)break;await client.send(new DeleteObjectsCommand({Bucket,Delete:{Objects:p.Contents.map(o=>({Key:o.Key}))}}));}await client.send(new DeleteBucketCommand({Bucket}));}catch(e){if(e.$metadata?.httpStatusCode!==404)throw e;}}client.destroy();
}
