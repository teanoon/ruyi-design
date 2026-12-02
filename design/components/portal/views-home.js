import { brand, esc, icon, link, pill, publicHeader } from './ui.js';

export { assignReviewIds } from './ui.js';

// Copyable prompt from the Chinese guide’s “交给 AI” section.
const aiInstallInstructions = `请在本项目中配置 @littlehobby/ruyi-design，让我可以评审一个
关于［描述你的产品、页面或功能］的可交互原型。

1. 安装已发布的 npm 包，并执行 ruyi-design doctor。
   如果没有可用浏览器，协助我在运行 MCP 的环境中安装或配置。
2. 检查当前客户端的 MCP 配置，添加 ruyi_design 连接，保留其他设置。
   如果使用 Codex，同时安装 ruyi-design-review 项目技能。
   如果需要重新连接客户端，说明具体操作，并等待连接可用后继续。
3. 读取 ruyi-design://guides/review、ruyi-design://schemas/manifest
   和 ruyi-design://templates/manifest。优先复用已有设计资产；
   否则根据需求创建 design/manifest.json 和 HTML/CSS/JS 设计稿，
   使用共享组件，并让页面状态可以直接、稳定地进入。
4. 用明确的绝对 projectRoot 和 designRoot 启动评审。
   返回工作区链接后结束本轮。等我主动要求后再处理评论，
   不持续监听，也不自动开始下一轮。`;

export function publicFooter(renderLink = link) {
  return `<footer class="site-footer"><span>如意设计 · 小爱好出品</span><span>${renderLink('使用指南','site-guide')}${renderLink('我的项目','console-projects')}<span>让每个想法，都有回应。</span></span></footer>`;
}

export function websiteChrome(routes, brandImage) {
  const renderLink = (label, page, scene, classes) => link(label, page, scene, classes, routes?.[page]);
  const renderBrand = () => brand({ href: routes?.['site-home'], image: brandImage });
  return {
    link: renderLink,
    brand: renderBrand,
    header: () => publicHeader(renderLink, renderBrand),
    footer: () => publicFooter(renderLink),
  };
}

export function renderHomepage({ routes, brandImage, screenshots, previewHref } = {}) {
  const chrome = websiteChrome(routes, brandImage);
  return `${chrome.header()}${renderHomeContent(chrome.link, screenshots, previewHref)}${chrome.footer()}`;
}

export function setHomepageMemberState(root, signedIn, routes) {
  const actions = root.querySelector('.site-header > div');
  const login = actions.querySelector('[data-go="account-login"]');
  if (login.hidden === signedIn) return;

  login.hidden = signedIn;
  if (signedIn) actions.dataset.reviewId = 'home-member-actions';
  else delete actions.dataset.reviewId;

  const destination = signedIn ? 'console-projects' : 'account-register';
  const href = routes?.[destination] ?? `?screen=${destination}&state=default`;
  const start = actions.querySelector('.primary');
  const primary = root.querySelector('.hero-actions .primary');
  for (const action of [start, primary]) {
    action.href = href;
    action.dataset.go = destination;
  }
  primary.firstChild.textContent = signedIn ? '进入工作区 ' : '创建我的工作区 ';
}

