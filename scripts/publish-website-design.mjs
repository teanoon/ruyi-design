// One explicit design publication through stdio MCP, retaining the existing product session.
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
const root=path.resolve(import.meta.dirname,'..'),state=path.join(root,'.ruyi-design');
const original=JSON.parse(await readFile(path.join(state,'hosted-entry.json'),'utf8'));
const key='official-website-account-admin-design-20261114-v1';
const checkpointFile=path.join(state,'website-design-publication.json');
const prior=await readFile(checkpointFile,'utf8').then(JSON.parse).catch(()=>null);
const expectedBaseRevision=prior?.key===key?prior.expectedBaseRevision:original.revisionId;
await writeFile(checkpointFile,JSON.stringify({key,expectedBaseRevision,sessionId:original.sessionId}),{mode:0o600});
const transport=new StdioClientTransport({command:process.execPath,args:[path.join(root,'packages/mcp/dist/packages/mcp/src/cli/index.js'),'mcp'],stderr:'inherit',env:{...process.env,NODE_EXTRA_CA_CERTS:process.env.NODE_EXTRA_CA_CERTS??'/tmp/ruyi-local/gateway-ca.crt'}}),client=new Client({name:'website-account-admin-design-author',version:'1'});
async function call(name,arguments_){const r=await client.callTool({name,arguments:arguments_},undefined,{timeout:600000});const d=JSON.parse(r.content[0].text);if(r.isError)throw Error(d.error?.message??'Design operation failed');return d;}
try{
 await client.connect(transport);await client.readResource({uri:'ruyi-design://guides/review'});
 let info=await call('ruyi_design_start_review',{projectRoot:root,designRoot:path.join(root,'design'),dataRoot:state,host:'127.0.0.1',port:4181,previewPort:4182});
 if(info.sessionId!==original.sessionId)throw Error('Refusing a different product-design session');
 const before=await call('ruyi_design_get_review_context',{sessionId:info.sessionId});
 if(before.batches.some(b=>['queued','processing'].includes(b.status)))throw Error('An existing feedback batch is active; no publication performed');
 const beforeIdentity=before.comments.map(c=>({id:c.id,status:c.status}));
 console.log(JSON.stringify({stage:'validating-and-publishing',sessionId:info.sessionId,expectedBaseRevision,comments:beforeIdentity.length}));
 const publication=await call('ruyi_design_publish_revision',{sessionId:info.sessionId,source:'conversation',request:'继续实施，先完成设计稿，通过用户审核后再继续代码实现。包含正式网站、邮箱密码账号、项目管理、API Key设置及平台管理员界面。',idempotencyKey:key,expectedBaseRevision});
 const after=await call('ruyi_design_get_review_context',{sessionId:info.sessionId});
 const afterIdentity=after.comments.map(c=>({id:c.id,status:c.status}));
 const preserved=JSON.stringify(beforeIdentity)===JSON.stringify(afterIdentity);
 info=await call('ruyi_design_start_review',{projectRoot:root,designRoot:path.join(root,'design'),dataRoot:state,host:'127.0.0.1',port:4181,previewPort:4182});
 await writeFile(path.join(state,'hosted-entry.json'),JSON.stringify(info,null,2),{mode:0o600});
 const evidence={sessionId:info.sessionId,revisionId:publication.id,previousRevision:expectedBaseRevision,commentsBefore:beforeIdentity.length,commentsAfter:afterIdentity.length,commentIdentityAndStatusPreserved:preserved,pages:19,states:93,deviceEntries:186,productionImplementation:false};
 await writeFile(path.join(root,'artifacts/website-design-20261114/publication.json'),JSON.stringify(evidence,null,2));
 await writeFile(checkpointFile,JSON.stringify({key,expectedBaseRevision,sessionId:info.sessionId,revisionId:publication.id}),{mode:0o600});
 console.log(JSON.stringify({stage:'published',...evidence}));if(!preserved)throw Error('Publication completed, but original comment state changed; inspect evidence before claiming preservation');
}finally{await client.close();await transport.close()}
