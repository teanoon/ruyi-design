import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
const out = path.resolve(import.meta.dirname, '../reports/design-implementation-review');
const captures = JSON.parse(await readFile(path.join(out, 'captures.json'), 'utf8'));
let initialReview;
try { initialReview = JSON.parse(await readFile(path.join(out, 'initial-review.json'), 'utf8')); } catch { /* Review has not been written yet. */ }
const findings = {
 default:['diff','整体布局已接近；导航额外搜索框、评论顺序和画布缩放仍与稿不同。','工具栏、导航、画布、当前元素讨论'],
 guest:['diff','实现把「取名参与」放在标题区；稿中是标题下方的整行主按钮，提示文案也不同。','访客入口、操作权限、讨论面板'],
 naming:['diff','实际弹窗标题、说明、底部取消/确认按钮排列与批准稿不同。','取名弹窗、浏览器身份说明'],
 owner:['diff','发起人的真实权限已生效；实现仍展示额外删除入口，资料中的姓名固定为「发起人」。','发起人操作、卡片顺序、侧栏'],
 sharing:['diff','可复制真实邀请链接；实际多出独立「了解同步」按钮，撤销入口的位置和文字与稿不同。','邀请链接、权限、历史说明、危险区'],
 members:['diff','成员与移除权限对应；角色说明、行内排列及发起人标识的呈现仍有差异。','成员行、角色、移除入口'],
 updated:['close','新版提示、个人待验收与结果块已接入。重点复核间距与结果卡片；版本号和时间来自真实样例。','发布提示、个人验收、结果块'],
 history:['diff','实现已有真实历史列表与只读查看；列表样式、关闭按钮位置、版本说明与稿不同。','版本列表、过期标识、关闭入口'],
 'history-expired':['missing','实际将过期错误显示在画布上方，没有批准稿中的独立「历史已过期」提示弹窗。','过期提示的形式与位置'],
 disconnected:['missing','停止本地样例后，远程工作区仍可访问，但未显示批准稿的「本地暂未连接」警示。','本地离线状态、同步说明入口'],
 ending:['diff','实际远程入口统一要求显式确认可能未同步的数据，没有与稿一致地区分普通结束和未同步结束。','结束确认、复选项、删除说明'],
 ended:['missing','实现保留原工作区外壳并清空画布/禁用操作，没有稿中的独立「这次分享已结束」页面。','结束后的整个页面'],
 'owner-updated':['close','代为验收与实际操作者记录已接入，需复核按钮、结果块和提示层级。','代为验收、待作者验收状态'],
 'ending-unsynced':['diff','实现使用与普通结束相同的确认表单，未提供稿中独立的未同步风险场景。','未同步警示和结束选项'],
 archived:['close','归档筛选和只读查看已接入。实际保留真实处理结果与历史，示例文本和编号不完全相同。','归档筛选、独立状态、历史结果'],
 local:['missing','尚未分享时仍使用旧工作区布局、双标签和旧评论元信息，没有应用批准稿的本地场景布局。','未分享时的全部布局；手机尤其明显'],
 'create-share':['diff','弹窗已具备内容摘要、权限和保留说明，但背景仍是旧本地布局，确认按钮和底部排列不同。','创建分享弹窗、背后工作区'],
 'share-creating':['diff','实际按钮有正在创建与禁用状态，但缺少稿中的加载图标，背景和按钮宽度仍不同。','加载反馈、禁用状态、按钮宽度'],
 'share-error':['diff','可触发真实错误显示；实际为表单底部文字提示，没有稿中的整块错误面板及对应重试样式。','错误位置、错误容器、重试入口'],
 'share-created':['diff','实际创建成功后关闭弹窗并提示再次点击分享；稿中成功后直接展示可复制链接的分享弹窗。','成功后的下一步和链接可见性'],
 replying:['diff','回复已位于原评论下，但输入框高度、回复后的编辑入口和卡片内间距仍需对照。','行内回复位置、输入框高度、编辑回复'],
 'replying-review':['close','已支持回复和「需要再次修改」复选项。重点核对表单、状态与结果的排列。','普通回复、再次修改、验收状态'],
 'commenting-inline':['close','新增评论已放在元素讨论下方；重点核对表单缩进、尺寸和保存操作。','元素下方表单、标签、取消和保存'],
 'member-profile':['diff','点击自己的头像直接打开改名表单，没有稿中先展示头像、完整姓名和身份的资料卡。','头像资料卡与改名路径'],
 'sync-info':['missing','实际只有说明和复制按钮，没有稿中可见、可选中文字的 MCP 排查说明文本框。','同步修复说明内容和复制入口'],
 'participants-overflow':['close','最多三个头像和总人数入口已接入；成员页操作可用。重点核对圆形头像、间距与弹窗。','三个头像、总人数、完整成员页'],
};
const captureNotes = {
 'share-creating': '在浏览器请求层延迟创建请求，展示实现自身的加载状态，未修改 DOM 或业务状态。',
 'share-error': '在浏览器请求层注入 HTTP 503，展示真实错误组件，未伪造服务成功或修改业务状态。',
 disconnected: '本样例的本地 ReviewServer 已实际停止；右侧为继续在线的托管工作区。',
 'ending-unsynced': '实际远程结束入口没有与普通结束不同的独立场景，截图如实保留。'
};
for (const record of captures.records) if (!record.captureNote && captureNotes[record.state]) record.captureNote = captureNotes[record.state];
const rows = captures.scenes.map((scene, index) => {
 const [assessment, finding, focus] = findings[scene.id];
 return { ...scene, number: index + 1, assessment, finding, focus, initialReview: initialReview?.rows.find(r => r.state === scene.id), pairs: Object.fromEntries(['desktop','mobile'].map(device => [device, captures.records.find(r=>r.state===scene.id&&r.device===device)])) };
});
const data = { ...captures, records: undefined, rows, initialReviewSummary: initialReview ? { overall: initialReview.overall, reviewer: initialReview.reviewer, reviewedAt: initialReview.reviewedAt, summary: initialReview.summary, scope: initialReview.scope } : undefined, generatedAt: new Date().toISOString(), notes: [
 'AI初审意见与人工审核结论相互独立，原有浏览器本地意见不覆盖；初审不是用户验收通过。',
 '左侧来自批准版本 40f93b9c；右侧来自当前已部署实现。两侧使用相同浏览器尺寸与 1× 像素比例。',
 '画布内使用从批准稿提取的隔离测试样例，便于对照工具外壳；不替换用户项目，也不把样例内部图文像素差异当作工具还原结论。',
 '右侧通过真实服务和界面操作产生；创建失败/创建中仅在请求层注入故障/延迟，已在对应项注明。没有改写 DOM 或把设计稿当作实现截图。',
 '手机评论场景打开讨论面板以显示要比较的内容；弹窗场景保留真实操作路径产生的背景。',
 '同文案的测试需求在独立桌面和手机上下文创建。实现的总数包含两个设备；真实创建顺序、编号、姓名、版本号和时间不强行伪装为稿中演示值。',
 '为避免把数据差异当作还原结果，导航、画布缩放、取名路径、离线状态、结束页面等差异已逐项列出，结论均待人工确认。',
 '截图用的隔离测试分享已结束，截图中若有链接也已失效。原产品设计稿及 49 条用户记录未修改。'
] };
await writeFile(path.join(out,'data.js'), `window.COMPARISON_DATA=${JSON.stringify(data).replace(/</g,'\\u003c')};\n`);
const table = ['# 设计稿与实现逐项对照','',`批准版本：${captures.approvedRevision}`,`实现：${captures.implementationImage}`,'','| 编号 | 场景 | 初步对照 | 发现 |','| --- | --- | --- | --- |',...rows.map(r=>`| ${String(r.number).padStart(2,'0')} | ${r.name} | ${({close:'主要结构接近，待审',diff:'有差异',missing:'缺失或替代呈现'})[r.assessment]} | ${r.finding} |`)];
await writeFile(path.join(out,'findings.md'),table.join('\n')+'\n');
console.log(JSON.stringify({scenes:rows.length,pairs:captures.records.length,missing:rows.filter(r=>r.assessment==='missing').length,differences:rows.filter(r=>r.assessment==='diff').length,close:rows.filter(r=>r.assessment==='close').length,captureErrors:captures.records.filter(r=>r.captureError).length}));
