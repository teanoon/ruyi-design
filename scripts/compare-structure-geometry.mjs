import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launchValidationBrowser } from '../packages/mcp/dist/packages/mcp/src/core/browser/index.js';
import { routedUrl } from '../packages/mcp/dist/packages/shared/src/contracts/urls.js';
const root=path.resolve(import.meta.dirname,'..');
const entry=JSON.parse(await readFile(path.join(root,'.ruyi-design/hosted-entry.json'),'utf8'));
const ownerUrl=new URL(entry.sharing.managementUrl);const token=new URLSearchParams(ownerUrl.hash.slice(1)).get('token');
const response=await fetch(`${ownerUrl.origin}/api/sessions/${entry.sharing.shareId}/context`,{headers:{Authorization:`Bearer ${token}`}});assert(response.ok);
const context=await response.json();assert.equal(context.revision.id,'40f93b9c-4e4b-49d7-8615-46762c30e2c6');
const reference=routedUrl(context.previewBase,`r/${context.revision.id}/pages/team-review.html`);reference.searchParams.set('state','owner');
for(const[k,v]of Object.entries({kind:'page',id:'team-review',state:'owner',device:'desktop'}))ownerUrl.searchParams.set(k,v);
const mappings=[
 ['navigation','左侧导航','.sidebar','.navigation','目录数量/搜索不同，树差异需按功能判断'],
 ['preview','预览按钮','.sidebar .preview-button','#preview-toggle','版本文本不同，不按文本长度判缺陷'],
 ['toolbar','工具栏','.canvas-toolbar','.toolbar','可直接比较壳层位置、尺寸'],
 ['title','标题','.canvas-toolbar h1','.toolbar h1','页面/状态文案不同，宽度与面积不作为一致性结论'],
 ['feedback','反馈栏','.discussion-panel','.feedback','可直接比较壳层位置、尺寸'],
 ['feedback-heading','反馈标题区','.discussion-head','.feedback-heading','人数与身份不同，子节点不做逐字匹配'],
 ['tabs','筛选区','.unified-tabs','.comment-tabs','计数不同，比较容器尺寸、控件语义与顺序'],
 ['content','讨论滚动区','.discussion-content','#comments','实际评论均已归档，不能据此判定卡片缺失'],
 ['canvas','画布滚动区','.canvas-body','.canvas-stage','只比较容器，不把不同样例内容缩放当作像素还原证据'],
 ['footer','版本栏','.bottom-toolbar','.bottom-toolbar','版本号和时间不同，比较容器尺寸'],
];
const {browser}=await launchValidationBrowser();const pages=[];
try{
 for(const url of [reference.href,ownerUrl.href]){const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:1280,height:900},deviceScaleFactor:1,locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});pages.push(page);await page.goto(url);await page.evaluate(()=>document.fonts.ready);}
 await pages[0].locator('.workspace').waitFor();await pages[1].locator('.team-workspace').waitFor();
 const snapshots=[];
 for(let side=0;side<2;side++)snapshots.push(await pages[side].evaluate(({mappings,side})=>{
  const clip=(a,b)=>({x:Math.max(a.x,b.x),y:Math.max(a.y,b.y),right:Math.min(a.right,b.right),bottom:Math.min(a.bottom,b.bottom)});
  const semantic=e=>e.getAttribute('role')||({BUTTON:'button',SELECT:'combobox',TEXTAREA:'textbox',NAV:'navigation',MAIN:'main',ASIDE:'complementary',H1:'heading',H2:'heading',H3:'heading',INPUT:e.type==='checkbox'?'checkbox':'textbox',A:'link',DIALOG:'dialog'})[e.tagName]||null;
  const visible=e=>{const s=getComputedStyle(e);return e.getClientRects().length>0&&s.visibility!=='hidden'&&s.display!=='none'&&Number(s.opacity)!==0};
  function rect(e){const b=e.getBoundingClientRect();let c={x:b.x,y:b.y,right:b.right,bottom:b.bottom};c=clip(c,{x:0,y:0,right:innerWidth,bottom:innerHeight});for(let p=e.parentElement;p;p=p.parentElement){const s=getComputedStyle(p),r=p.getBoundingClientRect();if(/hidden|auto|scroll|clip/.test(s.overflowX))c={...c,x:Math.max(c.x,r.left+p.clientLeft),right:Math.min(c.right,r.left+p.clientLeft+p.clientWidth)};if(/hidden|auto|scroll|clip/.test(s.overflowY))c={...c,y:Math.max(c.y,r.top+p.clientTop),bottom:Math.min(c.bottom,r.top+p.clientTop+p.clientHeight)}}const clipped=Math.max(0,c.right-c.x)*Math.max(0,c.bottom-c.y);return {x:b.x,y:b.y,width:b.width,height:b.height,boundingBoxArea:b.width*b.height,clippedBoxArea:clipped,viewportFraction:clipped/(innerWidth*innerHeight),physicalBoundingBoxArea:b.width*b.height*devicePixelRatio**2};}
  function tree(e,depth=0){if(depth>9||!visible(e)||['SCRIPT','STYLE','SVG','IFRAME'].includes(e.tagName))return [];const children=[...e.children].flatMap(c=>tree(c,depth+1));const role=semantic(e);if(!role&&e.tagName!=='FORM'&&e.tagName!=='DETAILS')return children;return [{tag:e.tagName.toLowerCase(),role,headingLevel:/^H[1-6]$/.test(e.tagName)?Number(e.tagName.slice(1)):undefined,inputType:e.tagName==='INPUT'?e.type:undefined,disabled:'disabled'in e?e.disabled:undefined,geometry:rect(e),children}];}
  return {viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},components:mappings.map(([id,name,ref,actual,note])=>{const selector=side===0?ref:actual;const e=document.querySelector(selector);if(!e)return{id,name,selector,mappingUnresolved:true,note};const s=getComputedStyle(e);return{id,name,selector,note,tag:e.tagName.toLowerCase(),role:semantic(e),geometry:rect(e),style:{fontSize:s.fontSize,lineHeight:s.lineHeight,padding:s.padding,gap:s.gap,background:s.backgroundColor,borderRadius:s.borderRadius},semanticTree:tree(e)};})};
 },{mappings,side}));
 const comparisons=mappings.map(([id,name,,,note])=>{const approved=snapshots[0].components.find(c=>c.id===id),actual=snapshots[1].components.find(c=>c.id===id);if(approved.mappingUnresolved||actual.mappingUnresolved)return{id,name,note,mappingUnresolved:true};const a=approved.geometry,b=actual.geometry;return{id,name,note,approved:a,actual:b,delta:{x:b.x-a.x,y:b.y-a.y,width:b.width-a.width,height:b.height-a.height,boundingAreaPercent:a.boundingBoxArea?(b.boundingBoxArea/a.boundingBoxArea-1)*100:null,viewportPercentagePoints:(b.viewportFraction-a.viewportFraction)*100},approvedStyle:approved.style,actualStyle:actual.style,rootTagEqual:approved.tag===actual.tag,rootRoleEqual:approved.role===actual.role};});
 const result={scope:'同尺寸桌面外壳试算，10组人工语义映射；不是52个状态的自动树匹配结论。',approvedRevision:context.revision.id,capturedAt:new Date().toISOString(),method:'DOM语义树+CSS包围盒/矩形裁剪面积；未扣除遮挡、圆角、透明与阴影，不代表真实绘制像素面积。',limitations:['两侧目录、成员和评论数据不相同，只对可比壳层给出几何数值。','没有自动将DOM树差异判为缺陷，也没有匹配卡片/结束页等全部状态。','未采集跨源iframe内部业务结构；iframe内容按独立坐标系另行评估。'],snapshots,comparisons};
 const out=path.join(root,'reports/design-implementation-review');await writeFile(path.join(out,'structure-geometry-pilot.json'),JSON.stringify(result,null,2));
 const f=n=>Number(n).toFixed(2);const md=['# 结构树与面积对比试算','',result.scope,'',result.method,'','视口：1280 × 900，DPR=1。树由DOM语义节点提取，过滤不可见元素与纯包装节点；对应组件由显式语义映射确定。','', '| 组件 | 批准稿宽×高 | 实现宽×高 | Δx / Δy | 包围盒面积差 | 解释 |','| --- | --- | --- | --- | --- | --- |',...comparisons.map(c=>c.mappingUnresolved?`| ${c.name} | 待定位 | 待定位 | — | — | 不据此判定缺失 |`:`| ${c.name} | ${f(c.approved.width)}×${f(c.approved.height)} | ${f(c.actual.width)}×${f(c.actual.height)} | ${f(c.delta.x)} / ${f(c.delta.y)} px | ${f(c.delta.boundingAreaPercent)}% | ${c.note} |`),'','## 如何解释','', '- 包围盒面积 = 宽 × 高；面积占比 = 裁剪后的矩形面积 / 视口面积。','- 位移、长宽比、层级、角色、顺序需同时检查；面积相同不等于还原相同。','- 标题文案、目录条目、评论数量不同会造成几何差异，不能不做归一化就判错。','- 遮挡、圆角、透明与实际绘制像素，需要额外的渲染掩膜/截图方法，不能用这个矩形面积替代。','',...result.limitations.map(x=>'- '+x),''];await writeFile(path.join(out,'structure-geometry-pilot.md'),md.join('\n'));
 console.log(JSON.stringify({mapped:comparisons.length,unresolved:comparisons.filter(c=>c.mappingUnresolved).length,comparisons:comparisons.filter(c=>['toolbar','feedback','feedback-heading','tabs','footer'].includes(c.id)).map(c=>({name:c.name,approved:c.approved&&[c.approved.width,c.approved.height],actual:c.actual&&[c.actual.width,c.actual.height],areaDifference:c.delta?.boundingAreaPercent}))}));
}finally{await browser.close()}
