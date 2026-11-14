import {readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
const out=path.resolve(process.env.RUYI_COMPARISON_OUT ?? 'artifacts/approved-parity-20261113');
const fixed=process.env.RUYI_REVIEW_PHASE==='fixes';
const baseline=fixed?JSON.parse(await readFile('artifacts/approved-parity-20261113/comparison.json','utf8')):undefined;
const captures=JSON.parse(await readFile(path.join(out,'captures.json'),'utf8'));
const manifest=JSON.parse(await readFile('design/manifest.json','utf8'));
const order=manifest.pages.find(p=>p.id==='team-review').states.map(s=>s.id);
// Fresh findings for revision 907ae691. No prior review verdicts are reused.
const findings={
 default:['P2','changes','主框架已对齐，操作集合尚未统一','桌面工具栏和评论面板外框一致；实现待处理卡片额外显示设计中没有的删除入口。讨论标题行高和时间格式不同，手机标题区更高、筛选区下移。','统一未处理需求操作集合、手机标题区高度及讨论标题行高；删除能力需与原规范协调。','request'],
 guest:['P2','changes','访客参与入口未按设计突出','设计使用独立、显眼的取名参与入口；实现把取名按钮放在评论标题工具区，文案层级和占用空间不同。','按设计恢复访客参与区的层级和按钮布局。','join'],
 naming:['P2','changes','取名表单的布局与主操作不一致','设计的加入评审按钮贯穿表单宽度；实现使用右对齐小按钮，并新增取消按钮，标题、说明分组和弹窗高度均不同。','按批准稿重排标题、提示和全宽主操作，保持现有身份权限逻辑。','dialog'],
 owner:['P2','changes','发起人身份与代操作措辞不一致','批准稿展示林知并以代为编辑说明操作他人需求；实现头像固定为发起人，卡片仍显示编辑/删除，代操作身份的辨识度较弱。','统一发起人命名策略，明确代操作文字；删除入口是否保留需同步设计和规范。','request'],
 sharing:['P2','changes','分享弹窗偏高，控制区层级不同','实现弹窗宽度 460px，设计 440px。同步帮助和撤销入口独占整行，危险区排列也不同，导致弹窗显著增高。遮罩颜色与关闭按钮样式未对齐。','恢复批准稿的分区间距、行内辅助操作和危险区；先统一通用弹窗组件。','dialog'],
 members:['P2','changes','成员弹窗行布局与操作样式不一致','成员列表的角色、移除操作、说明区留白与设计不同；通用弹窗宽度与遮罩也继承当前偏差。','按设计统一头像、名称、角色、移除按钮的列布局和间距。','dialog'],
 updated:['P2','changes','待验收卡片多出重新打开操作','设计待验收卡片为回复和确认解决；实现额外提供重新打开，待我验收文案显示为待验收。卡片结果区和移动端面板高度仍有差异。','统一待复核操作集合与状态词；旧规范要求的重新打开能力应与批准稿协调。','request'],
 history:['P2','changes','历史列表行与弹窗结构未对齐','两侧均以三项历史对照。设计使用整行入口和当前/过期标签；实现分成文字与查看按钮，并在过期项上保留可点击的查看版本。版本数字和日期属于测试数据差异。','统一行交互、当前/过期状态与关闭区；避免将数据行数或版本数字判为 CSS 缺陷。','dialog'],
 'history-expired':['P3','conditional','过期提示流程存在，弹窗尺寸仍不同','两侧均明确说明历史资源过期及归档生命周期；实现使用通用提示弹窗，正文分段、宽高、按钮排列与设计不同。','保留正确的过期行为，统一通用弹窗与正文节奏。','dialog'],
 disconnected:['P3','conditional','离线警示已具备，局部布局待统一','实现已显示本地暂未连接且在线评论不受影响，与设计语义一致；工具栏、警示内容基线和手机面板标题区仍有偏移。此处在线状态由受控 SSE 输入，不是本轮断网后端测试。','对齐离线条高度、图标基线及手机布局。','offline'],
 ending:['P2','changes','结束确认行为一致，操作行布局不同','确认框初始未勾选时两侧危险按钮均不可用；实现的取消/危险按钮右对齐，设计等宽分列，关闭图标及警示块间距也不同。','对齐确认弹窗操作行和间距，保留必须勾选才能提交的行为。','dialog'],
 ended:['P3','conditional','独立终态已实现，细节仍需复核','实现已隐藏旧工作区并展示独立结束页，与批准稿主要结构相同；标识大小、标签、字体与边距存在细节差异。本图通过模拟 410 触发真实终态组件，不实际结束分享。','统一终态卡片尺寸与说明标签样式。','ended'],
 'owner-updated':['P2','changes','代验收入口存在，但仍多出重新打开','实现具备代为验收按钮；设计未显示的重新打开仍在同一操作行，发起人姓名呈现也未统一。','统一代验收动作集合和身份文案，并保留真实操作者审计。','request'],
 'ending-unsynced':['P2','changes','未同步风险提示存在，布局未对齐','实现明确提示尚未同步风险，并通过复选框保护结束操作；与设计相比，警示段落、复选框行和按钮区的高度与宽度不同。','复用已对齐的结束弹窗，保留未同步风险说明。','dialog'],
 archived:['P3','conditional','归档讨论已展开，结果与标题节奏仍不同','归档需求及回复/重新打开入口具备，列表不再只展开选中的讨论；一页归档时两侧均显示禁用翻页控件。标题行高、验收署名和时间样式仍有差别。','对齐卡片和讨论上下文样式；编号差异按真实全局顺序判断。','request'],
 local:['P2','changes','纯本地评论仍沿用另一套结构','设计在本地状态仍采用元素讨论与协作式卡片；实现进入纯本地评论分支，卡片结构、署名、操作和分组与共享模式不同。','在保留纯本地操作语义的前提下，对齐卡片与元素讨论呈现。','feedback'],
 'create-share':['P2','changes','创建分享弹窗与设计差异明显','摘要区、说明分组和主按钮宽度与批准稿不同，通用弹窗尺寸、关闭按钮及遮罩也未统一。','按设计重排创建说明和全宽主操作，复用统一弹窗。','dialog'],
 'share-creating':['P2','changes','创建中反馈存在，布局未对齐','实现使用正在创建分享的按钮加载文案；设计还有独立的进度说明和全宽操作区，视觉反馈层级不同。此图由隔离请求延迟触发，未真实上传。','补齐批准稿的进度反馈层级，并统一按钮和说明位置。','dialog'],
 'share-error':['P2','changes','失败信息呈现与设计不同','实现通过表单 alert 显示测试 503，并保留重试按钮；设计使用更独立的错误提示区域，说明和按钮排列不同。','对齐错误区域、重试动作和取消入口，保留草稿保护。','dialog'],
 'share-created':['P3','conditional','成功后邀请入口可见，弹窗样式仍不同','成功状态已展示可复制邀请链接，核心入口与设计一致；分享弹窗尺寸、说明分区及辅助操作样式仍沿用当前实现。此为成功上下文的视觉输入，不代表本轮成功上传。','按分享弹窗统一整改，后端上传仍需在存储恢复后实测。','dialog'],
 replying:['P2','changes','回复表单与待处理操作集合不同','回复输入位于对应卡片下；实现仍使用“描述你希望如何改进”的新增需求占位文案，设计为“写下你的回复”。表单间距、保存按钮和待处理卡片删除入口也不同。','统一原位回复布局，并明确未处理需求删除操作是否纳入设计。','composer'],
 'replying-review':['P2','changes','验收回复表单与操作区仍有偏差','两侧均可勾选需要再次修改；实现缺少“保存后只重开这条需求”的就地说明，回复框仍使用新增需求占位文案，并多出重新打开操作。','统一回复表单和待复核操作集合，保留按单需求重开的语义。','composer'],
 'commenting-inline':['P2','changes','新增需求表单的文案与操作布局不同','实现可在已有讨论下添加评论；设计以评论这个元素为表单标题，标签、按钮宽度、辅助说明与实现不同。','按批准稿对齐新增表单，不改同元素单讨论规则。','composer'],
 'member-profile':['P2','changes','成员详情的弹窗层级与样式不同','实现具备成员详情，但头像、身份说明、关闭/确认按钮及弹窗尺寸与批准稿不一致。','统一成员详情的信息顺序与通用弹窗样式。','dialog'],
 'sync-info':['P2','changes','修复说明具备，弹窗组织仍不同','两侧均提供可选择的修复说明与复制操作；实现由分享弹窗再打开说明，底层分享弹窗仍保留，背景及按钮布局与设计不同。','统一修复说明弹窗结构和层级，保持可复制文本。','dialog'],
 'participants-overflow':['P3','conditional','头像上限与总人数入口具备','实现显示前三个头像并提供总人数入口，与批准稿核心结构一致；发起人名称、头像配色及手机标题区尺寸不同。','统一头像与手机标题区；总人数保持真实人数。','collaborators'],
 'archive-pagination':['P3','conditional','分页结构已对齐，卡片细节仍有差异','两侧均为 49 条归档需求、47 个讨论、每页 20 个讨论；固定底部分页、页内展开符合批准稿。讨论标题、署名、时间、卡片间距有细微偏移。跨页定位和草稿另有已通过的回归记录。','优先保留已通过的分页交互，再统一标题区和卡片细节。','archive-pagination']
};
const flatten=(nodes,parent='')=>nodes.flatMap(n=>[{...n,signature:parent+'/'+n.role},...flatten(n.children||[],parent+'/'+n.role)]);
const lcs=(a,b)=>{let row=Array(b.length+1).fill(0);for(const x of a){const next=[0];for(let j=0;j<b.length;j++)next[j+1]=x===b[j]?row[j]+1:Math.max(row[j+1],next[j]);row=next}return row[b.length]};
const pairs=[];
for(const record of captures.records){
 const a=JSON.parse(await readFile(path.join(out,'structure',`${record.state}-${record.device}-approved.json`),'utf8'));
 const b=JSON.parse(await readFile(path.join(out,'structure',`${record.state}-${record.device}-actual.json`),'utf8'));
 // The pure-local composer is mapped by its actual visible form id below, never by hidden nodes.
 const comparisons=a.components.map(x=>{const y=b.components.find(c=>c.id===x.id);const base={id:x.id,name:x.name,approved:x,actual:y};if(!x.present&&!y.present)return {...base,status:'absent-both'};if(!x.present||!y.present)return {...base,status:'one-sided'};const g=x.geometry,h=y.geometry;const delta={x:h.x-g.x,y:h.y-g.y,width:h.width-g.width,height:h.height-g.height,areaPercent:g.area?(h.area/g.area-1)*100:0,viewportPoints:100*(h.viewportFraction-g.viewportFraction)};const at=flatten(x.tree),bt=flatten(y.tree);const matched=lcs(at.map(n=>n.signature),bt.map(n=>n.signature));const buttons=ns=>ns.filter(n=>['button','textbox','combobox','checkbox','link'].includes(n.role)).map(n=>({role:n.role,name:n.name}));const ac=buttons(at),bc=buttons(bt);const missing=ac.filter(n=>!bc.some(c=>c.role===n.role&&c.name===n.name)),extra=bc.filter(n=>!ac.some(c=>c.role===n.role&&c.name===n.name));const styleDiff=Object.keys(x.style).filter(k=>y.style[k]!==x.style[k]);return {...base,status:Math.max(...['x','y','width','height'].map(k=>Math.abs(delta[k])))>2||Math.abs(delta.areaPercent)>5?'geometry-difference':'geometry-close',delta,styleDiff,tree:{approvedNodes:at.length,actualNodes:bt.length,rolePathDifference:at.length+bt.length-2*matched,missing,extra},background:(a.dialogOpen||b.dialogOpen)&&!['dialog','dialog-title','dialog-tabs','link','members','history-row','sync-instruction','creation-error','end-confirm'].includes(x.id)};});
 let [priority,verdict,title,reason,action,focus]=findings[record.state];
 if(fixed){const overrides=await import('./approved-parity-fix-findings.mjs');[priority,verdict,title,reason,action,focus]=overrides.fixedFindings(record.state,record.device,comparisons);}
 pairs.push({...record,number:order.indexOf(record.state)+1,review:{priority,verdict,title,reason,action,verdictLabel:verdict==='changes'?'需调整':verdict==='compatibility'?'保留能力差异':'修复后待复核'},focus,snapshots:{approved:a,actual:b},comparisons,...(fixed?{before:(()=>{const old=baseline.pairs.find(p=>p.state===record.state&&p.device===record.device);return {review:old.review,actual:'../'+old.actual,comparisons:old.comparisons.map(c=>({id:c.id,geometry:c.actual.geometry,delta:c.delta}))}})()}:{})});
}
pairs.sort((a,b)=>a.number-b.number||a.device.localeCompare(b.device));
const data={...captures,records:undefined,fixed,pairs,generatedAt:new Date().toISOString()};
await writeFile(path.join(out,'comparison.json'),JSON.stringify(data));
execFileSync('python3',['scripts/render-review-pixel-evidence.py',out],{stdio:'inherit'});
const pixel=JSON.parse(await readFile(path.join(out,'pixel-evidence.json'),'utf8'));for(const p of pairs)p.pixel=pixel[`${p.state}:${p.device}`];
await writeFile(path.join(out,'data.js'),'window.REVIEW_DATA='+JSON.stringify(data).replaceAll('<','\\u003c')+';');
await writeFile(path.join(out,'report.html'),await readFile('scripts/approved-parity-report.html','utf8'));
console.log(JSON.stringify({pairs:pairs.length,states:new Set(pairs.map(p=>p.state)).size,captureErrors:pairs.filter(p=>p.captureError).length,report:path.join(out,'report.html')}));
