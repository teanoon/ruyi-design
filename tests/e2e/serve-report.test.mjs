import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,symlink} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {once} from 'node:events';
import {reportServer} from './serve-report.mjs';
test('report HTTP preview supports browser seeking and scoped reads',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'ruyi-report-http-'));let server;
 try{
  await writeFile(path.join(root,'video.webm'),Buffer.from(Array.from({length:100},(_,i)=>i)));await writeFile(path.join(root,'index.html'),'Review');await symlink('/etc/passwd',path.join(root,'outside'));
  server=await reportServer(root);server.listen(0,'127.0.0.1');await once(server,'listening');const base=`http://127.0.0.1:${server.address().port}`;
  const range=await fetch(base+'/video.webm',{headers:{Range:'bytes=20-29'}});assert.equal(range.status,206);assert.equal(range.headers.get('content-range'),'bytes 20-29/100');assert.deepEqual([...new Uint8Array(await range.arrayBuffer())],[20,21,22,23,24,25,26,27,28,29]);
  const tail=await fetch(base+'/video.webm',{headers:{Range:'bytes=-3'}});assert.deepEqual([...new Uint8Array(await tail.arrayBuffer())],[97,98,99]);
  assert.equal((await fetch(base+'/video.webm',{headers:{Range:'bytes=100-200'}})).status,416);
  const head=await fetch(base+'/video.webm',{method:'HEAD'});assert.equal(head.headers.get('content-length'),'100');assert.equal((await head.text()).length,0);
  assert.equal((await fetch(base+'/outside')).status,403);assert.equal((await fetch(base+'/.private')).status,403);assert.equal(await(await fetch(base+'/')).text(),'Review');
 }finally{await new Promise(resolve=>server?server.close(resolve):resolve());await rm(root,{recursive:true,force:true})}
});
