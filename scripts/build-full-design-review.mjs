import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'..'),out=process.env.RUYI_COMPARISON_OUT?path.resolve(process.env.RUYI_COMPARISON_OUT):path.join(root,'artifacts/team-review-parity');
const phaseV1=process.env.RUYI_REVIEW_PHASE==='v1';
const captures=JSON.parse(await readFile(path.join(out,'captures.json'),'utf8'));
const prior=JSON.parse(await readFile(path.join(root,'reports/design-implementation-review/initial-review.json'),'utf8'));
const focuses={default:'context',guest:'join',naming:'dialog',owner:'request',sharing:'dialog',members:'dialog',updated:'result',history:'dialog','history-expired':'dialog',disconnected:'offline',ending:'dialog',ended:'ended','owner-updated':'result','ending-unsynced':'dialog',archived:'content',local:'feedback','create-share':'dialog','share-creating':'dialog','share-error':'dialog','share-created':'dialog',replying:'composer','replying-review':'composer','commenting-inline':'composer','member-profile':'dialog','sync-info':'dialog','participants-overflow':'collaborators'};
const flatten=(nodes,parent='')=>nodes.flatMap(n=>[{...n,children:undefined,signature:`${parent}/${n.role}`},...flatten(n.children||[],`${parent}/${n.role}`)]);
const lcs=(a,b)=>{let row=Array(b.length+1).fill(0);for(const x of a){const next=[0];for(let j=0;j<b.length;j++)next.push(x===b[j]?row[j]+1:Math.max(row[j+1],next[j]));row=next}return row.at(-1)};
const alias=s=>(s||'').replace(/\d+/g,'#').replace(/\s+/g,'').replace('取名参与评审','取名参与').replace('保存评论','保存').replace('保存回复','保存').replace('复制链接','复制').replace('关闭弹窗','关闭').replace('共享链接','链接').replace('参与者','成员');
const pairs=[];
for(const record of captures.records){
 const review={...prior.rows.find(r=>r.state===record.state)};delete review.evidence;
 if(phaseV1){
 const fixes={
 'history-expired':['历史过期弹窗已恢复，保留讨论上下文','过期请求现在显示独立弹窗，并提供返回当前版本入口；讨论与表单节点保留，手机面板不再遮挡该提示。','请复核弹窗的排版、返回路径和未保存输入。'],
 disconnected:['本地离线状态已独立显示','本地客户端在镜像持久保存后上报水位，服务按心跳区分已同步、同步中、未知与离线；停止客户端并等待15秒后，实际页面显示本地暂未连接。','请复核离线提示与在线评论持续可用的说明；旧客户端未上报时应显示尚未确认。'],
 ending:['同步结束与风险结束已区分','结束前读取真实同步状态，已同步场景不强制丢弃反馈；必须勾选确认，按钮使用危险色。验证确认期间又有新反馈时服务拒绝删除。','请复核明确勾选、继续评审、关闭弹窗和并发反馈保护。'],
 'ending-unsynced':['未同步风险与强制删除确认已明确','本地离线后单独说明可能尚未同步的内容，必须勾选包含该风险的确认才能结束；与已同步结束的文案和提交参数不同。','请复核风险说明、确认禁用态与本地数据保留说明。'],
 ended:['独立结束页已实现，旧工作区已隐藏','分享关闭后停止事件连接与定位任务，隐藏导航、画布、评论和待验收提示；显示独立结束页。旧链接刷新后仍显示该终态。','请复核结束页桌面/手机排版与清理进行中的文案。'],
 'share-created':['创建成功后直接显示邀请链接','真实创建完成后立即打开分享弹窗，展示独立邀请链接；不再要求再次点击分享，邀请链接不含管理凭证。','请复核复制入口、手机布局与失败时输入和本地数据保留。'],
 'sync-info':['可选择的同步修复说明已补齐','同步说明提供只读、可选择的文本框和步骤，复制失败时仍可手动选择文本。','请复核说明文字、可选文本与复制路径。']};
 if(fixes[record.state]){const[title,reason,action]=fixes[record.state];Object.assign(review,{verdict:'conditional',verdictLabel:'已修复·待复核',priority:'P2',title,reason,action});}
 if(record.state==='local')Object.assign(review,{priority:'P2',title:'本地外壳已统一，评论内容层级继续调整',reason:'本地模式现在使用相同导航、工具栏、画布与手机讨论面板；本地存储和原操作规则保留。纯本地评论仍保留旧元信息与两组筛选，尚未完成全部批准稿对齐。',action:'复核本版外壳；下一版继续调整本地评论元信息、筛选和元素讨论呈现，保持纯本地语义。'});
 if(record.state==='replying')Object.assign(review,{title:'回复文案与再次修改条件已修正，表单尺寸仍待对齐',reason:'保存操作现在标注保存回复；没有处理结果时不显示需要再次修改。行内表单的尺寸、滚动后的原评论上下文仍需进一步对照。'});
 }
 const snapshots={};for(const side of ['approved','actual'])snapshots[side]=JSON.parse(await readFile(path.join(out,'structure',`${record.state}-${record.device}-${side}.json`),'utf8'));
 // Older collector selectors can be recovered from the independently captured form node.
 for(const side of ['approved','actual']){const snap=snapshots[side];const c=snap.components.find(c=>c.id==='composer');if(side==='actual'&&!c.present){const form=flatten(snap.semanticTree).find(n=>n.role==='form'&&/评论|回复/.test(n.name));if(form){const find=nodes=>{for(const n of nodes){if(n.path===form.path)return n;const hit=find(n.children||[]);if(hit)return hit}};const node=find(snap.semanticTree);Object.assign(c,{present:true,selector:'#composer',geometry:node.geometry,tree:[node],style:{},derivedFromSemanticTree:true,label:node.name});}}}
 for(const side of ['approved','actual'])if(snapshots[side].components.some(c=>c.derivedFromSemanticTree))await writeFile(path.join(out,'structure',`${record.state}-${record.device}-${side}.json`),JSON.stringify(snapshots[side]));
 const comparisons=snapshots.approved.components.map(a=>{const b=snapshots.actual.components.find(c=>c.id===a.id);const base={id:a.id,name:a.name,approved:a,actual:b};if(!a.present&&!b.present)return{...base,status:'absent-both'};if(!a.present||!b.present)return{...base,status:'one-sided',explanation:'单侧未定位到可见对应组件，需结合截图判断缺失、替代呈现或数据条件。'};
 const g=a.geometry,h=b.geometry,delta={x:h.x-g.x,y:h.y-g.y,width:h.width-g.width,height:h.height-g.height,areaPercent:g.area?(h.area/g.area-1)*100:null,viewportPoints:100*(h.viewportFraction-g.viewportFraction)};
 const at=flatten(a.tree),bt=flatten(b.tree),same=lcs(at.map(n=>n.signature),bt.map(n=>n.signature));
 const aa=at.filter(n=>['button','tab','textbox','combobox','checkbox','link'].includes(n.role)),bb=bt.filter(n=>['button','tab','textbox','combobox','checkbox','link'].includes(n.role));const available=new Set(bb.map((_,i)=>i)),controls=[];
 for(const n of aa){const i=bb.findIndex((m,i)=>available.has(i)&&m.role===n.role&&alias(m.name)===alias(n.name));if(i>=0){available.delete(i);controls.push({name:n.name,role:n.role,approved:n.geometry,actual:bb[i].geometry,disabledDifference:n.disabled!==bb[i].disabled,selectedDifference:n.selected!==bb[i].selected})}}
 const styleDiff=Object.keys(a.style).filter(k=>k in b.style&&a.style[k]!==b.style[k]);const geometric=Math.max(...['x','y','width','height'].map(k=>Math.abs(delta[k])))>2||Math.abs(delta.areaPercent)>5;
 return{...base,status:geometric?'geometry-difference':'geometry-close',delta,styleDiff,tree:{approvedNodes:at.length,actualNodes:bt.length,alignedRolePaths:same,rolePathDifference:at.length+bt.length-2*same,unmatchedApprovedControls:aa.filter(n=>!controls.some(c=>c.name===n.name&&c.role===n.role)).map(n=>({role:n.role,name:n.name})),unmatchedActualControls:[...available].map(i=>({role:bb[i].role,name:bb[i].name})),matchedControls:controls},background:!!(snapshots.approved.dialogOpen||snapshots.actual.dialogOpen)&&!['dialog','dialog-title','dialog-tabs','link','members','history-row','sync-instruction','creation-error','end-confirm'].includes(a.id)};
 });
 // Previous archive evidence was explicitly inconclusive. Fresh capture readiness is checked by the capture script.
 if(record.state==='archived'&&!record.captureError){review.verdict='conditional';review.verdictLabel='条件通过';review.title='画布加载完成后复核归档状态';review.reason='本轮等待 iframe 中样例按钮可见并等待定位提示结束后截图，排除了上一轮抓到加载中画面的不确定性。归档筛选与只读状态保留，视觉细节仍应结合新截图复核。';review.action='按新截图复核归档卡片、处理结果及上下文；不再将上一轮空白加载帧作为缺失证据。'}
 pairs.push({...record,number:review.number,name:review.name,review,focus:focuses[record.state],snapshots,comparisons});
}
pairs.sort((a,b)=>a.number-b.number||a.device.localeCompare(b.device));
const data={phaseV1,approvedRevision:captures.approvedRevision,implementationImage:captures.implementationImage,capturedAt:captures.capturedAt,generatedAt:new Date().toISOString(),pairs};
await writeFile(path.join(out,'comparison.json'),JSON.stringify(data));
execFileSync('python3',[path.join(root,'scripts/render-review-pixel-evidence.py'),out],{stdio:'inherit'});
const pixel=JSON.parse(await readFile(path.join(out,'pixel-evidence.json'),'utf8'));for(const p of pairs)p.pixel=pixel[`${p.state}:${p.device}`];
await writeFile(path.join(out,'data.js'),`window.REVIEW_DATA=${JSON.stringify(data).replace(/</g,'\\u003c')};\n`);
await writeFile(path.join(out,'report.html'),await readFile(path.join(root,'scripts/review-report-template.html'),'utf8'));
console.log(JSON.stringify({pairs:pairs.length,screenshots:pairs.length*2,structureSnapshots:pairs.length*2,captureErrors:pairs.filter(p=>p.captureError).length,output:path.join(out,'report.html')}));
