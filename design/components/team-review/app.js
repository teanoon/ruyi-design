import { button as workspaceButton, deviceSelector, shortcutHelp, samplePages, sampleDevices } from '../ui.js';
import { adjacent, bindShortcuts } from '../shortcuts.js';
import { northstarPages, northstarProjects, renderNorthstar } from './northstar.js';
export function mountTeamReview(root, initial, { inlineDialogs = false, websiteDemo } = {}) {
const newMessageId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
const updatedScene = websiteDemo || ['updated','owner-updated','replying-review'].includes(initial);
const ownerScenes = ['owner','sharing','members','ending','owner-updated','ending-unsynced','disconnected','sync-info','local','create-share','share-creating','share-error','share-created','participants-overflow'];
const asset = file => new URL(`../../assets/${file}`, import.meta.url).href;
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths = {
  chevron:'<path d="m6 9 6 6 6-6"/>', check:'<path d="m5 12 4 4L19 6"/>', close:'<path d="m6 6 12 12M6 18 18 6"/>',
  page:'<path d="M14 3H5v18h14V8zM14 3v6h5M8 13h8M8 17h5"/>', grid:'<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
  comment:'<path d="M21 11a8 8 0 0 1-8 8H7l-5 3 2-6a8 8 0 0 1-1-4 9 9 0 0 1 18-1Z"/><path d="M8 10h8M8 14h5"/>', pointer:'<path d="m5 3 14 10-7 1-3 7z"/>', play:'<path d="m8 4 13 8-13 8z"/>',
  screen:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>', share:'<path d="M12 16V3m-4 4 4-4 4 4M5 12v8h14v-8"/>', history:'<path d="M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v6l4 2"/>', link:'<path d="m10 13 4-4M8 15l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 3 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0"/>',
  plus:'<path d="M12 5v14M5 12h14"/>', users:'<circle cx="9" cy="8" r="3"/><path d="M2 21v-2a7 7 0 0 1 14 0v2M17 5a3 3 0 0 1 0 6M22 21v-3a5 5 0 0 0-4-5"/>', lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  cloud:'<path d="M6 18h12a4 4 0 0 0 0-8 6 6 0 0 0-11-2 5 5 0 0 0-1 10Z"/><path d="m9 13 2 2 4-4"/>', arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>', pin:'<circle cx="12" cy="10" r="3"/><path d="M19 10c0 6-7 11-7 11S5 16 5 10a7 7 0 0 1 14 0Z"/>', settings:'<path d="M4 7h16M4 17h16"/><circle cx="8" cy="7" r="3" fill="currentColor" stroke="none"/><circle cx="16" cy="17" r="3" fill="currentColor" stroke="none"/>', menu:'<path d="M4 6h16M4 12h16M4 18h16"/>', more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>', alert:'<path d="m12 3 10 18H2zM12 9v5M12 17h.01"/>', copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>', folder:'<path d="M3 6h7l2 3h9v11H3z"/>'
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.page}</svg>`;
const button = (text, action, cls='', attrs='') => `<button type="button" class="${cls}" data-action="${action}" ${attrs}>${text}</button>`;
const avatar = (name, cls='') => `<span class="avatar ${cls}" aria-hidden="true">${escape(name.slice(0,1))}</span>`;
let state = {
  role: ['guest','naming'].includes(initial) ? 'guest' : ownerScenes.includes(initial) ? 'owner' : 'member',
  actor: ['guest','naming'].includes(initial) ? 'visitor' : ownerScenes.includes(initial) ? 'linzhi' : 'xiaoman',
  name: ownerScenes.includes(initial) ? '林知' : '小满',
  extraMembers:initial==='participants-overflow'?[['muyu','沐雨','参与者','lilac'],['zhixing','知行','参与者','']]:[], freshShare:initial==='share-created', shared:!['local','create-share','share-creating','share-error'].includes(initial), creating:initial==='share-creating', createError:initial==='share-error', composing:initial==='commenting-inline', drafts:{}, memberId:'xiaoman',
  modal: ({'share-created':'share','member-profile':'member','create-share':'create-share','share-creating':'create-share','share-error':'create-share','sync-info':'sync-info',naming:'name',sharing:'share',members:'members',ending:'end','ending-unsynced':'end',history:'history','history-expired':'expired'})[initial] || '',
  archivePage:1, draftIntents:{}, preview:false, archive:['archived','archive-pagination'].includes(initial), sampleState:'default', tab:['archived','archive-pagination'].includes(initial)?'archive':'all', draft:'', page:'home', device:matchMedia('(max-width:760px)').matches?'mobile':'desktop', sheet:false, nav:false,
  ended:initial==='ended', offline:['disconnected','sync-info','ending-unsynced'].includes(initial), original:false, target:initial==='archived'?'title':'button', revision:'05', reply:['replying','replying-review'].includes(initial)?'copy':'', removedMembers:[], rotated:false, discarded:false,
  requests:[
    {id:'copy',authorId:'xiaoman',author:'小满',mine:true,text:'按钮文案改成「预约到访」，让下一步更明确。',status:updatedScene?'review':'pending',target:'button',result:updatedScene?'已将文案调整为「预约到访」，并同步更新了组件。请体验后确认。':''},
    {id:'touch',authorId:'yian',author:'以安',mine:false,text:'手机上点击区域有点小，希望按钮高度至少 44px。',status:'pending',target:'button',result:''},
    {id:'title',authorId:'xiaoman',author:'小满',mine:true,text:'主标题的行距可以再宽松一点。',status:'pending',target:'title',result:''},
    {id:'archived-title',authorId:'xiaoman',author:'小满',mine:true,text:'标题与正文的左侧需要对齐。',status:'resolved',target:'title',result:'已统一标题和正文的左对齐基线。',acceptedBy:'小满'}
  ], replies:[]
};
const reviewPages = websiteDemo ? northstarPages : samplePages;
if (websiteDemo) {
  const { scene, device } = websiteDemo;
  const joined = ['comment', 'awaiting-review', 'archived'].includes(scene);
  Object.assign(state, {
    role: joined ? 'member' : 'guest', actor: joined ? 'new-participant' : 'visitor', name: '小满',
    demoProjects: structuredClone(northstarProjects), revision: '01',
    preview: ['preview', 'project-dialog'].includes(scene),
    modal: scene === 'naming' ? 'name' : scene === 'project-dialog' ? 'demo-project' : '',
    demoPendingComment: scene === 'naming',
    device: ['desktop', 'mobile'].includes(device) ? device : state.device,
    sheet: ['naming', 'comment', 'awaiting-review', 'archived'].includes(scene),
    composing: scene === 'comment', archive: scene === 'archived',
    tab: scene === 'awaiting-review' ? 'review' : scene === 'archived' ? 'archive' : 'all',
    requests: [
      { id: 'demo-search', authorId: 'yian', author: '示例评审者', text: '项目多了以后，需要能按名称快速找到项目。', status: 'pending', target: 'search' },
      { id: 'demo-heading', authorId: 'new-participant', author: '示例参与者', text: '请在工作台标题里明确这是项目总览。', status: 'review', target: 'title', result: '已在工作台标题中明确页面用途。' },
      { id: 'demo-grid', authorId: 'yian', author: '示例评审者', text: '项目卡片上的进度需要在列表里直接可见。', status: 'resolved', target: 'grid', result: '项目卡片已显示进度和已完成的任务数。' },
    ],
  });
}
const archiveExamples = {};
if(initial==='archive-pagination'){
  const anchors=[['button','#explore-button','button'],['title','#hero-title','h2'],['image','.sample-image','img'],['brand','.sample-nav > strong','strong'],['footer','.sample-foot','div']];
  const examples=samplePages.flatMap(page=>page.states.flatMap(scene=>scene.devices.flatMap(device=>anchors.map(([kind,selector,tag])=>({page:page.id==='contact'?'visit':page.id,pageName:page.name,sampleState:scene.id,stateName:scene.name,device,kind,selector,tag}))))).slice(0,47);
  state.requests=examples.map((meta,i)=>{const target='archive-'+(i+1);archiveExamples[target]={...meta,number:String(i+1).padStart(2,'0')};return{id:'archive-example-'+i,authorId:i%2?'yian':'xiaoman',author:i%2?'以安':'小满',text:'请复核'+meta.pageName+'的'+({button:'按钮文案',title:'标题排版',image:'图片布局',brand:'品牌名称',footer:'页脚留白'}[meta.kind])+'。',status:'resolved',target,result:'已完成修改并由提出者验收。',acceptedBy:i%2?'以安':'小满'}});
  state.requests.push({...state.requests[0],id:'archive-extra-1',text:'同一元素的第二项需求，随讨论一起保留。'},{...state.requests[1],id:'archive-extra-2',text:'已归档的补充需求，不跨页拆分。'});state.target='archive-1';
}
const app = root.getElementById('team-app');
const statusName = r => ({pending:'待处理',review:'待我验收',resolved:'已验收'})[r.status];
const mine = r => state.role!=='guest' && r.authorId===state.actor;
const authorName = r => r.authorId===state.actor ? '你' : r.author;
const canManage = r => state.role==='owner' || mine(r);
const memberList = () => [['linzhi','林知','发起人','dark'],['xiaoman',state.actor==='xiaoman'?state.name:'小满','参与者',''],['yian','以安','参与者','ochre'],...(state.actor==='new-participant'?[[state.actor,state.name,'参与者','lilac']]:[]),...state.extraMembers].filter(([id])=>!state.removedMembers.includes(id)&&(!state.freshShare||id===state.actor));
let toastTimer;
function toast(text){const el=root.getElementById('announcement');el.textContent=text;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,3500)}
const pageStates = () => reviewPages.find(p=>p.id===(state.page==='visit'?'contact':state.page))?.states || [{id:'default',name:'默认',devices:['desktop','mobile']}];
const currentPageState = () => pageStates().find(s=>s.id===state.sampleState) || pageStates()[0];
const availableDevices = () => sampleDevices.filter(d=>currentPageState().devices.includes(d.id));
const listedRequests = () => state.requests.filter(r=>(r.status==='resolved')===(state.tab==='archive'));
function currentRequests(target=state.target){return listedRequests().filter(r=>r.target===target&&(state.tab!=='mine'||mine(r))&&(state.tab!=='review'||(mine(r)&&r.status==='review')))}
function previewToggle(mobile=false){return workspaceButton(state.preview?'退出预览':'预览',{action:'toggle-preview',symbol:state.preview?'close':'play',variant:`${state.preview?'primary':'secondary'} preview-button ${mobile?'mobile-only mobile-preview':''}`,id:mobile?'team-mobile-preview':'team-preview-toggle',shortcut:state.original?'':'C',pressed:state.preview,version:mobile?'':state.revision,disabled:state.original})}
function chooseDevice(id){if(!availableDevices().some(d=>d.id===id)||state.device===id)return false;state.device=id;render();return true}
function chooseState(id){if(!pageStates().some(s=>s.id===id)||state.sampleState===id)return false;state.sampleState=id;if(!availableDevices().some(d=>d.id===state.device))state.device=availableDevices()[0].id;render();return true}
function togglePreview(){if(state.original)return false;state.preview=!state.preview;render();return true}
function shortcut(action){if(action==='preview')return togglePreview();if(action.startsWith('device-'))return chooseDevice(adjacent(availableDevices().map(d=>d.id),state.device,action==='device-next'?1:-1));if(action.startsWith('state-'))return chooseState(adjacent(pageStates().map(s=>s.id),state.sampleState,action==='state-next'?1:-1));return false}
bindShortcuts(root,event=>({preview:state.preview,inCanvas:!!event.target.closest?.('.artboard')}),shortcut);
function collaborationControls() {
  const members=state.shared?memberList():memberList().filter(([id])=>id===state.actor);
  return `<div class="panel-collaboration header-actions" data-review-id="team-collaboration">
    <div class="collaborators" aria-label="参与者">
      ${members.slice(0,3).map(([id,name,role,cls])=>`<span class="member-anchor"><button type="button" class="avatar member-avatar ${cls}" data-action="member:${id}" aria-label="${escape(name)}${id===state.actor?' · 我':''}" aria-describedby="member-tooltip-${id}" data-review-id="team-member-${id}">${escape(name.slice(0,1))}</button><span class="participant-tooltip" role="tooltip" id="member-tooltip-${id}">${escape(name)} · ${role}${id===state.actor?' · 我':''}</span></span>`).join('')}
      ${members.length>3?button(`${members.length} 人`,'participants','member-overflow',`aria-label="共 ${members.length} 人，查看成员列表" aria-haspopup="dialog" data-review-id="team-member-count"`):''}
    </div>
    ${state.role==='owner'?button(`${icon('share')}<span>分享</span>`,state.shared?'share':'create-share','panel-share','aria-label="分享评审" data-review-id="team-share-button"'):state.shared?button(icon('share'),'participants','panel-share icon-button','aria-label="'+(websiteDemo?'分享':'分享与参与者')+'"'):''}
  </div>`;
}
function sidebar(){return `<aside class="sidebar ${state.nav?'open':''}" aria-label="页面与设计系统" data-review-id="team-navigation">${button(icon('close'),'navigation','mobile-only sidebar-close icon-button','aria-label="收起页面导航"')}${previewToggle()}<div class="side-label">页面<span>04</span></div>${(websiteDemo ? northstarPages.map(page => [page.id,page.name,'']) : [['home','首页','2'],['story','品牌故事',''],['journal','山野手记',''],['visit','联系与到访','']]).map(([id,name,n])=>button(`${icon('page')}<span>${name}</span>${n?`<span class="nav-count">${n}</span>`:''}`,`page:${id}`,`nav-item ${state.page===id?'selected':''}`)).join('')}<div class="side-label">设计系统</div>${button(`${icon('settings')}设计令牌`,'tokens','nav-item')}${button(`${icon('grid')}组件`,'components','nav-item')}<p class="side-note">评论跟随元素保存，<br>改版后仍保留讨论上下文。</p><div class="sidebar-brand"><img src="${asset('ruyi-mark.svg')}" alt="如意设计"><div><strong>如意设计</strong><span class="pill">${websiteDemo?'评审演示':!state.shared?'本地评审':state.role==='owner'?(state.offline?'本地未连接':'已同步'):'在线评审'}</span></div></div></aside>`}
function canvas(){const title=websiteDemo ? northstarPages.find(page=>page.id===state.page).name : ({home:'首页',story:'品牌故事',journal:'山野手记',visit:'联系与到访'})[state.page];return `<main class="canvas-area" id="review-canvas" tabindex="-1"><div class="canvas-toolbar" data-review-id="team-canvas-toolbar">${button(icon('menu'),'navigation','mobile-only icon-button','aria-label="页面导航"')}<div><h1>${title}<span class="muted" style="font-size:13px;font-weight:400"> / ${currentPageState().name}</span></h1><div class="subtitle" ${websiteDemo?'data-review-id="demo-session-label"':''}>${websiteDemo?'演示项目 · 刷新后重置':state.original?'历史版本 · 只读':'当前发布版本 · 所有人可查看'}</div></div><div class="canvas-tools">${previewToggle(true)}${deviceSelector(state.device,{state:state.sampleState,states:pageStates(),devices:availableDevices()})}</div></div>${shortcutHelp({hidden:true})}${state.offline&&state.role==='owner'?`<div class="review-notice amber" data-review-id="sync-disconnected">${icon('cloud')}<span><strong>本地暂未连接</strong> · 在线评论不受影响</span>${button('了解同步','sync-info')}</div>`:''}${updatedScene&&!state.original&&(!websiteDemo||state.requests.some(r=>r.status==='review'))?`<div class="review-notice" data-review-id="review-update-banner">${icon('check')}<span><strong>新版本已发布</strong> · ${state.requests.some(r=>mine(r)&&r.status==='review')?'你有 1 项需求待验收':state.role==='owner'||websiteDemo&&state.role==='guest'?'参与者可以分别验收自己的需求':state.requests.some(r=>mine(r)&&r.status==='pending'&&r.result)?'修改意见已保存，等待下一轮处理':'你的本轮验收已完成'}</span>${state.requests.some(r=>mine(r)&&r.status==='review')?button('查看结果','open-review'):''}</div>`:''}${state.original?`<div class="review-notice amber">${icon('history')}<span>正在查看 v04 · 原版本只读</span>${button('返回最新版本','latest')}</div>`:''}<div class="canvas-body"><div class="canvas-caption"><span>${title} · ${state.device==='desktop'?'桌面':'手机'} · ${state.device==='desktop'?'1280 × 800':'390 × 844'}</span>${button(`${icon('history')}v${state.original?'04':state.revision} ${icon('chevron')}`,'history','version-button','aria-label="版本历史" data-review-id="team-history-trigger"')}</div>${websiteDemo ? renderNorthstar(state) : `<section class="artboard" data-device="${state.device}" data-review-id="team-design-canvas"><div class="sample-nav"><strong>山野拾光</strong><div class="sample-links"><span>品牌故事</span><span>山野手记</span><span>联系与到访</span></div></div><div class="sample-content ${state.sampleState==='empty'?'sample-empty-state':''}">${state.sampleState==='empty'?'<p class="empty">这里暂时没有内容，稍后再来看看。</p>':''}<div class="sample-copy"><div class="eyebrow">A LITTLE CLOSER<br>TO NATURE</div><h2 id="hero-title" data-action="select-title" tabindex="0" data-review-id="team-sample-title">在日常里，<br>找到一点旷野。</h2><p>${state.page==='home'?'在喧嚣之外，留一处安静的空白。<br>从山川、草木与手作里，<br>收集那些值得认真对待的日常。':state.page==='story'?'一间小小的工作室，<br>让自然的质感，回到日常。':state.page==='journal'?'记录时节，记录行走。<br>把寻常的小事，认真收藏。':'从一杯茶开始，<br>聊聊你心里的理想日常。'}</p><button id="explore-button" class="sample-cta ${state.target==='button'&&!state.preview?'selected-target':''}" data-action="select-button" data-review-id="team-sample-cta">${updatedScene&&!state.original&&(!websiteDemo||state.requests.some(r=>r.status==='review'))?'预约到访':'慢慢探索'} ${icon('arrow')}${!state.preview?'<span class="pin">03</span>':''}</button></div><img class="sample-image" src="${asset('landscape.svg')}" alt="松林、山峦与一条蜿蜒的小径" data-review-id="team-sample-landscape"></div><div class="sample-foot"><span>MADE WITH TIME & CARE</span><span>山野拾光 © 2026</span></div></section>`}<p class="canvas-footnote">${icon(state.preview?'play':'pointer')}${state.original?'查看历史设计，评论内容保持不变':state.preview?'正在体验原型 · 切回评论模式可选择元素':'点击画布中的元素，留下你的想法'}</p></div><div class="bottom-toolbar"><span>${state.original?'历史版本':'当前版本'} v${state.original?'04':state.revision}<span class="separator"> · </span>${state.original?'11 月 11 日':'今天 14:32'}发布</span>${button(`${icon('history')}查看历史`,'history','quiet')}</div></main>`}
function elementLabel(target=state.target) {
  if (websiteDemo) return ({button:'工作台 · 新建项目', title:'工作台 · 标题', search:'工作台 · 搜索项目', grid:'工作台 · 项目列表'})[target];
  const example=archiveExamples[target];if(example)return `${example.pageName} · ${example.tag}${example.selector}`;
  const reviewId=target==='button'?'team-sample-cta':'team-sample-title';
  const element=root.querySelector(`[data-review-id="${reviewId}"]`);
  const tag=element?.tagName.toLowerCase()||(target==='button'?'button':'h2');
  const id=element?.id||(target==='button'?'explore-button':'hero-title');
  return `首页 · ${tag}${id?'#'+id:element?.classList.length?'.'+[...element.classList].join('.'):''}`;
}
function authorHeader(name,{id='',when='刚刚',status='',role=''}={}) {
  const self=id===state.actor;
  return `<div class="author">${avatar(name,id==='linzhi'?'dark':id==='yian'?'ochre':'')}<strong class="person-name" title="${escape(self?'你':name)}">${escape(self?'你':name)}</strong>${!self&&role?`<span class="author-role">${role}</span>`:''}<span class="author-meta"><time>${when}</time>${status?`<span class="request-status ${status==='已验收'?'accepted':''}">${status}</span>`:''}</span></div>`;
}
function replyEntry(reply) {
  return `<div class="thread-reply" data-review-id="team-reply-${reply.id}">${authorHeader(reply.authorId===state.actor?state.name:reply.author,{id:reply.authorId,when:reply.when||'刚刚',role:reply.authorId==='linzhi'?'发起人':''})}<p class="body">${escape(reply.text)}</p></div>`;
}
function inlineComposer(request=null) {
  const canReopen=request&&canManage(request)&&['review','resolved'].includes(request.status);
  return `<form class="inline-composer ${request?'nested-composer':'group-composer'}" id="inline-comment-form" data-review-id="team-inline-${request?request.id:'element'}">
    <label for="team-reply">${request?`回复 ${escape(authorName(request))}`:'评论这个元素'}</label>
    <textarea id="team-reply" rows="3" required maxlength="2000" placeholder="${request?'写下你的回复…':'描述你希望如何改进…'}">${escape(state.draft)}</textarea>
    ${canReopen?`<label class="reply-change-option"><input id="reply-change" type="checkbox" ${state.replyIntent==='change'?'checked':''}>需要再次修改<span>保存后只重开这条需求</span></label>`:''}
    <div class="row between"><small class="muted">Ctrl / ⌘ + Enter 保存</small><div class="row">${button('取消','cancel-inline','secondary')}<button class="primary" type="submit">${request?'保存回复':'保存评论'}</button></div></div>
  </form>`;
}
function requestCard(r) {
  const own=mine(r), label=r.status==='review'&&!own?'待作者验收':statusName(r);
  return `<article class="thread-card ${own?'mine':''}" data-review-id="team-request-${r.id}" data-request="${r.id}">
    ${authorHeader(r.authorId===state.actor?state.name:r.author,{id:r.authorId,when:'10 分钟前',status:label})}
    <p class="body">${escape(r.text)}</p>
    ${r.result?`<div class="result"><div class="row">${icon('check')}修改结果 · v${websiteDemo?state.revision:'05'}</div>${websiteDemo?`<p>${escape(r.result)}</p>`:escape(r.result)}${r.acceptedBy?`<div class="small" style="margin-top:6px">由 ${escape(r.acceptedBy)}${r.acceptedBy!==r.author?' 代为':''}验收</div>`:''}</div>`:''}
    <div class="request-actions">
      ${state.role!=='guest'?button('回复',`reply:${r.id}`):''}
      ${canManage(r)&&r.status==='pending'?button(own?'编辑':'代为编辑',`edit:${r.id}`):''}
      ${canManage(r)&&r.status==='review'?button(state.role==='owner'?'代为验收':'确认解决',`accept:${r.id}`,'confirm'):''}
      ${canManage(r)&&r.status==='resolved'?button('重新打开',`reopen:${r.id}`):''}
    </div>
    ${state.replies.filter(reply=>reply.requestId===r.id).map(replyEntry).join('')}
    ${state.reply===r.id?inlineComposer(r):''}
  </article>`;
}
function discussion() {
  const active=state.requests.filter(r=>r.status!=='resolved');
  const filters=[['all','进行中',active.length],['mine','我的',active.filter(mine).length],['review','待我验收',active.filter(r=>mine(r)&&r.status==='review').length],['archive','已归档',state.requests.filter(r=>r.status==='resolved').length]];
  const allTargets=[...new Set([...state.requests.map(r=>r.target), ...(websiteDemo&&state.composing?[state.target]:[])])].filter(target=>currentRequests(target).length||(state.composing&&target===state.target));
  const pages=Math.max(1,Math.ceil(allTargets.length/20));state.archivePage=Math.max(1,Math.min(pages,state.archivePage));
  const targets=state.archive?allTargets.slice((state.archivePage-1)*20,state.archivePage*20):allTargets;
  const groups=targets.map(target=>{
    const visible=currentRequests(target), currentGroup=state.requests.filter(r=>r.target===target), selected=target===state.target;
    const suffix=target==='button'?'':'-'+target;const example=archiveExamples[target];const number=websiteDemo?String(allTargets.indexOf(target)+1).padStart(2,'0'):example?.number||(target==='button'?'03':'02');const contextName=example?`${example.stateName} · ${example.device==='desktop'?'桌面':'手机'}`:`默认 · ${state.device==='desktop'?'桌面':'手机'}`;
    return `<section class="expanded-discussion ${selected?'selected':''}" data-discussion-target="${target}" aria-label="元素讨论 ${number}">
      <div class="discussion-context" data-review-id="team-discussion-context${suffix}"><span class="number" title="元素讨论编号，与画布标记对应">${number}</span><div class="grow"><h3 title="${escape(elementLabel(target))}">${escape(elementLabel(target))}</h3><small>${contextName}</small></div></div>
      <div class="discussion-tools" data-review-id="team-discussion-tools${suffix}">${button(`${icon('pin')}定位元素`,`locate:${target}`)}${!websiteDemo&&currentGroup.some(r=>r.result)?button(`${icon('history')}查看原版本`,`original:${target}`):''}</div>
      ${visible.map(requestCard).join('')}
      ${!state.archive&&state.tab==='all'&&target==='button'?replyEntry({id:'owner-note',authorId:'linzhi',author:'林知',when:'8 分钟前',text:'收到，我们会一起处理。修改后各自确认就好。'}):''}
      ${state.replies.filter(reply=>!reply.requestId&&reply.target===target).map(replyEntry).join('')}
      ${state.composing&&selected?inlineComposer():!state.archive&&state.role!=='guest'?button(`${icon('plus')}添加评论`,`new:${target}`,'panel-add',`data-review-id="team-new-request${suffix}"`):''}
    </section>`;
  }).join('');
  return `<aside class="discussion-panel ${state.sheet?'open':''}" aria-label="团队讨论" data-review-id="team-discussions">
    <div class="discussion-head"><div class="row feedback-title-row"><h2>评审反馈 <span class="muted" style="font-weight:400;margin-left:5px">${state.requests.length}</span></h2>${collaborationControls()}${button(icon('close'),'close-sheet','icon-button mobile-only sheet-close','aria-label="收起讨论"')}</div>${state.role==='guest'?button('取名参与评审','name','primary panel-join','data-review-id="join-review"'):''}</div>
    <div class="filters unified-tabs" role="tablist" aria-label="筛选评论" data-review-id="team-comment-tabs">${filters.map(([id,label,count])=>button(`${label}${count?`<b>${count}</b>`:''}`,`filter:${id}`,'',`role="tab" aria-selected="${state.tab===id}"`)).join('')}</div>
    <div class="discussion-content">${groups||`<div class="empty">${state.tab==='review'?'暂时没有需要你验收的评论。':state.tab==='archive'?'这里还没有归档评论。':state.tab==='mine'?'这里还没有你的评论。':'这里还没有进行中的评论。'}</div>`}${state.role==='guest'?'<p class="guest-note">无需注册，取一个名字就能加入讨论。</p>':''}</div>${state.archive&&allTargets.length?`<nav class="archive-pagination" aria-label="归档讨论分页">${button('上一页','archive-page:'+Math.max(1,state.archivePage-1),'secondary',state.archivePage===1?'disabled':'')}<span role="status">第 ${state.archivePage} / ${pages} 页 · ${allTargets.length} 个讨论</span>${button('下一页','archive-page:'+Math.min(pages,state.archivePage+1),'secondary',state.archivePage===pages?'disabled':'')}</nav>`:''}
  </aside>`;
}

function websiteDemoLink() {
  const url = new URL(location.href);
  url.searchParams.set('state', 'guest');
  return url.href;
}
const demoShareLink = () => websiteDemo ? websiteDemoLink() : `https://ruyi.dev.test:34000/?session=${state.rotated?'f62c0861-455f-4d71-a1a1-59e01e3e7c72':'13c06570-cb28-4e17-8da0-52bb6758aa9c'}&hosted=1`;
const repairInstruction = '请检查如意设计 MCP 连接，修复连接异常，并恢复当前项目的同一评审会话。补齐在线评论，保留现有分享链接，不要自动修改设计。';
function shareDialog() {
  if (websiteDemo) return {
    title: '分享评审', description: '每位访客打开链接都会进入自己的演示会话。',
    body: `<label for="shared-link">评审链接</label><div class="share-link"><input id="shared-link" value="${escape(websiteDemoLink())}" readonly>${button('复制链接','copy','primary')}</div>`,
  };
  const owner=state.role==='owner',showMembers=state.modal!=='share';
  return {title:owner?'分享评审':'参与评审的人',description:'邀请大家一起体验设计，让每个想法都有回应。',
    tabs:owner?`<div class="modal-tabs">${button('共享链接','share','',`role="tab" aria-selected="${!showMembers}"`)}${button('参与者','members','',`role="tab" aria-selected="${showMembers}"`)}</div>`:'',
    body:showMembers?`${memberList().map(([id,name,role,cls])=>`<div class="member-row">${avatar(name,cls)}<div class="grow">${escape(name)}${id===state.actor?' <span class="muted">（我）</span>':''}<small>${role}</small></div>${id===state.actor&&state.role==='member'?button('改名','rename-me'):owner&&role!=='发起人'?button('移除',`remove:${id}`):role==='发起人'?'<span class="pill">管理者</span>':''}</div>`).join('')}<p class="help">${owner?'移除会撤销该浏览器身份。持有链接的人仍可能换浏览器重新加入。':'每个人可以编辑自己的评论，验收自己的修改结果。'}</p>`:
      `<label for="shared-link">评审链接</label><div class="share-link"><input id="shared-link" type="text" value="${escape(demoShareLink())}" readonly title="${escape(demoShareLink())}" aria-label="评审链接">${button(`${icon('copy')}复制`,'copy','primary')}</div><p class="help">任何持链接的人都可查看原型，取名后可评论和回复。</p>
      <div class="share-rule"><div class="row between"><h3>由提出者验收</h3><span class="pill green">已启用</span></div><p>每个人分别确认修改结果。你可以代操作，记录中会保留实际操作者。</p></div>
      <div class="share-rule"><div class="row between"><h3>历史版本</h3><span class="small muted">当前版 + 最近 9 版</span></div><p>归档评论随验收版本保留，版本过期后清理对应归档；进行中的需求继续保留。</p>${button('撤销旧邀请，生成新链接','rotate','secondary','style="font-size:11px"')}</div>
      <div class="danger-zone"><span class="muted">结束后将清理远程内容</span>${button('结束分享','end','danger')}</div>`};
}
function createShareDialog() {
  return {title:'创建分享',description:'让团队通过一个链接体验设计、评论并分别验收修改。',body:`
    <div class="create-summary"><img src="${asset('ruyi-mark.svg')}" alt=""><div><strong>当前设计与评审记录</strong><small>将上传到在线评审服务</small></div><span class="pill">v${state.revision}</span></div>
    <div class="share-rule"><h3>谁可以参与</h3><p>任何持链接的人都可查看。取名后可以评论、回复，编辑自己的内容并验收自己的需求。</p></div>
    <div class="share-rule"><div class="row between"><h3>保留历史</h3><span class="small muted">当前版 + 最近 9 版</span></div><p>你可以随时结束分享，远程设计稿和评审记录随后会被清理；本地已同步内容保留。</p></div>
    ${state.createError?'<p class="creation-error" role="alert">创建失败。设计与评论仍保存在本地，请重试。</p>':''}
    ${button(`${state.creating?'<span class="loading-dot" aria-hidden="true"></span>正在创建分享…':state.createError?'重试创建':'创建分享链接'}`,'start-share','primary full',`${state.creating?'disabled':''} data-review-id="team-create-share"`)}
    <p class="bottom-note">创建完成后再将链接发给参与者。</p>`};
}
function memberDialog() {
  const member=memberList().find(([id])=>id===state.memberId)||memberList()[0];
  const [id,name,role,cls]=member;
  return {title:name,description:`${role}${id===state.actor?' · 这是你的当前浏览器身份':''}`,body:`<div class="member-profile">${avatar(name,cls)}<div><strong>${escape(name)}</strong><p>${role}</p></div></div>${id===state.actor&&state.role==='member'?`${button('修改我的名字','rename-me','secondary full')}<p class="help">改名保留当前身份与评论权限；重名不共享权限。</p>`:''}${state.role==='owner'&&id!=='linzhi'?`${button('移除此浏览器身份',`remove:${id}`,'secondary full danger')}<p class="help">历史署名保留。持有邀请链接的人仍可能换浏览器重新加入。</p>`:''}`};
}
function modalBody(){
 if (state.modal === 'demo-project') return {
   title: '让好想法开始生长', description: '给项目起个名字，再邀请伙伴一起向前。',
   body: `<form id="demo-project-form" data-review-id="demo-project-dialog"><label for="demo-project-name">项目名称</label><input id="demo-project-name" required maxlength="80"><div class="row dialog-actions">${button('取消','dismiss','secondary')}<button class="primary" type="submit">创建项目</button></div></form>`,
 };
 if (websiteDemo && state.modal === 'history') return { title: '版本历史', description: '示例包含当前发布版本。', body: '<p>v01 · 发布 Northstar 示例</p>' };
 if(state.modal==='create-share')return createShareDialog();
 if(state.modal==='member')return memberDialog();
 if(state.modal==='name'||state.modal==='identity')return {title:state.modal==='name'?'取个名字，一起评审':'你的评审身份',description:'无需注册，名字会显示在你的评论和需求旁。',body:`<form id="name-form"><label for="reviewer-name">你的名字</label><input type="text" id="reviewer-name" maxlength="24" value="${state.modal==='identity'?escape(state.name):''}" placeholder="例如：小满" required autocomplete="nickname"><p class="help">${websiteDemo?'名字和评审操作只在当前页面保留，刷新后重置。':'身份保存在当前浏览器。名字可以修改，重名不会共享权限。换浏览器后将作为新的参与者。'}</p><button class="primary full" type="submit">${state.modal==='identity'?'保存名字':'加入评审'} ${icon('arrow')}</button><p class="bottom-note">所有人都能查看，你只需验收自己提出的需求。</p></form>`};
 if(['share','members','participants'].includes(state.modal))return shareDialog();
 if(state.modal==='history')return {title:'版本历史',description:'保留最近的设计，回到原版本查看上下文。',body:`${[['05','今天 14:32','调整按钮文案与留白','当前版'],['04','昨天 17:08','完善首页与移动端布局','查看'],['03','11 月 09 日','第一轮团队评审','已过期']].map(([version,time,label,status])=>button(`<div class="grow"><strong>v${version} <span class="muted" style="font-size:10px;font-weight:400">${time}</span></strong><small>${label}</small></div><span class="pill ${version==='05'?'green':''}">${status}</span>`,version==='05'?'latest':version==='03'?'expired':'view-original',`history-item ${version==='03'?'expired':''}`)).join('')}<p class="help">当前版及最近 9 个历史版本在线保留。归档评论随验收版本过期清理，进行中的需求保留。</p>`};
 if(state.modal==='expired')return {title:'这个历史版本已过期',description:'v03 的设计资源已清理，关联该验收版本的归档评论随之清理；进行中的需求仍保留。',body:`<div class="warning-box">原版本暂不可查看。你可以继续阅读尚未归档的讨论，或返回当前版本体验最新设计。</div>${button('返回当前版本','latest','primary full')}`};
 if(state.modal==='end')return {title:'结束这次分享？',description:'分享链接将立即失效，远程设计稿、评论和历史版本随后会被清理。',body:`<div class="warning-box">${state.offline?'本地尚未连接，可能存在还没有同步的评论。建议先恢复同步。':'反馈已同步到本地。结束后，本地已有的设计和评审记录会保留。'}</div><label class="check-label"><input type="checkbox" id="confirm-end" ${state.discarded?'checked':''}>我确认结束分享，并删除远程内容${state.offline?'，包括可能尚未同步的反馈':''}。</label><div class="row">${button('继续评审','dismiss','secondary grow')}${button('结束并清理','confirm-end','danger primary grow',state.discarded?'':'disabled')}</div><p class="bottom-note">仅关闭浏览器不会结束分享。</p>`};
 if(state.modal==='sync-info')return {title:'恢复本地同步',description:'此状态仅发起人可见。在线评论仍然保存，本地 MCP 暂未连接。',body:`<ol class="sync-steps"><li>在当前智能体会话中检查如意设计 MCP 是否已连接。</li><li>把下方说明发给智能体，请它修复连接并恢复同一评审会话。</li><li>恢复后自动补齐在线评论；修改设计仍需要你明确发起。</li></ol><label for="repair-instruction">发送给智能体</label><textarea id="repair-instruction" readonly>${repairInstruction}</textarea><div class="row" style="margin-top:16px">${button('知道了','dismiss','secondary grow')}${button(`${icon('copy')}复制修复说明`,'copy-repair','primary grow')}</div>`};
 if(state.modal==='override')return {title:'代为验收这项需求？',description:'这项需求由其他参与者提出。代为确认后，记录会署名实际操作者。',body:`<div class="warning-box">操作人：${escape(state.name)} · 发起人<br>需求作者：${escape(state.requests.find(r=>r.id===state.pendingId)?.author||'')}</div><div class="row">${button('取消','dismiss','secondary grow')}${button('代为确认解决','confirm-override','primary grow')}</div>`};
 if(state.modal==='request'||state.modal==='edit')return {title:'编辑评论',description:'围绕同一元素补充你的要求，修改后由你验收。',body:`<form id="request-form"><label for="request-text">你希望如何改进？</label><textarea id="request-text" required maxlength="2000" placeholder="清楚描述你期待的结果…">${state.modal==='edit'?escape(state.requests.find(r=>r.id===state.pendingId)?.text||''):''}</textarea><p class="help">${state.modal==='edit'&&state.role==='owner'?'这是发起人代操作，将保留原作者与实际修改人。':'需求会署上你的名字，不会覆盖他人的需求。'}</p><button type="submit" class="primary full">${state.modal==='edit'?'保存修改':'保存需求'}</button></form>`};
 return {title:'设计系统',description:'页面与组件使用同一套玉绿、暖白和方印品牌。',body:`<div class="share-rule"><h3>颜色与基础控件</h3><p>玉绿用于主操作与选中，暖白衬托画布，状态同时使用明确文案。</p></div>${button('回到评审','dismiss','primary full')}`};
}
function renderModal(){root.querySelector('dialog')?.remove();if(state.modal==='sync-info'&&state.role!=='owner')state.modal='';if(!state.modal)return;const data=modalBody();const dialog=document.createElement('dialog');dialog.className='modal';dialog.setAttribute('aria-labelledby','modal-title');dialog.innerHTML=`<div class="modal-top"><div class="grow"><h2 id="modal-title">${data.title}</h2><p>${data.description}</p></div>${button(icon('close'),'dismiss','icon-button','aria-label="关闭弹窗"')}</div>${data.tabs||''}<div class="modal-body">${data.body}</div>`;app.append(dialog);dialog.addEventListener('cancel',event=>{if(state.creating)event.preventDefault();else {state.modal='';state.demoPendingComment=false}});if(inlineDialogs)dialog.show();else dialog.showModal()}
function renderArchivePin(){
  if(initial!=='archive-pagination')return;
  root.querySelectorAll('.artboard .pin').forEach(pin=>pin.remove());
  const example=archiveExamples[state.target],board=root.querySelector('.artboard');if(!example||!board||state.preview)return;
  const target=board.querySelector(example.selector);if(!target||!target.getClientRects().length)return;
  const a=target.getBoundingClientRect(),b=board.getBoundingClientRect(),pin=document.createElement('button');pin.className='pin';pin.type='button';pin.textContent=example.number;pin.dataset.action='focus:'+state.target;pin.setAttribute('aria-label','查看讨论 '+example.number);pin.style.cssText=`position:absolute;left:${a.right-b.left-12}px;top:${a.top-b.top-12}px;right:auto;bottom:auto;z-index:3`;
  board.style.position='relative';board.append(pin);
}
function render(){const previousScroll=root.querySelector('.discussion-content')?.scrollTop||0;if(state.ended){app.innerHTML=`<main class="ended-page"><div class="ended-card" data-review-id="team-share-ended"><img src="${asset('ruyi-mark.svg')}" alt="如意设计"><h1>这次分享已结束</h1><p>设计稿已停止公开，远程评论与历史正在清理。<br>如需继续评审，请联系发起人获取新链接。</p><span class="pill">本地已同步的记录仍然保留</span></div></main>`;return}app.innerHTML=`<div class="workspace">${sidebar()}${canvas()}${discussion()}</div>`+button(`${icon('comment')}讨论`,'open-sheet','primary mobile-only mobile-comments','aria-label="打开讨论面板"');renderModal();const list=root.querySelector('.discussion-content');if(list)list.scrollTop=previousScroll;renderArchivePin()}
function modal(id){state.modal=id;renderModal()}
function accept(id){const r=state.requests.find(r=>r.id===id);if(!r||!canManage(r))return;r.status='resolved';r.acceptedBy=state.name;state.modal='';render();toast('这项需求已确认，其他人的需求保持原状。')}
function editorKey(){return state.reply?'reply:'+state.reply:state.composing?'comment:'+state.target:''}
function rememberDraft(){const key=editorKey();if(key){state.drafts[key]=state.draft;state.draftIntents[key]=state.replyIntent}}
function closeInline(){rememberDraft();state.reply='';state.composing=false;state.draft='';state.replyIntent='discussion'}
function activateEditor(id='') {
  rememberDraft();state.reply=id;state.composing=!id;state.replyIntent='discussion';state.sheet=true;
  const key=id?'reply:'+id:'comment:'+state.target;state.draft=state.drafts[key]||'';state.replyIntent=state.draftIntents[key]||'discussion';render();
  const input=root.getElementById('team-reply');input?.scrollIntoView({block:'nearest'});input?.focus({preventScroll:true});
}
async function copyText(text,kind='链接') {
  try {await navigator.clipboard.writeText(text);toast(`${kind}已复制。`)}
  catch {toast(`暂时无法复制，请选中${kind}后手动复制。`);root.getElementById(kind==='修复说明'?'repair-instruction':'shared-link')?.select()}
}
function beginShare(){if(state.role!=='owner'||state.creating)return;state.creating=true;state.createError=false;renderModal();setTimeout(()=>{state.creating=false;state.shared=true;state.freshShare=true;state.modal='share';render();toast('分享已创建，可以复制链接邀请参与者。')},650)}
app.addEventListener('click',event=>{
  const el=event.target.closest('[data-action]');if(!el)return;
  const action=el.dataset.action,[kind,id]=action.split(':');
  if(kind==='focus'){const targets=[...new Set(listedRequests().map(r=>r.target))];const index=targets.indexOf(id);if(index>=0){state.archivePage=Math.floor(index/20)+1;state.target=id;render();root.querySelector(`[data-discussion-target="${id}"]`)?.scrollIntoView({block:'nearest'})}return}
  if(kind==='archive-page'){closeInline();state.archivePage=Number(id);render();root.querySelector('.discussion-content').scrollTop=0;return}
  if(kind==='page'){rememberDraft();state.page=id;state.sampleState='default';state.nav=false;render();return}
  if(kind==='filter'){closeInline();state.tab=id;state.archive=id==='archive';if(!listedRequests().some(r=>r.target===state.target)&&listedRequests()[0])state.target=listedRequests()[0].target;render();return}
  if(kind==='member'){state.memberId=id;modal('member');return}
  if(kind==='remove'){if(state.role==='owner'&&id!=='linzhi'){state.removedMembers.push(id);state.modal='';render();toast('该浏览器身份已撤销，历史署名保留。')}return}
  if(kind==='reply'){closeInline();state.target=state.requests.find(r=>r.id===id)?.target||state.target;activateEditor(id);return}
  if(kind==='new'){closeInline();state.target=id;state.tab='all';state.archive=false;activateEditor();return}
  if(kind==='locate'){state.target=id;state.original=false;const example=archiveExamples[id];if(example){state.page=example.page;state.device=example.device;state.sampleState=example.sampleState}else {state.sampleState='default';if(websiteDemo)state.page='home'}render();root.querySelector(example?.selector||({button:'[data-review-id="team-sample-cta"]',search:'[data-review-id="demo-project-search"]',grid:'[data-review-id="demo-project-grid"]'})[id]||'[data-review-id="team-sample-title"]')?.scrollIntoView({block:'center'});return}
  if(kind==='original'){state.target=id;state.original=true;render();return}
  if(kind==='edit'){state.pendingId=id;modal('edit');return}
  if(kind==='accept'){const r=state.requests.find(r=>r.id===id);if(state.role==='owner'&&r.authorId!==state.actor){state.pendingId=id;modal('override')}else accept(id);return}
  if(kind==='reopen'){const r=state.requests.find(r=>r.id===id);if(canManage(r)){r.status='pending';render();toast('评论已重新打开，验收历史保留。')}return}
  switch(action){
    case 'name':modal('name');break;
    case 'rename-me':modal('identity');break;
    case 'participants':modal(websiteDemo?'share':state.role==='owner'?'members':'participants');break;
    case 'share':case 'members':if(state.role==='owner')modal(action);break;
    case 'create-share':if(state.role==='owner')modal('create-share');break;
    case 'start-share':beginShare();break;
    case 'history':case 'expired':case 'tokens':case 'components':modal(action);break;
    case 'end':case 'sync-info':if(state.role==='owner')modal(action);break;
    case 'dismiss':if(!state.creating){state.modal='';state.demoPendingComment=false;renderModal()}break;
    case 'confirm-override':accept(state.pendingId);break;
    case 'toggle-preview':togglePreview();break;
    case 'select-search':case 'select-button':case 'select-title':
      if (websiteDemo) {
        if (state.preview) { if (action === 'select-button') modal('demo-project'); break; }
        closeInline();
        state.target = action === 'select-title' ? 'title' : action === 'select-search' ? 'search' : 'button';
        state.tab = 'all'; state.archive = false; state.sheet = true;
        if (state.requests.some(request => request.target === state.target && request.status !== 'resolved')) { render(); break; }
        if (state.role === 'guest') { state.demoPendingComment = true; modal('name'); break; }
        activateEditor(); break;
      }
      if(state.preview){toast('正在体验原型。');break}closeInline();state.target=action==='select-title'?'title':'button';state.tab='all';state.archive=false;activateEditor();break;
    case 'locate-selected':state.original=false;state.sampleState='default';render();root.querySelector(state.target==='button'?'[data-review-id="team-sample-cta"]':'[data-review-id="team-sample-title"]')?.scrollIntoView({block:'center',behavior:'smooth'});toast('已在当前设计中定位。');break;
    case 'original-group':state.original=true;render();break;
    case 'other-discussion':closeInline();state.target=state.target==='button'?'title':'button';render();break;
    case 'open-sheet':state.sheet=true;render();break;
    case 'close-sheet':state.sheet=false;render();break;
    case 'navigation':state.nav=!state.nav;render();break;
    case 'open-review':closeInline();state.tab='review';state.archive=false;state.sheet=true;render();break;
    case 'latest':state.original=false;state.modal='';render();break;
    case 'view-original':state.original=true;state.modal='';render();break;
    case 'new-request':if(state.role==='guest'){modal('name');break}state.tab='all';state.archive=false;activateEditor();break;
    case 'cancel-inline':closeInline();render();break;
    case 'copy':void copyText(demoShareLink());break;
    case 'copy-repair':void copyText(repairInstruction,'修复说明');break;
    case 'rotate':if(state.role==='owner'){state.rotated=true;renderModal();toast('旧邀请已撤销，已加入的参与者保留身份。')}break;
    case 'confirm-end':if(state.discarded&&state.role==='owner'){state.ended=true;state.modal='';render()}break;
  }
});
app.addEventListener('input',event=>{
  if(event.target.id==='team-reply')state.draft=event.target.value;
  if(websiteDemo && event.target.id==='northstar-search') {
    const query = event.target.value.trim().toLowerCase();
    app.querySelectorAll('.northstar-card').forEach(card => {card.hidden=!card.querySelector('h3').textContent.toLowerCase().includes(query)});
  }
});
app.addEventListener('change',event=>{
  if(event.target.id==='device')chooseDevice(event.target.value);
  if(event.target.id==='scene')chooseState(event.target.value);
  if(event.target.id==='reply-change')state.replyIntent=event.target.checked?'change':'discussion';
  if(event.target.id==='confirm-end'){state.discarded=event.target.checked;const b=app.querySelector('[data-action="confirm-end"]');if(b)b.disabled=!state.discarded}
});
app.addEventListener('submit',event=>{
  event.preventDefault();
  if(event.target.id==='inline-comment-form'){
    const text=state.draft.trim();if(!text)return;
    const request=state.requests.find(r=>r.id===state.reply),changed=request&&state.replyIntent==='change'&&canManage(request);
    if(state.reply){state.replies.push({id:newMessageId(),authorId:state.actor,author:state.name,text,target:state.target,requestId:state.reply});if(changed)request.status='pending'}
    else state.requests.push({id:newMessageId(),authorId:state.actor,author:state.name,text,status:'pending',target:state.target,result:''});
    delete state.drafts[editorKey()];state.reply='';state.composing=false;state.draft='';state.replyIntent='discussion';render();toast(changed?'回复已保存，对应需求已回到待处理。':'评论已保存。');
  }
  if(websiteDemo && event.target.id==='demo-project-form'){
    const name = root.getElementById('demo-project-name').value.trim();
    if(!name)return;
    state.demoProjects.unshift({name, detail:'新项目', progress:0});
    state.sampleState='default';state.modal='';render();toast('项目已创建。');
  }
  if(event.target.id==='name-form'){
    const name=root.getElementById('reviewer-name').value.trim();if(!name)return;state.name=name;
    if(state.role==='guest'){state.role='member';state.actor='new-participant'}state.modal='';if(websiteDemo&&state.demoPendingComment){state.demoPendingComment=false;activateEditor();}else render();toast('名字已保存，你可以继续参与评审。');
  }
  if(event.target.id==='request-form'){
    const text=root.getElementById('request-text').value.trim();if(!text)return;const r=state.requests.find(r=>r.id===state.pendingId);
    if(!r||!canManage(r))return;r.text=text;state.modal='';render();toast('修改已保存，原作者保持不变。');
  }
});
app.addEventListener('keydown',event=>{
  if(event.target.id==='team-reply'&&(event.ctrlKey||event.metaKey)&&event.key==='Enter'&&!event.isComposing){event.preventDefault();event.target.form.requestSubmit()}
  if(event.key==='Enter'&&event.target.matches('[data-action="select-title"]'))event.target.click();
});
const stateSchemaVersion=2;
const restorableViewKeys=['archivePage','draftIntents','preview','archive','sampleState','tab','draft','drafts','composing','reply','replyIntent','page','device','sheet','target','original','replies'];
const reviewState={
  exportState:()=>{rememberDraft();return {schemaVersion:stateSchemaVersion,scene:initial,...Object.fromEntries(['actor','role','name','shared','freshShare',...restorableViewKeys].map(key=>[key,state[key]]))}},
  restoreState:s=>{
    if(!s)return;
    const sameScene=s.schemaVersion===stateSchemaVersion&&s.scene===initial;
    for(const key of restorableViewKeys)if(s[key]!==undefined)state[key]=s[key];
    if(sameScene)for(const key of ['actor','role','name','shared','freshShare'])if(s[key]!==undefined)state[key]=s[key];
    // A storyboard scene owns its capabilities. Old captures must never turn
    // the owner-only disconnected scene into a participant scene on refresh.
    if(ownerScenes.includes(initial)){state.role='owner';state.actor='linzhi';state.name='林知'}
    else if(state.role==='owner'){state.role=initial==='guest'||initial==='naming'?'guest':'member';state.actor=state.role==='guest'?'visitor':'xiaoman';state.name='小满'}
    if(state.archive)state.tab='archive';
    state.replies=state.replies.map((r,i)=>({...r,id:r.id||'legacy-'+i,authorId:r.authorId||'legacy:'+i}));
    if(s.draft&&!s.reply&&!s.composing){state.composing=true;state.drafts['comment:'+state.target]=s.draft}
    render();
  }
};
render();
return reviewState;
}
