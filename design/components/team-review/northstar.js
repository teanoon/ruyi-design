import { escapeHtml } from '../ui.js';

export const northstarPages = [
  { id: 'home', name: '工作台', states: [
    { id: 'default', name: '有内容', devices: ['desktop', 'mobile'] },
    { id: 'empty', name: '空数据', devices: ['desktop', 'mobile'] },
  ] },
  ...[['login', '登录'], ['project', '项目详情'], ['settings', '设置']].map(([id, name]) => ({
    id, name, states: [{ id: 'default', name: '默认', devices: ['desktop', 'mobile'] }],
  })),
];

export const northstarProjects = [
  { name: '官网体验升级', detail: '优化产品网站与首次使用体验', progress: 70 },
  { name: '品牌视觉手册', detail: '梳理团队品牌资产和组件规范', progress: 40 },
  { name: '产品发布计划', detail: '准备发布材料并确认上线步骤', progress: 100 },
];

export function renderNorthstar(state) {
  const heading = northstarPages.find(page => page.id === state.page).name;
  const select = state.preview ? '' : 'data-action="select-title" tabindex="0"';
  return `<section class="artboard northstar-board" data-device="${state.device}" data-review-id="team-design-canvas">
    <header class="northstar-nav"><strong>Northstar</strong><span>团队工作区</span></header>
    <div class="northstar-content">
      <div class="northstar-heading"><div><span class="northstar-kicker">MAKE ROOM FOR GOOD WORK</span><h2 ${select} data-review-id="team-sample-title">${heading}</h2></div>
      ${state.page === 'home' ? '<button class="northstar-primary" data-action="select-button" data-review-id="team-sample-cta">新建项目</button>' : ''}</div>
      ${state.page === 'home' ? workbench(state) : `<p>${state.page === 'login' ? '欢迎回到 Northstar。' : state.page === 'project' ? '查看项目进度与任务。' : '管理你的团队协作偏好。'}</p>`}
    </div>
  </section>`;
}

function workbench(state) {
  const empty = state.sampleState === 'empty';
  return `<div class="northstar-stats">${[['全部项目', empty ? 0 : state.demoProjects.length], ['待完成的任务', empty ? 0 : 8], ['团队协作成员', 4]].map(([label, value]) => `<div><span>${label}</span><strong>${value}</strong></div>`).join('')}</div>
  <div class="northstar-tools"><strong>全部项目</strong><label class="northstar-search"><input type="search" id="northstar-search" aria-label="搜索项目" placeholder="搜索项目" data-review-id="demo-project-search" ${state.preview ? '' : 'readonly data-action="select-search"'}></label></div>
  <div class="northstar-projects" data-review-id="demo-project-grid">${empty ? '<p>还没有项目，好想法正等着开始。</p>' : state.demoProjects.map(project => `<article class="northstar-card"><h3>${escapeHtml(project.name)}</h3><p>${escapeHtml(project.detail)}</p><progress max="100" value="${project.progress}" aria-label="项目进度"></progress><span>${project.progress}%</span></article>`).join('')}</div>`;
}
