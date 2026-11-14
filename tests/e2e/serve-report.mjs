import http from 'node:http';
import {createReadStream} from 'node:fs';
import {stat,realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const mime={'.html':'text/html; charset=utf-8','.json':'application/json; charset=utf-8','.webm':'video/webm','.mp4':'video/mp4','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.css':'text/css','.js':'text/javascript'};
export async function reportServer(directory){
 const root=await realpath(directory);
 return http.createServer(async(req,res)=>{
  const finish=(code,message)=>{res.writeHead(code,{'Content-Type':'text/plain; charset=utf-8'});res.end(message)};
  try{
   if(!['GET','HEAD'].includes(req.method))return finish(405,'Method not allowed');
   const pathname=decodeURIComponent(new URL(req.url,'http://local').pathname);
   if(pathname.split('/').some(p=>p.startsWith('.')))return finish(403,'Forbidden');
   let file=path.resolve(root,'.'+pathname);const relative=path.relative(root,file);if(relative.startsWith('..')||path.isAbsolute(relative))return finish(403,'Forbidden');
   let info=await stat(file);if(info.isDirectory()){file=path.join(file,'index.html');info=await stat(file)}
   const canonical=await realpath(file),inside=path.relative(root,canonical);if(inside.startsWith('..')||path.isAbsolute(inside)||!info.isFile())return finish(403,'Forbidden');
   const headers={'Content-Type':mime[path.extname(file)]??'application/octet-stream','Accept-Ranges':'bytes','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'};
   let start=0,end=info.size-1,code=200;
   if(req.headers.range){
    const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if(!m||(!m[1]&&!m[2])){res.writeHead(416,{...headers,'Content-Range':`bytes */${info.size}`});return res.end()}
    if(!m[1]){start=Math.max(0,info.size-Number(m[2]));end=info.size-1}else{start=Number(m[1]);end=m[2]?Math.min(Number(m[2]),info.size-1):info.size-1}
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=info.size){res.writeHead(416,{...headers,'Content-Range':`bytes */${info.size}`});return res.end()}
    code=206;headers['Content-Range']=`bytes ${start}-${end}/${info.size}`;
   }
   headers['Content-Length']=Math.max(0,end-start+1);res.writeHead(code,headers);if(req.method==='HEAD'||!info.size)return res.end();
   const stream=createReadStream(canonical,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
  }catch(e){if(!res.headersSent)finish(e.code==='ENOENT'?404:400,e.code==='ENOENT'?'Not found':'Invalid request');else res.destroy()}
 });
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const server=await reportServer(process.argv[2]??'artifacts/hosted-e2e');const port=Number(process.argv[3]??8766);server.listen(port,'0.0.0.0',()=>console.log(`E2E report preview: http://localhost:${port}/ (0.0.0.0; byte ranges enabled)`));
}
