// Persistent local product-design workspace. Stopping it never ends online sharing.
import path from 'node:path';
import {writeFile,access} from 'node:fs/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
const root=path.resolve(import.meta.dirname,'..');
const ca=process.env.NODE_EXTRA_CA_CERTS??'/tmp/ruyi-local/gateway-ca.crt';await access(ca);
const client=new Client({name:'product-design-local-workspace',version:'1'});
await client.connect(new StdioClientTransport({command:process.execPath,args:[path.join(root,'packages/mcp/dist/packages/mcp/src/cli/index.js'),'mcp'],stderr:'inherit',env:{...process.env,NODE_EXTRA_CA_CERTS:ca}}));
const response=await client.callTool({name:'ruyi_design_start_review',arguments:{projectRoot:root,designRoot:path.join(root,'design'),dataRoot:path.join(root,'.ruyi-design'),host:'127.0.0.1',port:4181,previewPort:4182}},undefined,{timeout:120000});
if(response.isError)throw Error('Cannot restore the product design workspace');
const info=JSON.parse(response.content[0].text);await writeFile(path.join(root,'.ruyi-design/hosted-entry.json'),JSON.stringify(info,null,2),{mode:0o600});
await writeFile(path.join(root,'.ruyi-design/local-workspace.pid'),String(process.pid),{mode:0o600});
console.log(JSON.stringify({ready:true,sessionId:info.sessionId,revision:info.revisionId}));
await new Promise(resolve=>{let stopping=false;const stop=async()=>{if(stopping)return;stopping=true;await client.close();resolve()};process.once('SIGTERM',stop);process.once('SIGINT',stop)});
