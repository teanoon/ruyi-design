// One user-authorized saved-feedback round, through the existing stdio MCP session.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
const root=path.resolve(import.meta.dirname,'..'),state=path.join(root,'.ruyi-design'),original=JSON.parse(await readFile(path.join(state,'hosted-entry.json'),'utf8'));
const client=new Client({name:'membership-design-review',version:'1'}),transport=new StdioClientTransport({command:process.execPath,args:[path.join(root,'packages/mcp/dist/packages/mcp/src/cli/index.js'),'mcp'],stderr:'inherit',env:process.env});
async function call(name,args){const r=await client.callTool({name,arguments:args},undefined,{timeout:600000});const d=JSON.parse(r.content[0].text);if(r.isError)throw Error(JSON.stringify(d));return d}
let timer,lease,batch,info,before;
try{
 await client.connect(transport);await client.readResource({uri:'ruyi-design://guides/review'});
 info=await call('ruyi_design_start_review',{projectRoot:root,designRoot:path.join(root,'design'),dataRoot:state,host:'127.0.0.1',port:4181,previewPort:4182});
 if(info.sessionId!==original.sessionId)throw Error('Unexpected session');
 before=await call('ruyi_design_get_review_context',{sessionId:info.sessionId});
 if(before.batches.some(b=>['queued','processing'].includes(b.status)))throw Error('Existing active batch');
 const selected=before.comments.filter(c=>c.status==='draft'&&c.target.revisionId==='4729237a-9588-4f61-9974-1e2d06da319f');
 batch=await call('ruyi_design_prepare_update',{sessionId:info.sessionId,idempotencyKey:'membership-design-20261115-prepare-v1',commentIds:selected.map(c=>c.id)});
 lease=await call('ruyi_design_claim_batch',{sessionId:info.sessionId,batchId:batch.id,owner:'codex-membership-design',idempotencyKey:'membership-design-20261115-claim-v1'});
 const auth={sessionId:info.sessionId,batchId:batch.id,leaseToken:lease.leaseToken};
 await writeFile(path.join(state,'membership-feedback-round.json'),JSON.stringify({...auth,baseRevision:before.revision.id}),{mode:0o600});
 for(const c of selected){const ctx=await call('ruyi_design_get_feedback_context',{sessionId:info.sessionId,batchId:batch.id,commentId:c.id});console.log(JSON.stringify({commentId:c.id,text:ctx.input.text,target:ctx.input.target.objectId,state:ctx.input.target.stateId}));}
 timer=setInterval(()=>call('ruyi_design_update_feedback',{...auth,action:'renew'}).then(()=>console.log('{"lease":"renewed"}')).catch(e=>console.error('LEASE ERROR '+e.message)),120000);
 console.log(JSON.stringify({ready:true,batchId:batch.id,comments:selected.length,revision:before.revision.id}));
 const lines=readline.createInterface({input:process.stdin});
 for await(const line of lines){if(!line.trim())continue;try{const cmd=JSON.parse(line);if(cmd.action==='close')break;
 if(cmd.action==='result'){await call('ruyi_design_update_feedback',{...auth,action:cmd.status??'modified',commentId:cmd.commentId,message:cmd.message,scope:cmd.scope??'instance'});console.log(JSON.stringify({recorded:cmd.commentId}));}
 if(cmd.action==='publish'){const pub=await call('ruyi_design_publish_revision',{...auth,idempotencyKey:'membership-design-20261115-publication-v1',expectedBaseRevision:before.revision.id});await mkdir(path.join(root,'artifacts/membership-design-20261115'),{recursive:true});await writeFile(path.join(root,'artifacts/membership-design-20261115/publication.json'),JSON.stringify({sessionId:info.sessionId,revisionId:pub.id,baseRevision:before.revision.id,batchId:batch.id,comments:selected.length},null,2));clearInterval(timer);console.log(JSON.stringify({published:pub.id}));}
 if(cmd.action==='location'){await call('ruyi_design_set_feedback_location',{sessionId:info.sessionId,commentId:cmd.commentId,revisionId:cmd.revisionId,location:{kind:'deleted',container:cmd.container}});console.log(JSON.stringify({location:cmd.commentId}));}
 }catch(e){console.error(e.message)}}
 lines.close();
}finally{clearInterval(timer);await client.close();await transport.close()}
