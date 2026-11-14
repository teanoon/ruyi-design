// Browser-side evidence only: never captures URL-bearing attributes or input values.
export const componentMappings = [
 ['navigation','页面导航','.sidebar','.navigation'],
 ['preview','预览按钮','.sidebar .preview-button','#preview-toggle'],
 ['toolbar','顶部工具栏','.canvas-toolbar','.toolbar'],
 ['title','页面标题','.canvas-toolbar h1','.toolbar h1'],
 ['feedback','评论面板','.discussion-panel','.feedback'],
 ['feedback-heading','评论标题区','.discussion-head','.feedback-heading'],
 ['join','访客参与入口','.panel-join','#sharing-controls button'],
 ['collaborators','参与者头像','.collaborators','.collaborators'],
 ['tabs','评论筛选','.unified-tabs','.comment-tabs'],
 ['content','评论滚动区','.discussion-content','#comments'],
 ['context','元素上下文','.discussion-context','.discussion-context'],
 ['discussion-tools','元素操作','.discussion-tools','.discussion-tools'],
 ['request','首条需求卡片','.thread-card','.comment-card'],
 ['result','修改结果','.result','.request-result'],
 ['reply','讨论回复','.thread-reply','.thread'],
 ['composer','行内输入表单','.inline-composer','#composer'],
 ['canvas','画布容器','.canvas-body','.canvas-stage'],
 ['footer','版本工具栏','.bottom-toolbar','.bottom-toolbar'],
 ['update','发布提示','.review-notice:not(.amber)','#review-update-banner'],
 ['offline','本地离线提示','[data-review-id="sync-disconnected"]','#local-sync-banner'],
 ['notice','通知提示','.review-notice','#notice'],
 ['dialog','当前弹窗','dialog[open]','dialog[open]'],
 ['dialog-title','弹窗标题','dialog[open] h2','dialog[open] h2'],
 ['dialog-tabs','弹窗标签','.modal-tabs','.share-tabs'],
 ['link','分享链接行','.share-link','.share-link'],
 ['members','首位成员','.member-row','.member-row'],
 ['history-row','首项历史','.history-item','.history-row'],
 ['sync-instruction','可选择的同步说明','#repair-instruction','#repair-instruction'],
 ['creation-error','创建错误','.creation-error','.hosted-error'],
 ['end-confirm','结束确认','.check-label','.hosted-confirm-loss'],
 ['ended','结束页','.ended-card','.ended-card'],
];
export function collectStructure({mappings,side}) {
 const role=e=>e.getAttribute('role')||({BUTTON:'button',SELECT:'combobox',TEXTAREA:'textbox',NAV:'navigation',MAIN:'main',ASIDE:'complementary',H1:'heading',H2:'heading',H3:'heading',H4:'heading',INPUT:e.type==='checkbox'?'checkbox':'textbox',A:'link',DIALOG:'dialog',FORM:'form',LABEL:'label'})[e.tagName]||null;
 const clean=s=>(s||'').replace(/https?:\/\/[^\s]+/g,'[链接]').replace(/[a-f0-9]{24,}/gi,'[标识]').replace(/\s+/g,' ').trim().slice(0,120);
 const visible=e=>{const s=getComputedStyle(e);return !e.closest('[hidden]')&&e.getClientRects().length>0&&s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0};
 const rect=e=>{const b=e.getBoundingClientRect();let x=Math.max(0,b.x),y=Math.max(0,b.y),r=Math.min(innerWidth,b.right),bt=Math.min(innerHeight,b.bottom);for(let p=e.parentElement;p;p=p.parentElement){const s=getComputedStyle(p),v=p.getBoundingClientRect();if(/hidden|auto|scroll|clip/.test(s.overflowX)){x=Math.max(x,v.left+p.clientLeft);r=Math.min(r,v.left+p.clientLeft+p.clientWidth)}if(/hidden|auto|scroll|clip/.test(s.overflowY)){y=Math.max(y,v.top+p.clientTop);bt=Math.min(bt,v.top+p.clientTop+p.clientHeight)}}const area=Math.max(0,r-x)*Math.max(0,bt-y);return{x:b.x,y:b.y,width:b.width,height:b.height,area:b.width*b.height,clipped:{x,y,width:Math.max(0,r-x),height:Math.max(0,bt-y),area},viewportFraction:area/(innerWidth*innerHeight)}};
 const label=e=>clean(e.getAttribute('aria-label')|| (e.getAttribute('aria-labelledby')||'').split(' ').map(id=>document.getElementById(id)?.textContent||'').join(' ') || (e.labels?[...e.labels].map(l=>l.textContent).join(' '):'') || (['INPUT','TEXTAREA'].includes(e.tagName)?'':e.textContent));
 let count=0;
 function tree(e,parentPath='root',depth=0){if(!visible(e)||['SCRIPT','STYLE','SVG','IFRAME'].includes(e.tagName))return[];const r=role(e),path=r?`${parentPath}/${r}[${count++}]`:parentPath;const children=[...e.children].flatMap(c=>tree(c,path,depth+(r?1:0)));if(!r)return children;return[{path,role:r,tag:e.tagName.toLowerCase(),name:label(e),depth,disabled:'disabled'in e?e.disabled:undefined,selected:e.getAttribute('aria-selected'),geometry:rect(e),children}]}
 const treeData=tree(document.body);
 const components=mappings.map(([id,name,a,b])=>{const selector=side==='approved'?a:b;const nodes=[...document.querySelectorAll(selector)].filter(visible);let e=nodes[0];if(id==='dialog')e=nodes.at(-1);if(id==='dialog-title')e=[...document.querySelectorAll('dialog[open]')].at(-1)?.querySelector('h2');if(id==='creation-error')e=nodes.find(n=>n.textContent.trim());if(id==='join') e=nodes.find(n=>/取名/.test(n.textContent));if(!e)return{id,name,selector,present:false};const s=getComputedStyle(e);return{id,name,selector,present:true,geometry:rect(e),behindModal:!!document.querySelector('dialog[open]')&&!e.closest('dialog[open]'),style:{fontSize:s.fontSize,lineHeight:s.lineHeight,padding:s.padding,gap:s.gap,color:s.color,background:s.backgroundColor,borderRadius:s.borderRadius},tree:tree(e),label:label(e)}});
 return{viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},scroll:{x:scrollX,y:scrollY},dialogOpen:!!document.querySelector('dialog[open]'),semanticTree:treeData,components,iframes:[...document.querySelectorAll('iframe')].map(e=>({geometry:rect(e),loaded:!!e.contentWindow,title:clean(e.title)})),note:'矩形面积包含透明和遮挡部分；未采集iframe内部DOM。语义树过滤隐藏节点、SVG和无语义包装，不是完整绘制树。'};
}
