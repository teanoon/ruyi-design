import {escapeHtml as esc,icon as originalIcon} from '../ui.js';
export {esc};
const paths={grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',key:'M15 3a6 6 0 1 1-3 11L4 22l-3-3 8-8a6 6 0 0 1 6-8Zm1 4h.01',shield:'m12 3 9 4v6c0 5-9 9-9 9S3 18 3 13V7zM8 12l3 3 5-6',users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',search:'M21 21l-5-5M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16',menu:'M4 6h16M4 12h16M4 18h16',settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',logout:'M9 3H3v18h6M14 8l5 4-5 4M8 12h12',copy:'M9 9h12v12H9zM15 9V3H3v12h6',mail:'M3 5h18v14H3ZM3 5l9 8 9-8',folder:'M3 5h6l2 3h10v13H3z',activity:'M2 12h4l3-8 5 16 3-8h5',trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6',lock:'M5 11h14v10H5zM8 11V7a4 4 0 1 1 8 0v4',download:'M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4',filter:'M3 4h18l-7 8v7l-4 2v-9z'};
export const icon=name=>paths[name]?`<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`:originalIcon(name);
export const button=(label,action,variant='secondary',extra='')=>`<button type="button" class="button ${variant}" data-action="${action}" data-review-id="portal-${action.replaceAll(':','-')}" ${extra}>${label}</button>`;
export const link=(label,page,scene='default',cls='',href=`?screen=${page}&state=${scene}`)=>`<a href="${href}" data-go="${page}" data-scene="${scene}" class="${cls}" data-review-id="portal-nav-${page}-${scene}">${label}</a>`;
export const brand=({href='?screen=site-home',image='../assets/ruyi-mark.svg'}={})=>`<a class="brand" href="${href}" data-go="site-home" aria-label="如意设计首页"><img src="${image}" width="36" height="36" alt="如意设计方印"><span>如意设计<small>让想法，如你所愿</small></span></a>`;
export const pill=(label,tone='')=>`<span class="pill ${tone}">${esc(label)}</span>`;
export const alert=(title,description,tone='info')=>`<div class="notice ${tone}" role="${tone==='danger'?'alert':'status'}" data-review-id="portal-notice-${tone}">${icon(tone==='success'?'check':tone==='danger'?'shield':'comment')}<div><strong>${title}</strong>${description?`<p>${description}</p>`:''}</div></div>`;
export const field=(name,label,{type='text',value='',placeholder='',help='',required=true,options,disabled=false,readonly=false}={})=>`<div class="field"><label for="${name}">${label}</label>${options?`<select id="${name}" name="${name}" ${disabled?'disabled':''}>${options.map(o=>`<option>${o}</option>`).join('')}</select>`:`<input id="${name}" name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${required?'required':''} ${disabled?'disabled':''} ${readonly?'readonly aria-readonly="true"':''} ${type==='password'?'autocomplete="current-password"':''}>`}${help?`<small>${help}</small>`:''}</div>`;
export const heading=(eyebrow,title,description,actions='')=>`<div class="page-heading" data-review-id="portal-heading"><div><p class="eyebrow">${eyebrow}</p><h1>${title}</h1><p class="muted">${description}</p></div>${actions?`<div class="heading-actions">${actions}</div>`:''}</div>`;
export const stat=(label,value,detail,tone='')=>`<div class="stat ${tone}"><span>${label}</span><strong>${value}</strong><small>${detail}</small></div>`;
export const empty=(title,text,action='')=>`<div class="empty" data-review-id="portal-empty">${icon('folder')}<h2>${title}</h2><p>${text}</p>${action}</div>`;
export const table=(headers,rows)=>`<div class="table-wrap"><table><thead><tr>${headers.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r,i)=>`<tr data-review-id="portal-row-${i}">${r.map((x,j)=>`<td data-label="${headers[j]}">${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
export const pager=(total='24')=>`<div class="pager"><span>共 ${total} 条 · 每页 10 条</span><div>${button('上一页','page-prev','quiet','disabled')}${pill('1 / 3')}${button('下一页','page-next','quiet')}</div></div>`;
export const search=(placeholder='搜索项目或名称',select='全部状态')=>`<div class="list-toolbar"><label class="search">${icon('search')}<input type="search" id="portal-search" placeholder="${placeholder}" aria-label="${placeholder}"></label>${select===null?'':`<select aria-label="状态筛选" id="portal-filter"><option>${select}</option><option>正常</option><option>已停用</option><option>已结束</option></select>`}</div>`;
export const dialog=(title,description,content,actions,{danger=false,form='',wide=false,closeScene='default'}={})=>`<dialog open data-close-scene="${closeScene}" class="portal-dialog ${wide?'wide':''}" data-review-id="portal-dialog"><div class="dialog-heading"><div><p class="eyebrow">${danger?'请确认操作影响':'如意设计'}</p><h2>${title}</h2><p>${description}</p></div>${button(icon('close'),'close-dialog','icon-button','aria-label="关闭弹窗"')}</div><form data-form="${form}" class="dialog-body">${content}<div class="dialog-actions">${button('取消','close-dialog')}${actions}</div></form></dialog><div class="modal-scrim"></div>`;
export const submit=(text,attrs='')=>`<button type="submit" ${attrs.includes('class=')?'':'class="button primary"'} ${attrs}>${text}</button>`;
export const check=(id,label,help='')=>`<label class="check-line" for="${id}"><input type="checkbox" id="${id}" name="${id}"><span>${label}${help?`<small>${help}</small>`:''}</span></label>`;
export const mockNote=()=>'';
export function consoleShell(model,content){
 const admin=model.page.startsWith('admin-');const nav=admin?[['admin-overview','运营概览','grid'],['admin-accounts','会员账号','users'],['admin-plans','套餐与权益','settings'],['admin-subscriptions','订阅管理','history'],['admin-orders','订单记录','page'],['admin-audit','运营审计','shield']]:[['console-projects','我的项目','grid'],['console-membership','我的会员','shield'],['console-orders','我的订单','page'],['console-keys','API Key','key'],['console-account','账号设置','settings']];
 return renderConsoleFrame({
   admin, brand: brand(), area: admin ? '商业运营' : '个人工作区', role: admin ? '管理员' : '个人',
   navigation: nav.map(([p,n,i])=>link(icon(i)+`<span>${n}</span>`,p,'default',model.page===p||model.page==='console-project'&&p==='console-projects'?'active':'')).join(''),
   guide: link(icon('page')+'<span>使用指南</span>','site-guide'),
   initial: admin?'陈':'林', name: admin?'陈予':'林知', email: admin?'ops@example.test':'linzhi@example.test',
   logout: button(icon('logout'),'logout','icon-button','aria-label="退出登录"'),
   menu: button(icon('menu'),'menu','icon-button menu-toggle','aria-label="打开导航"'),
   breadcrumb: admin?'商业运营':'工作空间', title: nav.find(n=>n[0]===model.page)?.[1]??'项目详情',
   badge: pill(admin?'运营操作将记录审计':model.scene==='unverified'?'邮箱待验证':model.scene==='disabled'?'账号已停用':model.page==='console-membership'&&['active','paid','cancel','cancelled','renew','renewal-failed'].includes(model.scene)?'付费会员':'免费版 · 2 个项目',admin?'sand':'success'),
   footer: admin?'<span>统计更新于 10:32</span>':link('管理会员权益 '+icon('arrow'),'console-membership'),
 }, content);
}
export const publicHeader=(renderLink=link,renderBrand=brand)=>`<header class="site-header">${renderBrand()}<nav aria-label="网站导航">${renderLink('会员套餐','site-pricing')}${renderLink('使用指南','site-guide')}</nav><div>${renderLink('登录','account-login')}${renderLink('开始使用 '+icon('arrow'),'account-register','default','button primary')}</div></header>`;

export function assignReviewIds(root) {
  const seen = new Set();
  for (const node of root.querySelectorAll('[data-review-id]')) {
    const base = node.dataset.reviewId;
    const parent = node.parentElement.closest('[data-review-id]')?.dataset.reviewId;
    let value = seen.has(base) && parent ? base + '-' + parent : base;
    let suffix = 2;
    while (seen.has(value)) value = base + '-' + suffix++;
    node.dataset.reviewId = value;
    seen.add(value);
  }
}

export function renderConsoleFrame(shell, content) {
  return `<div class="console ${shell.admin ? 'admin-console' : ''}">
    <aside class="console-sidebar" aria-label="${shell.area}导航">
      ${shell.brand}
      <div class="workspace-label">${icon(shell.admin ? 'shield' : 'folder')}<span>${shell.area}</span>${pill(shell.role)}</div>
      <nav>${shell.navigation}</nav>
      <div class="sidebar-bottom">
        ${shell.guide}
        <div class="account-summary"><span class="avatar">${esc(shell.initial)}</span><div><strong>${esc(shell.name)}</strong><small>${esc(shell.email)}</small></div>${shell.logout}</div>
      </div>
    </aside>
    <div class="console-main">
      <header class="console-top">
        <div>${shell.menu}<span class="breadcrumb">${shell.breadcrumb} <span>/</span> ${esc(shell.title)}</span></div>
        <div>${shell.badge}<span class="avatar small">${esc(shell.initial)}</span></div>
      </header>
      <main id="main-content" class="content">${content}</main>
      <footer class="console-footer"><span>如意设计 · 想法有回应，修改有结果。</span>${shell.footer}</footer>
    </div>
  </div>`;
}