function renderHomeContent(renderLink, screenshots = {
  tokens: '../assets/site-home/workbench-tokens.webp',
  states: '../assets/site-home/workbench-states.webp',
}, previewHref) {
  const previewTextLink = previewHref
    ? `<p class="hero-preview"><a href="${esc(previewHref)}" data-review-id="portal-open-preview">不确定是什么？点击立即体验。</a></p>`
    : '';
  return `<main id="main-content" class="landing">
    <section class="hero" data-review-id="portal-hero">
      <div>
        <p class="hero-kicker">${icon('check')} 为创作者与评审者，留一张共同的桌子</p>
        <h1>想法落在纸上，<br>修改<span> </span><em>如你所愿。</em></h1>
        <p class="hero-description">在本地和 AI 一起打磨设计，<br>用一个链接邀请大家体验。<br>每条意见有回应，每次修改有确认。</p>
        <div class="hero-actions">${renderLink('创建我的工作区 '+icon('arrow'),'account-register','default','button primary large')}${renderLink('查看会员套餐','site-pricing','default','button secondary large')}</div>
        ${previewTextLink}
        <div class="hero-meta"><span>${icon('check')} 评审者无需注册</span><span>${icon('check')} 本地离线，评审继续</span></div>
      </div>
      <div class="hero-art" data-review-id="portal-hero-preview"><div class="hero-disc"></div><div class="hero-grid"></div>
        <div class="mock-window">
          <div class="window-bar"><i class="window-dot"></i><i class="window-dot"></i><i class="window-dot"></i><span>山野拾光 · 设计评审</span></div>
          <div class="mock-body">
            <div class="mock-artboard"><div class="tiny-nav">山野拾光 <span style="float:right">关于 · 到访</span></div><h3>走进山野，<br>慢一点生活。</h3><p>让一段亲近自然的旅程，<br>从一个温柔的想法开始。</p><div class="mini-landscape"></div></div>
            <div class="mock-comments">
              <strong>评审反馈 <span style="float:right;color:#7b9771">3</span></strong><div class="mock-comment"><div class="mock-author"><span class="avatar">满</span><strong>小满</strong></div><p>预约入口可以再明确一点。</p>${pill('已按意见修改','success')}</div><div class="mock-comment"><div class="mock-author"><span class="avatar sand">安</span><strong>以安</strong></div><p>手机端的按钮留白很舒服。</p>${pill('已验收','success')}</div><small style="font-size:7px">每个人，分别确认自己的需求。</small></div>
          </div>
        </div>
        <div class="floating-note">${icon('check')}<div><strong>新的修改已发布</strong><p style="font-size:9px;color:#7a8870">评论同步在本地，大家看到同一个版本。</p></div></div>
      </div>
    </section>
    <section class="workflow-section">
      <div class="section-heading"><div><p class="section-label">从一个想法，到一份共识</p><h2>把精力留给创作，<br>让反馈自然发生。</h2></div><p>设计与代码留在你的电脑。<br>如意托管你选择分享的设计快照和评审。</p></div>
      <div class="workflow-grid">${[['01','在本地，把想法做出来','和智能体讨论、编辑、验证，保持你熟悉的创作方式。'],['02','发出链接，听听大家的想法','评审者取个名字就能加入。同一处设计，保留每个人独立的需求。'],['03','逐项修改，也逐项确认','你明确提出更新后，智能体修改并发布；提出者体验并确认自己的需求。']].map(([n,t,d])=>`<div class="workflow-step" data-review-id="portal-flow-${n}"><span>${n}</span><h3>${t}</h3><p>${d}</p></div>`).join('')}</div>
    </section>
    ${homeFeatures(screenshots)}
  </main>`;
}

function homeFeatures(screenshots) {
  return `<section class="home-details" aria-labelledby="home-details-title">
    <h2 id="home-details-title" data-review-id="home-product-details">如意设计怎么用</h2>

    <article class="home-detail" data-review-id="home-design-system">
      <div class="home-detail-copy">
        <h3>从你的设计系统开始</h3>
        <p>用设计令牌统一颜色、字号、间距和圆角，把按钮、输入框等元素做成共享组件。同一个组件可以复用在不同页面，设计规则也能随项目一起维护。</p>
      </div>
      ${screenshot(screenshots.tokens, 'Northstar 案例的设计令牌视图，左侧是页面与组件导航，右侧是颜色令牌及其取值。', 'Northstar 案例 · 设计令牌与共享组件', 1180, 727)}
    </article>

    <article class="home-detail" data-review-id="home-page-state-device">
      <div class="home-detail-copy">
        <h3>按页面组织，切换状态和设备</h3>
        <p>用页面树整理设计流程，为同一个页面保留默认、加载、失败等状态。切换桌面和手机即可预览对应画面，评审意见也会定位到具体页面、状态和设备。</p>
      </div>
      ${screenshot(screenshots.states, 'Northstar 案例的工作台选中了「空数据」状态和 Mobile 设备，画布显示尚无项目的页面。', 'Northstar 案例 · 工作台 · 空数据 · 手机', 1180, 850)}
    </article>

    <article class="home-detail" data-review-id="home-mcp">
      <div class="home-detail-copy">
        <h3>让你的智能体通过 MCP 使用</h3>
        <p>在支持 MCP 的客户端连接如意设计。你的智能体可以打开项目、读取评审上下文，按你的指示修改原型，再验证并发布版本供团队确认。</p>
      </div>
      <div class="home-ai-guide" data-review-id="home-ai-install-instructions">
        <h4>交给 AI · 安装说明</h4>
        <p>复制下面的说明到你的 AI 编程客户端，并替换方括号里的设计需求。</p>
        <pre>${esc(aiInstallInstructions)}</pre>
      </div>
    </article>
  </section>`;
}

function screenshot(url, alt, caption, width, height) {
  return `<figure class="home-detail-figure">
    <img src="${esc(url)}" alt="${alt}" width="${width}" height="${height}" loading="lazy" decoding="async">
    <figcaption>${caption}</figcaption>
  </figure>`;
}
