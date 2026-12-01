import {mountPageNavigation} from '../components/page-navigation.js';
import {samplePages,sampleNavigation} from '../components/ui.js';
import {routedMarkup} from '../components/ui.js';
import {componentExample} from '../components/examples.js';
const names={button:'按钮',comment:'评论卡片',navigation:'页面导航',revision:'修订提示',selector:'设备与状态控件',brand:'品牌标志'};

export function renderShowcase(root, component, state, projectId = "ruyi-navigation-showcase") {
  const title = names[component] || "组件";
  root.innerHTML = routedMarkup(`<main class="showcase"><div class="eyebrow">RUYI DESIGN / 组件</div><h1>${title}</h1><p>共享实现 · ${state} · 由页面直接复用</p><section class="showcase-stage" data-review-id="component-${component}-${state}">${componentExample(component,state)}</section></main>`);
  for (const host of root.querySelectorAll("[data-prototype-page-navigation]")) {
    let selected = state === "selected" ? "story" : "home";
    const options = () => ({
      projectId, pages: samplePages, nodes: sampleNavigation, activePage: selected,
      onSelect: id => { selected = id; nav.update(options()); },
    });
    const nav = mountPageNavigation(host, options());
  }
}
