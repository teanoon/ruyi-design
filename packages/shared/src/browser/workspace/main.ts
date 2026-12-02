import { mountPageNavigation } from '../../../../../design/components/page-navigation.js';
import '../../../../../design/components/page-navigation.css';
import { adjacent, bindShortcuts, isShortcutAction, type ShortcutAction } from "../../contracts/shortcuts.js";
import { commentActions, commentFacts, findElementComment, sameCommentElement } from "../../contracts/comment-actions.js";
import type { Comment } from "../../contracts/feedback.js";
import { BRAND } from "../../contracts/brand.js";
import "../styles/workspace.css";
import "../styles/team-workspace.css";
import { renderTeamComments, followArchiveSelection, type CardAction } from "./team-comments.js";
import { icon } from "./icons.js";
import { renderCollaboration, showSynchronizationHelp } from "./collaboration.js";
import { hostedDialog, browserCredential, dialogShell } from "./hosted.js";
import "../../../../../design/components/connection-status.css";
import { isBridgeMessage, type BridgeMessage, type StateRequest } from "../../contracts/bridge.js";
import { previewHtmlCacheParam, routedUrl } from "../../contracts/urls.js";
import { createWebsiteDemo } from "./website-demo.js";
import { browserUuid } from "../uuid.js";
import { workspaceAssetPath, workspacePath } from "./base.js";
import {
  combinations,
  componentOverviews,
  type Entry,
  type Manifest,
  type Target,
} from "../../contracts/catalog.js";

const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const demoId = document.querySelector<HTMLMetaElement>('meta[name="ruyi-website-demo"]')?.content;
const websiteDemo = !!demoId;
const demo = websiteDemo ? createWebsiteDemo(async () => {
  const response = await fetch(workspaceAssetPath("/api/preview/context"), { credentials: "omit" });
  if (!response.ok) throw new Error("无法加载示例评审。");
  return response.json();
}) : undefined;
const session = demoId ?? params.get("session") ?? "";
const hostedWorkspace = websiteDemo || params.get("hosted") === "1";
const identityKey = `ruyi-hosted:${session}:identity`;
const invitationKey = `ruyi-hosted:${session}:invitation`;
const gatewayPort = params.get("port");
function apiUrl(route: string) {
  const base = new URL(workspaceAssetPath("/"), location.origin);
  if (gatewayPort) base.searchParams.set("port", gatewayPort);
  return routedUrl(base.href, `api/sessions/${session}/${route}`).href;
}
const suppliedInvitation = websiteDemo ? null : new URLSearchParams(location.hash.slice(1)).get("invitation");
let token = websiteDemo ? "" : new URLSearchParams(location.hash.slice(1)).get("token") ?? "";
const tokenKey = `${BRAND.tokenNamespace}:${session}:token`;
try {
  if (token) sessionStorage.setItem(tokenKey, token);
  else if (!websiteDemo) {
    token = sessionStorage.getItem(tokenKey) ?? sessionStorage.getItem(`ruyi-uxai:${session}:token`) ?? sessionStorage.getItem(`uxai-review:${session}:token`) ?? "";
    if (token) sessionStorage.setItem(tokenKey, token);
  }
} catch {
  // Browsers may disable storage. Keep a supplied token in the URL so reload works.
}
if (token) {
  try {
    if (sessionStorage.getItem(tokenKey) === token)
      history.replaceState(null, "", location.pathname + location.search);
  } catch { /* Keep the fragment when storage is unavailable. */ }
}
if (hostedWorkspace && !websiteDemo && !token) {
  try { token = localStorage.getItem(identityKey) ?? localStorage.getItem(invitationKey) ?? ""; } catch { /* The error below explains missing access. */ }
}
let accountCsrf: string | undefined;
let context: any;
let historicalRevision: any;
let originalCommentId: string | undefined = params.get("comment") ?? undefined;
const displayedRevision = () => historicalRevision ?? context.revision;
let selection: Target | undefined;
let editing: string | undefined;
let editingVersion: number | undefined;
let replyIntent = "discussion";
let hostedFilter = "all";
let selectedDiscussionId: string | undefined;
const replyDrafts = new Map<string, { text: string; change: boolean }>();
function rememberReply() {
  if (context && editing?.startsWith("reply:") && !el("composer").hidden)
    replyDrafts.set(editing.slice(6), { text: el<HTMLTextAreaElement>("comment-text").value, change: el<HTMLInputElement>("reply-change").checked });
}
let composerGeneration = 0;
let saveOperation: { payload: string; id: string } | undefined;
let activeCommentId: string | undefined;
let mode = "element";
let composerBeforePreview = false;
let cursor = 0;
let connected = false;
let accessStopped = false;
let eventController: AbortController | undefined;
type View = {
  kind: "page" | "component" | "tokens";
  id: string;
  state?: string;
  device: string;
};
let view: View = {
  kind: (params.get("kind") as View["kind"]) ?? "page",
  id: params.get("id") ?? "",
  state: params.get("state") ?? undefined,
  device: params.get("device") ?? "",
};
type Frame = {
  element: HTMLIFrameElement;
  label: Text;
  target: Target;
  exampleIds?: ReadonlySet<string>;
  entry: Entry;
  ready: boolean;
  documentId?: string;
  stateDocument?: string;
  stateRequest?: string;
  height: number;
  resize?: () => void;
  restore?: any;
  capture?: (value: any) => void;
  locate?: any;
  shortcutIds?: Set<string>;
};
const frames = new Map<string, Frame>();
type PendingState = {
  id: string;
  frame: Frame;
  next: View;
  timer: ReturnType<typeof setTimeout>;
};
let pendingState: PendingState | undefined;
let navigation = 0;
let locateTimer: ReturnType<typeof setTimeout> | undefined;
function notice(text: string, tone: "info" | "error" | "warning" = "info") {
  const node = el("notice");
  node.textContent = text;
  node.dataset.tone = tone;
  node.setAttribute("role", tone === "error" ? "alert" : "status");
}
async function api(route: string, body?: unknown, method?: string, operationId?: string) {
  if (demo) return demo.api(route, body, method);
  const r = await fetch(apiUrl(route), {
    method: method ?? (body ? "POST" : "GET"),
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(operationId ? { "Idempotency-Key": operationId } : {}),
      ...(accountCsrf ? { "X-Ruyi-CSRF": accountCsrf } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json();
  if (hostedWorkspace && (data.error?.code === "share_closed" || r.status === 401)) stopHostedView(r.status === 410 ? "分享已结束，远程数据正在清理。" : "访问权限已失效或被撤销。");
  if (!r.ok) throw Object.assign(new Error(data.error?.message ?? r.statusText), { code: data.error?.code, details: data.error?.details });
  return data;
}
async function hostedCommand(action: string, fields: object = {}) {
  if (demo) return demo.command(action, fields);
  if (!hostedWorkspace) return api("hosted/commands", { action, fields });
  const response = await fetch(workspacePath(`/api/shares/${session}/commands`), { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(accountCsrf ? { "X-Ruyi-CSRF": accountCsrf } : {}) }, body: JSON.stringify({ protocolVersion: 1, shareId: session, operationId: browserUuid(), action, ...fields }) });
  const data = await response.json(); if (!response.ok) throw new Error(data.error?.message ?? "操作失败，请重试。");
  return data;
}
async function ensureParticipant() {
  if (!hostedWorkspace || context.hosted.actor.id !== "visitor") return true;
  return hostedDialog({ title: "取个名字，一起评审", label: "你的名字", description: "无需注册，名字会显示在你的评论和需求旁。", submit: "加入评审", hideCancel: true, dialogClass: "naming-dialog", placeholder: "例如：小满", inputHelp: demo ? "名字和评审操作只在当前页面保留，刷新后重置。" : "身份保存在当前浏览器。名字可以修改，重名不会共享权限。换浏览器或清除数据后，将作为新的参与者，无法自动编辑原来的评论。", footnote: "所有人都能查看，你只需验收自己提出的需求。", onSubmit: async name => {
    if (demo) { demo.join(name); await refresh(); return; }
    const credential = browserCredential();
    const response = await fetch(workspacePath(`/api/shares/${session}/join`), { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ protocolVersion: 1, name, credential }) });
    const data = await response.json(); if (!response.ok) throw new Error(data.error?.message ?? "未能保存身份，请重试。");
    try { localStorage.setItem(identityKey, credential); }
    catch { throw new Error("浏览器无法保存匿名身份，请允许本站存储后重试。"); }
    token = credential; await refresh();
    try { sessionStorage.setItem(tokenKey, credential); } catch { /* Persistent identity still works. */ }
  } });
}
function renderSharing() {
  renderCollaboration(el("sharing-controls"), {
    context, hostedWorkspace, ensureParticipant, hostedCommand, api, refresh, notice, stopHostedView,
    demoLink: demo && new URL(workspacePath("/preview/"), location.origin).href,
    invitation: () => { try { return localStorage.getItem(invitationKey) ?? ""; } catch { return ""; } },
    saveInvitation: credential => { try { localStorage.setItem(invitationKey, credential); } catch { /* Link remains available in the dialog. */ } },
  });
}
const button = (
  text: string,
  fn: () => unknown | Promise<unknown>,
  className = "",
) => {
  const b = document.createElement("button");
  b.textContent = text;
  b.className = className;
  b.onclick = () => {
    Promise.resolve(fn()).catch((e) => notice(e.message, "error"));
  };
  return b;
};
function message(frame: Frame, type: BridgeMessage["type"], payload?: any) {
  frame.element.contentWindow?.postMessage(
    {
      version: 1,
      channel: BRAND.bridgeChannel,
      frameId: frame.element.name,
      type,
      payload,
    },
    context.previewSandboxed ? "*" : new URL(context.previewBase).origin,
  );
}
function cancelStateSwitch() {
  const pending = pendingState;
  clearTimeout(pending?.timer);
  pendingState = undefined;
  return pending;
}
function writeViewUrl(replace = false) {
  const q = new URLSearchParams({
    ...(!websiteDemo && { session }),
    kind: view.kind,
    id: view.id,
    device: view.device,
    ...(view.state ? { state: view.state } : {}),
  });
  if (gatewayPort) q.set("port", gatewayPort);
  if (hostedWorkspace && !websiteDemo) {
    q.set("hosted", "1");
    if (params.get("site") === "membership") q.set("site", "membership");
  }
  if (historicalRevision) {
    q.set("revision", historicalRevision.id);
    if (originalCommentId) q.set("comment", originalCommentId);
  }
  const url = `?${q}${websiteDemo ? "" : location.hash}`;
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
}
function choose(next: View, reveal = false, existingFrame?: Frame) {
  navigation++;
  cancelStateSwitch();
  clearTimeout(locateTimer);
  const m = displayedRevision().manifest as Manifest;
  if (next.kind === "component") {
    const available = m.devices.filter(d => m.components.find(c => c.id === next.id)?.examples.some(e => e.entries[d.id]));
    if (!available.some(d => d.id === next.device) && available.length) next = { ...next, device: available[0].id };
  }
  view = next;
  document.querySelector(".navigation")?.classList.remove("mobile-open");
  writeViewUrl();
  renderNav(reveal);
  renderCanvas(undefined, existingFrame);
}
let pageNavigation: ReturnType<typeof mountPageNavigation>;
const pageNavigationHost = document.createElement("div");
function renderNav(reveal = false) {
  const m = displayedRevision().manifest as Manifest;
  const nav = el("navigation");
  const navFocus = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.navFocus : undefined;
  nav.replaceChildren();
  const label = (text: string) => {
    const p = document.createElement("div");
    p.className = "nav-section";
    p.textContent = text;
    nav.append(p);
  };
  nav.append(pageNavigationHost);
  const navigationOptions = {
    projectId: m.id, pages: m.pages, nodes: m.pageNavigation,
    activePage: view.kind === "page" ? view.id : undefined,
    onSelect: (id: string) => {
      const page = m.pages.find(p => p.id === id)!;
      const state = page.states.find(s => s.entries[view.device]) ?? page.states[0];
      choose({kind: "page", id, state: state.id,
        device: state.entries[view.device] ? view.device : Object.keys(state.entries)[0]});
    },
  };
  if (pageNavigation) pageNavigation.update(navigationOptions, reveal);
  else pageNavigation = mountPageNavigation(pageNavigationHost, navigationOptions);
  label("设计系统");
  nav.append(
    button(
      "设计令牌",
      () => choose({ kind: "tokens", id: "tokens", device: view.device }),
      view.kind === "tokens" ? "nav-item active" : "nav-item",
    ),
  );
  for (const c of m.components)
    nav.append(
      button(
        c.name,
        () => choose({ kind: "component", id: c.id, device: view.device }),
        view.kind === "component" && view.id === c.id
          ? "nav-item active"
          : "nav-item",
      ),
    );
  for (const item of nav.querySelectorAll(":scope > button")) {
    if (item.classList.contains("active")) item.setAttribute("aria-current", "page");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("nav-icon"); svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor"); svg.setAttribute("stroke-width", "1.6"); svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", item.textContent === "设计令牌" ? "M12 5v14M5 12h14" : "M5 3h10l4 4v14H5ZM14 3v5h5M8 12h8M8 16h6");
    svg.append(path); item.prepend(svg);
  }
  if (navFocus) [...pageNavigationHost.querySelectorAll<HTMLElement>("[data-nav-focus]")]
    .find(n => n.dataset.navFocus === navFocus && !n.closest("[hidden]"))?.focus({preventScroll: true});

}
function previewUrl(entry: Entry, revisionId: string) {
  const url = routedUrl(context.previewBase, `r/${revisionId}/${entry.path}`);
  for (const [name, value] of Object.entries(entry.query ?? {}))
    url.searchParams.set(name, value);
  if (context.previewHtmlCacheScope && !url.searchParams.has(previewHtmlCacheParam))
    url.searchParams.set(previewHtmlCacheParam, context.previewHtmlCacheScope);
  url.hash = entry.hash ?? "";
  return url;
}
function frameKey(target: Target) {
  return JSON.stringify([target.kind, target.objectId, target.deviceId, target.stateId, target.exampleId]);
}
function frameRestore(restores: Map<string, any>, target: Target, exampleIds?: string[]) {
  const previous = restores.get(frameKey(target));
  if (previous) return previous;
  if (exampleIds) {
    const examples = exampleIds.flatMap(id => {
      const captured = restores.get(frameKey({ ...target, exampleId: id }));
      return captured ? [{ id, fields: captured.fields, custom: captured.custom, failed: captured.failed }] : [];
    });
    if (examples.length) return { examples };
  } else if (target.exampleId) {
    const overview = restores.get(frameKey({ ...target, exampleId: undefined }));
    return overview?.examples?.find((example: { id: string }) => example.id === target.exampleId);
  }
}
function frameCard(entry: Entry, target: Target, name: string, restore?: any, exampleIds?: string[]) {
  const device = (displayedRevision().manifest as Manifest).devices.find(
    (d) => d.id === target.deviceId,
  )!;
  const card = document.createElement("section");
  card.className = "preview-card";
  card.style.maxWidth = device.width + 2 + "px";
  card.style.marginInline = "auto";
  const heading = document.createElement("div");
  heading.className = "card-heading";
  const label = document.createTextNode(name);
  heading.append(label);
  const dims = document.createElement("span");
  dims.textContent = target.kind === "component" ? `${device.width}px 宽 · 高度自适应` : `${device.width} × ${device.height}`;
  heading.append(dims);
  card.append(heading);
  const fit = document.createElement("div");
  fit.className = "frame-fit";
  const iframe = document.createElement("iframe");
  iframe.title = name;
  iframe.name = browserUuid();
  iframe.width = String(device.width);
  iframe.height = String(device.height);
  iframe.style.width = device.width + "px";
  iframe.style.height = device.height + "px";
  iframe.setAttribute(
    "sandbox",
    context.previewSandboxed
      ? "allow-scripts allow-forms allow-modals"
      : "allow-scripts allow-same-origin allow-forms allow-modals",
  );
  iframe.src = previewUrl(entry, target.revisionId).href;
  frames.set(iframe.name, {
    element: iframe,
    label,
    target,
    exampleIds: exampleIds && new Set(exampleIds),
    entry,
    ready: false,
    height: device.height,
    restore,
  });
  fit.append(iframe);
  card.append(fit);
  el("canvas").append(card);
  const resize = () => {
    if (!fit.isConnected) return;
    const scale = Math.min(1, fit.clientWidth / device.width);
    iframe.style.transform = `scale(${scale})`;
    fit.style.height = (frames.get(iframe.name)?.height ?? device.height) * scale + "px";
  };
  frames.get(iframe.name)!.resize = resize;
  new ResizeObserver(resize).observe(fit);
}
function renderCanvas(restores = new Map<string, any>(), existingFrame?: Frame) {
  if (historicalRevision && mode === "experience") {
    mode = "element";
    if (composerBeforePreview) el("composer").hidden = false;
    placeComposer();
  }
  clearTimeout(locateTimer);
  el("history-banner").hidden = !historicalRevision;
  el("history-version").textContent = historicalRevision ? `正在查看${originalCommentId ? "评论原版本" : "历史版本"} · 只读 · ${versionName(historicalRevision.id)}` : "";
  renderVersion();
  const previewButton = el<HTMLButtonElement>("preview-toggle");
  previewButton.disabled = !!historicalRevision;
  el("preview-key").hidden = !!historicalRevision;
  if (historicalRevision) previewButton.removeAttribute("aria-keyshortcuts");
  else previewButton.setAttribute("aria-keyshortcuts", "C");
  renderMode();
  if (!existingFrame) {
    frames.clear();
    el("canvas").replaceChildren();
  }
  const m = displayedRevision().manifest as Manifest;
  const states = el<HTMLSelectElement>("state");
  const page = m.pages.find((p) => p.id === view.id);
  el("state-control").hidden = view.kind !== "page";
  states.replaceChildren(...(view.kind === "page" ? page?.states ?? [] : [])
    .map((s) => new Option(s.name, s.id)));
  states.value = view.state ?? "";
  const available = view.kind === "page"
    ? Object.keys(page?.states.find((s) => s.id === view.state)?.entries ?? {})
    : view.kind === "component"
      ? [...new Set(m.components.find((c) => c.id === view.id)?.examples.flatMap((e) => Object.keys(e.entries)) ?? [])]
      : m.devices.map((d) => d.id);
  if (!available.includes(view.device)) view.device = available[0] ?? m.devices[0].id;
  const devices = el<HTMLSelectElement>("device");
  devices.replaceChildren(...m.devices.filter((d) => available.includes(d.id)).map((d) => new Option(d.name, d.id)));
  devices.value = view.device;
  devices.disabled = view.kind === "tokens";
  el("device-key").hidden = devices.disabled;
  if (devices.disabled) devices.removeAttribute("aria-keyshortcuts");
  else devices.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight");
  if (!context.hosted) el("eyebrow").textContent = view.kind === "page" ? "页面设计" : "设计系统";
  if (view.kind === "tokens") {
    el("title").textContent = "设计令牌";
    const grid = document.createElement("div");
    grid.className = "token-grid";
    let currentGroup = "";
    for (const t of m.tokens) {
      if (t.group !== currentGroup) {
        const label = document.createElement("h2");
        label.className = "token-group";
        label.textContent = t.group;
        grid.append(label);
        currentGroup = t.group;
      }
      const card = document.createElement("article");
      card.className = "token-card";
      const sample = document.createElement("div");
      sample.className = "token-sample";
      if (t.type === "color") sample.style.background = t.value;
      else {
        sample.textContent =
          t.type === "typography"
            ? "Aa 字体样例"
            : t.type === "spacing"
              ? ""
              : "间距与形状";
        if (t.type === "typography") sample.style.fontSize = t.value;
        if (t.type === "spacing") {
          const bar = document.createElement("div");
          bar.style.cssText = `height:48px;background:var(--brand)`;
          bar.style.width = t.value;
          sample.append(bar);
        }
        if (t.type === "radius") sample.style.borderRadius = t.value;
        if (t.type === "shadow") sample.style.boxShadow = t.value;
      }
      const title = document.createElement("h2");
      title.textContent = t.name;
      const value = document.createElement("code");
      value.textContent = `${t.cssVariable ?? t.id}: ${t.value}`;
      const desc = document.createElement("p");
      desc.textContent = t.description;
      card.append(sample, title, value, desc);
      const comment = button(
          "评论此令牌",
          async () => {
            if (!await ensureParticipant()) return;
            compose({
              kind: "token",
              objectId: t.id,
              revisionId: displayedRevision().id,
            });
          },
          "secondary",
      );
      comment.disabled = !!historicalRevision;
      card.append(comment);
      grid.append(card);
    }
    el("canvas").append(grid);
    return;
  }
  const all = combinations(m).filter(
    (c) =>
      c.kind === view.kind &&
      c.objectId === view.id &&
      c.deviceId === view.device &&
      (c.kind === "component" || c.stateId === view.state),
  );
  const title = el("title");
  if (view.kind === "page") {
    title.textContent = m.pages.find(p => p.id === view.id)?.name ?? "页面";
    const stateTitle = document.createElement("span"); stateTitle.className = "state-title";
    stateTitle.textContent = " / " + (page?.states.find(s => s.id === view.state)?.name ?? "状态"); title.append(stateTitle);
  } else title.textContent = m.components.find(c => c.id === view.id)?.name ?? "组件";
  if (!all.length) {
    el("canvas").textContent =
      "该组合不可用，请选择其他状态或设备。";
    return;
  }
  if (view.kind === "component") {
    const overview = componentOverviews(m).find(c => c.objectId === view.id && c.deviceId === view.device);
    if (overview) {
      const target = { kind: "component", objectId: overview.objectId,
        deviceId: overview.deviceId, revisionId: displayedRevision().id } as const;
      frameCard(overview.entry, target, overview.name, frameRestore(restores, target, overview.exampleIds), overview.exampleIds);
      return;
    }
  }
  for (const c of all) {
    const target = { ...c, revisionId: displayedRevision().id };
    if (existingFrame) {
      existingFrame.target = target;
      existingFrame.entry = c.entry;
      existingFrame.label.data = c.name;
      existingFrame.element.title = c.name;
      message(existingFrame, "shortcuts", availableShortcuts());
    } else frameCard(c.entry, target, c.name, frameRestore(restores, target));
  }
}
function discussionId(comment: any): string {
  if (context.hosted) return comment.discussionId ?? comment.id;
  // Group legacy local records visually; their record IDs and histories remain independent.
  return context.comments.find((other: Comment) => sameCommentElement(other.target, comment.target))?.id ?? comment.id;
}
function placeComposer() {
  const composer = el("composer");
  composer.dataset.mode = editing?.startsWith("reply:") ? "reply" : editing ? "edit" : "new";
  for (const card of document.querySelectorAll<HTMLElement>("#comments .comment-card")) { card.classList.remove("editing"); card.classList.toggle("selected", card.dataset.commentId === activeCommentId); }
  const id = editing?.replace(/^reply:/, "");
  const card = [...document.querySelectorAll<HTMLElement>("#comments .comment-card")].find(c => c.dataset.commentId === id);
  if (card && !composer.hidden) {
    card.classList.add("editing");
    if (editing?.startsWith("reply:")) card.append(composer);
    else card.querySelector(".comment-actions")!.before(composer);
  } else {
    const group = context && selection ? [...document.querySelectorAll<HTMLElement>(".discussion-group")].find(g => g.dataset.discussionId === "new" || context.comments.some((c: any) => discussionId(c) === g.dataset.discussionId && sameCommentElement(c.target, selection!))) : undefined;
    if (group) group.append(composer); else el("comments").before(composer);
  }
  const request = context?.comments.find((c: any) => c.id === editing?.replace(/^reply:/, ""));
  const replying = !!editing?.startsWith("reply:");
  el<HTMLTextAreaElement>("comment-text").placeholder = replying ? "写下你的回复…" : "描述你希望如何改进…";
  el<HTMLButtonElement>("composer").querySelector<HTMLButtonElement>('button[type="submit"]')!.textContent = editing?.startsWith("reply:") ? "保存回复" : "保存评论";
  el("composer-label").textContent = editing?.startsWith("reply:") ? `回复 ${request?.authorName ?? (context?.hosted ? "评论" : "你")}` : editing ? "编辑评论" : "评论这个元素";
  el("reply-change-label").hidden = !context?.hosted || !editing?.startsWith("reply:") || !request || !(context.hosted.actor.role === "owner" || request.authorId === context.hosted.actor.id) || !request.results?.length;
}
function commentNotice(message: string, tone: "info" | "warning" | "error" = "info", action?: HTMLButtonElement) {
  const host = el("comment-notice");
  const status = host.querySelector("span")!;
  host.querySelector("button")?.remove();
  host.dataset.tone = tone;
  status.setAttribute("role", tone === "error" ? "alert" : "status");
  status.textContent = message;
  if (action) {
    action.type = "button";
    host.append(action);
  }
}
function closeComposer() {
  composerGeneration++;
  editingVersion = undefined;
  saveOperation = undefined;
  el("composer").hidden = true;
  composerBeforePreview = false;
  editing = undefined;
  selection = undefined;
}
function compose(target: Target, comment?: any, replyText?: string) {
  commentNotice("");
  composerGeneration++;
  rememberReply();
  if (!context.hosted) hostedFilter = comment?.status === "resolved" ? "archive" : "all";
  selection = structuredClone(target);
  const selectedComment = comment ?? context.comments.find((c: Comment) => sameCommentElement(c.target, target));
  selectedDiscussionId = selectedComment ? discussionId(selectedComment) : undefined;
  editing = comment && (replyText === undefined ? comment.id : `reply:${comment.id}`);
  editingVersion = comment?.messageVersion;
  saveOperation = undefined;
  replyIntent = "discussion";
  el<HTMLInputElement>("reply-change").checked = false;
  activeCommentId = comment?.id;
  el("composer").hidden = false;
  if (matchMedia("(max-width:760px)").matches) document.querySelector(".feedback")!.classList.add("mobile-open");
  el("target-label").textContent =
    `${target.kind} / ${target.objectId}${target.stateId ? " / " + target.stateId : ""}${target.exampleId ? " / " + target.exampleId : ""}`;
  el<HTMLTextAreaElement>("comment-text").value = replyText ?? comment?.text ?? "";
  renderComments();
  el("comment-text").focus();
}
function showDiscussion(id: string) {
  hostedFilter = "all";
  activeCommentId = id;
  const comment = visibleComments().find(c => c.id === id);
  if (comment) selectedDiscussionId = discussionId(comment);
  if (matchMedia("(max-width:760px)").matches) document.querySelector(".feedback")!.classList.add("mobile-open");
  renderComments();
  const card = [...document.querySelectorAll<HTMLElement>("#active-comments .comment-card")].find(card => card.dataset.commentId === id);
  card?.scrollIntoView({ block: "nearest" });
  card?.focus({ preventScroll: true });
}
function openConflictingDiscussion(id: string, text?: string, opened?: () => void) {
  return button(text === undefined ? "打开进行中的讨论" : "在已有讨论中补充", async () => {
    try {
      await refresh();
    } catch {
      commentNotice("无法载入进行中的讨论，请重试。", "warning", text === undefined ? openConflictingDiscussion(id) : undefined);
      return;
    }
    const existing = visibleComments().find(c => c.id === id && c.status !== "resolved");
    if (!existing) return commentNotice(text === undefined ? "进行中的讨论已变化。" : "进行中的讨论已变化，当前输入已保留。", "warning");
    if (text !== undefined) compose(existing.target, existing, text);
    else {
      commentNotice("");
      showDiscussion(existing.id);
    }
    opened?.();
  });
}
async function locateComment(comment: any, original = false) {
  const requested = ++navigation;
  const pending = cancelStateSwitch();
  if (pending) el<HTMLSelectElement>("state").value = view.state ?? "";
  const target = comment.target as Target;
  let revision = context.revision;
  try {
    if (original) revision = await api(`revisions/${encodeURIComponent(target.revisionId)}`);
  } catch (error) {
    if (requested !== navigation) return;
    if (pending) renderCanvas();
    if ((error as { code?: string }).code === "revision_expired") {
      await showExpiredRevision();
      return;
    }
    throw error;
  }
  if (requested !== navigation) return;
  const combo = combinations(revision.manifest).find((c) =>
    c.kind === target.kind && c.objectId === target.objectId &&
    c.deviceId === target.deviceId &&
    (c.kind === "page" ? c.stateId === target.stateId : c.exampleId === target.exampleId),
  );
  if (!combo) {
    if (!original) {
      historicalRevision = undefined;
      originalCommentId = undefined;
      choose(latestAvailableView(), true);
    } else if (pending) renderCanvas();
    notice("评论对应的页面、状态或设备已不存在，原版本上下文仍保留。", "warning");
    return;
  }
  historicalRevision = original ? revision : undefined;
  originalCommentId = original ? comment.id : undefined;
  // Reopen the declared entry even if an existing frame navigated elsewhere
  // during preview. Keep the comment's original revision and target immutable.
  choose({ kind: combo.kind, id: combo.objectId, device: combo.deviceId,
    state: combo.kind === "page" ? combo.stateId : undefined }, true);
  const f = [...frames.values()].find(frame => matchesFrameTarget(frame, target));
  if (!f) return;
  const state = target.context?.state as Record<string, unknown> | undefined;
  // Locating scrolls/highlights the target; restoring old input focus can both
  // move the viewport away and violate opaque-frame focus permissions.
  const scope = f.exampleIds ? { exampleId: target.exampleId } : {};
  f.restore = state ? { ...state, focus: undefined, ...scope } : undefined;
  const latestResult = comment.results.at(-1);
  const deletion = !original && latestResult?.action === "modified" && latestResult?.location?.kind === "deleted"
    ? latestResult.location.container : undefined;
  f.locate = { ...(target.context?.anchor as object ?? {}), ...(deletion ? { deletion } : {}), ...scope };
  f.element.scrollIntoView({ block: "center" });
  notice("正在打开评论对应的设计并定位元素…");
  locateTimer = setTimeout(() => notice("设计尚未完成定位，请重试；原评论上下文仍保留。", "warning"), 10000);
}
function locateInFrame(f: Frame) {
  if (!f.locate) return;
  message(f, "locate", f.locate);
  f.locate = undefined;
}
function renderComments() {
  if (!context) return;
  renderUpdateNotice();
  document.body.classList.add('team-workspace');
  const local = !context.hosted;
  // Presentation only: local ownership and storage continue to use the existing local API.
  const discussionContext = local ? {
    ...context, hosted: { actor: { id: 'local', name: '你', role: 'owner' }, members: [] },
    comments: visibleComments().map((c: any) => ({ ...c, discussionId: discussionId(c), authorId: 'local', authorName: '你', thread: c.thread.map((t: any) => ({ ...t, authorId: t.author === 'agent' ? 'agent' : 'local', authorName: t.author === 'agent' ? 'AI' : '你' })) })),
  } : context;
  const composer = el("composer");
  const focused = document.activeElement instanceof HTMLElement && composer.contains(document.activeElement) ? document.activeElement : undefined;
  const commentsScrollTop = el('comments').scrollTop;
  selectedDiscussionId = renderTeamComments({
    context: discussionContext, local, view, filter: hostedFilter, selectedId: selectedDiscussionId, selection: !editing ? selection : undefined, activeCommentId,
    onArchivePageChange: () => { composerGeneration++; rememberReply(); el('composer').hidden = true; editing = undefined; selection = undefined; renderComments(); el('comments').scrollTop = 0; },
    pendingSubmission: local ? pendingBody : undefined,
    pendingAction: local ? id => pendingCardAction(id)?.action : undefined,
    onResubmit: id => {
      const submission = pendingBody(id);
      if (!submission?.failed) return;
      commentChanges.delete(submission);
      commentNotice("");
      if (editing === id) closeComposer();
      addCommentChange(submission);
    },
    button, versionName, locate: (c, original) => locateComment(c, original).catch(e => notice(e.message, 'error')),
    onReply: async c => {
      if (!await ensureParticipant()) return;
      compose(c.target, c, "");
      const draft = replyDrafts.get(c.id);
      if (draft) { el<HTMLTextAreaElement>('comment-text').value = draft.text; el<HTMLInputElement>('reply-change').checked = draft.change; }
      renderComments(); el('comment-text').focus();
    },
    onAdd: async target => { if (await ensureParticipant()) { hostedFilter = 'all'; compose(target); } },
    onEditReply: t => hostedDialog({ title: '编辑回复', label: '回复内容', value: t.text, multiline: true, description: '仅修改这条回复；处理中的固定输入保持不变。', submit: '保存', onSubmit: async text => { await hostedCommand('edit', { messageId: t.id, expectedVersion: t.version, text }); await refresh(); } }),
    onAction: async (c, action) => {
      if (action === 'edit') return compose(c.target, c);
      if (local && (action === 'delete' || action === 'archive' || action === 'resolve' || action === 'reopen')) {
        runCommentAction(c, action);
        return;
      }
      if (local) {
        const writes = [...commentChanges].filter(change => change.id === c.id && !change.acknowledged && !change.failed);
        await Promise.all(writes.map(change => change.task));
      }
      if (action === 'delete') await api(`comments/${c.id}`, undefined, 'DELETE');
      else await api(`comments/${c.id}/review`, { action, ...(!local && action === 'resolve' ? { resultId: c.results.at(-1)?.id } : {}) });
      if (editing?.replace(/^reply:/, '') === c.id) { el('composer').hidden = true; editing = undefined; selection = undefined; }
      if (local && action === 'cancel_reopen') hostedFilter = c.previousDraft?.status === 'resolved' ? 'archive' : 'all';
      await refresh();
    },
  });
  placeComposer(); el('comments').scrollTop = commentsScrollTop; sendCommentMarkers();
  if (focused && !composer.closest("[hidden]")) focused.focus({ preventScroll: true });
}

async function refresh() {
  if (accessStopped) return;
  const acknowledged = [...commentChanges].filter(change => change.acknowledged);
  const next = await api("context");
  if (accessStopped || (!context?.hosted && !next.hosted && context && next.cursor < context.cursor)) return;
  context = next;
  for (const change of acknowledged) commentChanges.delete(change);
  if (![...commentChanges].some(change => change.acknowledged)) el("comment-refresh-notice").replaceChildren();
  renderVersion();
  renderComments();
  renderSharing();
}
function scrollToHostedDiscussion(id: string) {
  [...document.querySelectorAll<HTMLElement>('.discussion-group')].find(g => g.dataset.discussionId === id)?.scrollIntoView({ block: 'nearest' });
}
function revealHostedDiscussion(comment: any) {
  followArchiveSelection(context.sessionId);
  const id = discussionId(comment);
  const actorId = context.hosted?.actor.id ?? 'local';
  const group = context.comments.filter((c: any) => discussionId(c) === id);
  if (group.every((c: any) => c.status === 'resolved')) hostedFilter = 'archive';
  else if (hostedFilter === 'archive' || hostedFilter === 'mine' && !group.some((c: any) => c.status !== 'resolved' && (c.authorId ?? 'local') === actorId) || hostedFilter === 'review' && !group.some((c: any) => c.status === 'awaiting_review' && (c.authorId ?? 'local') === actorId)) hostedFilter = 'all';
}
function matchesFrameTarget(frame: Frame, target: Target) {
  const base = frame.target;
  return target.kind === base.kind && target.objectId === base.objectId &&
    target.deviceId === base.deviceId && target.stateId === base.stateId &&
    (frame.exampleIds ? typeof target.exampleId === "string" && frame.exampleIds.has(target.exampleId)
      : target.exampleId === base.exampleId);
}
function sendCommentMarkers() {
  if (!context) return;
  const ids = [...new Set(context.comments.map((c: any) => discussionId(c)))];
  for (const f of frames.values()) {
    if (!f.ready) continue;
    const seen = new Set<string>();
    const markers = context.comments.filter((c: any) => {
      const id = discussionId(c);
      if (seen.has(id) || !matchesFrameTarget(f, c.target) || historicalRevision && c.target.revisionId !== historicalRevision.id) return false;
      seen.add(id); return true;
    }).map((c: any) => ({ id: discussionId(c), number: String(ids.indexOf(discussionId(c)) + 1).padStart(2, "0"),
      anchor: c.target.context?.anchor, exampleId: f.exampleIds ? c.target.exampleId : undefined }));
    message(f, "markers", markers);
  }
}
window.addEventListener("message", (e) => {
  if (
    !context ||
    e.origin !==
      (context.previewSandboxed
        ? "null"
        : new URL(context.previewBase).origin) ||
    !isBridgeMessage(e.data)
  )
    return;
  const m = e.data,
    f = frames.get(m.frameId);
  if (!f || e.source !== f.element.contentWindow) return;
  const ready = m.type === "ready";
  if (ready) {
    f.documentId = typeof m.payload?.documentId === "string" ? m.payload.documentId : undefined;
    const documentId = typeof m.payload?.documentId === "string" && m.payload.canApplyState === true
      ? m.payload.documentId
      : undefined;
    if (pendingState?.frame === f && documentId !== f.stateDocument) {
      choose(pendingState.next);
      return;
    }
    f.stateDocument = documentId;
    if (f.exampleIds) {
      f.ready = false;
      message(f, "examples", [...f.exampleIds]);
      message(f, "measure");
      message(f, "mode", historicalRevision ? "readonly" : mode);
      return;
    }
  }
  if (ready || m.type === "examples-ready" && f.exampleIds && !f.ready &&
      f.documentId && m.payload?.documentId === f.documentId) {
    f.ready = true;
    if (f.target.kind === "component" && !f.exampleIds) message(f, "measure");
    message(f, "mode", historicalRevision ? "readonly" : mode);
    message(f, "shortcuts", availableShortcuts());
    if (f.restore) {
      const restore = f.restore;
      f.restore = undefined;
      message(f, "restore", restore);
    } else locateInFrame(f);
    sendCommentMarkers();
  }
  if (m.type === "state-applied") {
    const pending = pendingState;
    if (pending?.frame !== f || m.payload?.id !== pending.id || m.payload.documentId !== f.stateDocument) return;
    const applied = m.payload.ok === true && f.target.revisionId === displayedRevision().id;
    if (applied) f.stateRequest = undefined;
    choose(pending.next, false, applied ? f : undefined);
    return;
  }
  if (m.type === "shortcut" && isShortcutAction(m.payload?.action) && typeof m.payload.id === "string" && m.payload.id.length > 0 && m.payload.id.length <= 80) {
    const seen = f.shortcutIds ??= new Set<string>();
    if (seen.has(m.payload.id)) return;
    seen.add(m.payload.id);
    if (seen.size > 64) seen.delete(seen.values().next().value!);
    if (availableShortcuts().includes(m.payload.action)) performShortcut(m.payload.action);
  }
  if (m.type === "resize" && f.target.kind === "component") {
    const height = m.payload?.height;
    if (typeof height === "number" && Number.isFinite(height) && height >= 160 && height <= 7680) {
      f.height = Math.ceil(height);
      f.element.height = String(f.height);
      f.element.style.height = f.height + "px";
      f.resize?.();
    }
  }
  if (m.type === "discussion" && !f.stateRequest && context && typeof m.payload?.id === "string") {
    const c = context.comments.find((c: any) => discussionId(c) === m.payload.id && matchesFrameTarget(f, c.target) &&
      (!f.exampleIds || c.target.exampleId === m.payload.exampleId));
    if (c) { composerGeneration++; rememberReply(); revealHostedDiscussion(c); selectedDiscussionId = m.payload.id; activeCommentId = c.id; selection = undefined; editing = undefined; el("composer").hidden = true; renderComments(); scrollToHostedDiscussion(m.payload.id); if (matchMedia("(max-width:760px)").matches) document.querySelector(".feedback")!.classList.add("mobile-open"); }
  }
  if (m.type === "selection" && !historicalRevision && !f.stateRequest && (!f.exampleIds || f.ready)) {
    if (!m.payload || typeof m.payload !== "object") return;
    const { exampleId, ...selectionContext } = m.payload;
    if (f.exampleIds && (typeof exampleId !== "string" || !f.exampleIds.has(exampleId))) return;
    const target = { ...f.target, ...(f.exampleIds ? { exampleId } : {}), context: selectionContext };
    if (!context.hosted) {
      const existing = findElementComment(visibleComments(), target);
      if (existing?.status === "draft" && !commentFacts(existing, context.batches).busy &&
          !pendingCardAction(existing.id) && pendingBody(existing.id)?.failed !== false) {
        compose(existing.target, existing);
      } else if (existing) {
        closeComposer();
        commentNotice("");
        showDiscussion(existing.id);
      } else compose(target);
      return;
    }
    const existing = context.comments.find((c: Comment) => sameCommentElement(c.target, target));
    if (existing) {
      composerGeneration++; rememberReply(); revealHostedDiscussion(existing); selectedDiscussionId = discussionId(existing); activeCommentId = existing.id; selection = undefined; editing = undefined; el("composer").hidden = true;
      renderComments(); scrollToHostedDiscussion(discussionId(existing)); if (matchMedia("(max-width:760px)").matches) document.querySelector(".feedback")!.classList.add("mobile-open"); return;
    }
    hostedFilter = "all";
    if (context.hosted.actor.id === "visitor") {
      void ensureParticipant().then(ok => { if (ok) compose(target); }); return;
    }
    compose(target);
  }
  if (m.type === "captured") {
    f.capture?.(m.payload);
    f.capture = undefined;
  }
  if (m.type === "restored") {
    if (f.locate) locateInFrame(f);
    else if (!m.payload.ok)
      notice("新版已发布，部分交互状态无法恢复；评论草稿已保留。", "warning");
  }
  if (m.type === "located") {
    clearTimeout(locateTimer);
    notice(!m.payload.ok ? "定位已失效或存在歧义，保留原版本评论上下文。"
      : m.payload.kind === "deleted" ? "已定位到保留的父容器：此处已删除。"
      : historicalRevision ? "已在原版本中定位元素。" : "已切换到评论对应的设计并定位元素。", !m.payload.ok ? "error" : m.payload.kind === "deleted" ? "warning" : "info");
  }
});
function latestAvailableView(requested = view): View {
  const m = context.revision.manifest as Manifest;
  if (requested.kind === "tokens") return { ...requested, device: m.devices.some(d => d.id === requested.device) ? requested.device : m.devices[0].id };
  const all = combinations(m);
  const current = all.find(c => c.kind === requested.kind && c.objectId === requested.id && c.deviceId === requested.device && (c.kind !== "page" || c.stateId === requested.state));
  if (current) return requested;
  const fallback = all.find(c => c.kind === requested.kind && c.objectId === requested.id) ?? all[0];
  return fallback ? { kind: fallback.kind, id: fallback.objectId, state: fallback.kind === "page" ? fallback.stateId : undefined, device: fallback.deviceId } : { kind: "tokens", id: "tokens", device: m.devices[0].id };
}
async function updateRevision() {
  if (historicalRevision) {
    await refresh();
    notice("新版本已发布，可返回最新版本查看；当前保留原版本对照。");
    return;
  }
  if (pendingState) choose(pendingState.next);
  const restores = new Map<string, any>();
  await Promise.all(
    [...frames.values()].map(
      (f) =>
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 500);
          f.capture = (value) => {
            clearTimeout(timer);
            restores.set(frameKey(f.target), value);
            resolve();
          };
          message(f, "capture");
        }),
    ),
  );
  const old = context.revision.id;
  await refresh();
  if (historicalRevision) return;
  // A concurrent comment refresh can observe the publication before its event.
  // The workspace context may already be current while the iframe is still old.
  if (old === context.revision.id && [...frames.values()].every(f => f.target.revisionId === context.revision.id)) return;
  const pending = cancelStateSwitch();
  if (pending) {
    choose(latestAvailableView(pending.next), true);
    notice("已自动更新到最新版本，等待你复核。");
    return;
  }
  const next = latestAvailableView();
  if (next !== view) {
    choose(next, true);
    notice("原设计入口已移除，已切换到最新可用页面；原版本仍可查看。");
    return;
  }
  renderNav(true);
  if (context.revision.mode === "styles" && !context.previewSandboxed) {
    for (const f of frames.values()) {
      f.target.revisionId = context.revision.id;
      message(f, "styles", { revisionId: context.revision.id });
    }
  } else renderCanvas(restores);
  if (!context.hosted) notice("已自动更新到最新版本，等待你复核。");
}
function connectionStatus(text: string, state: "connected" | "reconnecting" | "error") {
  const status = el("activity");
  status.dataset.state = state;
  status.title = state === "reconnecting" ? "服务连接中断，正在自动重连" : state === "error" ? "工作区连接失败，请检查评审服务" : websiteDemo ? "演示操作仅在当前页面保留" : hostedWorkspace ? "在线评审服务已连接" : "本机工作区已连接";
  status.querySelector(".connection-state-label")!.textContent = text;
}
function stopHostedView(message: string) {
  if (accessStopped) return;
  accessStopped = true; connected = false; eventController?.abort(); clearTimeout(locateTimer);
  frames.clear();
  document.querySelectorAll('dialog').forEach(dialog => dialog.remove());
  const main = document.createElement('main'); main.className = 'ended-page';
  const card = document.createElement('section'); card.className = 'ended-card';
  const mark = document.createElement('img'); mark.src = workspacePath('/ruyi-mark.svg'); mark.alt = '如意设计';
  const title = document.createElement('h1'); title.textContent = message.includes('撤销') || message.includes('失效') ? '此评审入口已失效' : '这次分享已结束';
  const copy = document.createElement('p'); copy.textContent = message.includes('清理') ? '设计稿已停止公开，远程评论与历史正在清理。如需继续评审，请联系发起人获取新链接。' : message;
  const note = document.createElement('span'); note.className = 'ended-local-note'; note.textContent = '本地已同步的记录仍然保留';
  card.append(mark, title, copy, note); main.append(card);
  // Keep document nodes in memory for any pending async callbacks, but remove stale online UI.
  el('app').hidden = true; el('feedback-open').hidden = true; document.body.append(main);
}
function renderLocalSynchronization() {
  const sync = context?.hosted?.localSync;
  const banner = el('local-sync-banner');
  if (!hostedWorkspace && context?.localAhead) {
    banner.hidden = false;
    el("local-sync-text").textContent = "正在查看本地最新设计 · 在线评审尚未同步到此版本";
    banner.dataset.state = "offline";
    banner.removeAttribute("title");
    return;
  }
  banner.hidden = !hostedWorkspace || context?.hosted?.actor.role !== 'owner' || sync?.status === 'synced';
  if (!banner.hidden) {
    el('local-sync-text').textContent = sync?.status === 'offline' ? '本地暂未连接 · 在线评论不受影响' : sync?.status === 'syncing' ? '正在同步到本地 · 在线评论已保存' : '本地同步尚未确认 · 在线评论已保存';
    banner.dataset.state = sync?.status ?? 'unknown';
    banner.title = sync?.lastSynchronized ? `最后确认：${new Date(sync.lastSynchronized).toLocaleString()} · 同步位置 ${sync.cursor}` : '等待本地工具确认持久同步位置';
  }
}

async function events() {
  while (connected) {
    try {
      eventController = new AbortController();
      const r = await fetch(apiUrl(`events?cursor=${cursor}`), {
        signal: eventController.signal,
        headers: { Authorization: `Bearer ${token}` },
      });
      if (hostedWorkspace && (r.status === 410 || r.status === 401)) { stopHostedView(r.status === 410 ? "分享已结束，远程数据正在清理。" : "访问权限已失效或被撤销。"); return; }
      if (!r.ok) throw new Error("评审连接不可用");
      const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      while (connected) {
        const { value, done } = await reader.read();
        if (done) throw new Error("评审服务已断开");
        buffer += value;
        let split;
        while ((split = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          const line = block.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          const result = JSON.parse(line.slice(6));
          cursor = result.nextCursor;
          if (context.hosted && result.localSync) { context.hosted.localSync = result.localSync; renderLocalSynchronization(); }
          connectionStatus(result.activity === "working" ? "AI 修改中" : hostedWorkspace ? "在线评审" : context.sharing?.connected ? "已同步" : "已连接", "connected");
          if (
            result.resyncRequired ||
            result.events.some((e: any) => e.type === "revision.published")
          )
            await updateRevision();
          else if (result.events.length) await refresh();
        }
      }
    } catch {
      if (!connected) return;
      connectionStatus("正在重连", "reconnecting");
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}
function renderUpdateNotice() {
  if (!context || accessStopped) return;
  renderLocalSynchronization();
  const requests = context.comments.filter((c: any) => c.status === "awaiting_review");
  const own = requests.filter((c: any) => c.authorId === context.hosted?.actor.id);
  const banner = el("review-update-banner"); banner.hidden = !context.hosted || !!historicalRevision || !requests.length;
  if (!banner.hidden) el("review-update-text").textContent = `新版本已发布 · ${own.length ? `你有 ${own.length} 项需求待验收` : "参与者可以分别验收自己的需求"}`;
  el("review-update-open").hidden = !own.length && context.hosted?.actor.role !== "owner";
}
function versionName(id: string) {
  const index = context?.history?.findIndex((revision: any) => revision.id === id) ?? -1;
  return index < 0 ? id.slice(0, 8) : `v${String(index + 1).padStart(2, "0")}`;
}
async function showExpiredRevision() {
  const warning = document.createElement('div'); warning.className = 'warning-box';
  warning.textContent = '原版本暂不可查看。你可以继续阅读尚未归档的讨论，或返回当前版本体验最新设计。';
  await hostedDialog({ title: '这个历史版本已过期', description: '原版本的设计资源已清理，验收版本到期的归档评论会清理；进行中的需求和未保存输入继续保留。', content: warning, submit: '返回当前版本', hideCancel: true, dialogClass: 'expired-dialog', onSubmit: async () => {
    if (historicalRevision) { historicalRevision = undefined; originalCommentId = undefined; renderCanvas(); }
  } });
}
async function showHistory() {
  const { dialog, body, close } = dialogShell('版本历史', '保留最近的设计，回到原版本查看上下文。', 'history-dialog');
  const error = document.createElement('p'); error.setAttribute('role', 'alert'); error.className = 'hosted-error';
  for (const revision of [...(context.history ?? [])].reverse()) {
    const current = revision.id === context.revision.id, expired = revision.status === 'expired';
    const row = button('', async () => {
      if (expired) { dialog.close(); await showExpiredRevision(); return; }
      try {
        if (current) { historicalRevision = undefined; originalCommentId = undefined; }
        else { historicalRevision = await api(`revisions/${encodeURIComponent(revision.id)}`); originalCommentId = undefined; }
        choose(latestAvailableView(), true); dialog.close();
      } catch (cause: any) { error.textContent = cause.message; }
    }, `history-row${expired ? ' expired' : ''}`);
    const text = document.createElement('div'); text.className = 'history-details'; const heading = document.createElement('div'), name = document.createElement('strong'); name.textContent = versionName(revision.id);
    const time = document.createElement('span'); time.className = 'history-time'; time.textContent = new Date(revision.created).toLocaleString(); heading.append(name, time);
    const summary = document.createElement('small'); summary.className = 'history-summary'; summary.textContent = revision.summary ?? (revision.source === 'feedback' ? '根据评审反馈更新' : revision.source === 'conversation' ? '按要求更新设计' : '初次发布'); summary.title = summary.textContent; text.append(heading, summary);
    const status = document.createElement('span'); status.className = `dialog-pill${current ? ' enabled' : ''}`; status.textContent = current ? '当前版' : expired ? '已过期' : '查看';
    row.append(text, status); body.append(row);
  }
  const help = document.createElement('p'); help.className = 'dialog-help'; help.textContent = websiteDemo ? '示例包含当前发布版本。' : '当前版及最近 9 个历史版本在线保留。归档评论随验收版本过期清理，进行中的需求保留。';
  body.append(error, help); document.body.append(dialog); dialog.showModal(); close.focus();
}

function renderVersion() {
  const id = displayedRevision().id as string;
  const revision = el("revision");
  revision.title = `${historicalRevision ? "原版本" : "版本"} ${id}`;
  const full = document.createElement("span"), compact = document.createElement("span");
  full.className = "revision-full"; full.textContent = context.hosted ? versionName(id) : id.slice(0, 8);
  compact.className = "revision-compact"; compact.textContent = context.hosted ? versionName(id) : id.slice(0, 4);
  revision.replaceChildren(full, compact);
  el("revision-description").textContent = revision.title;
  el("canvas-version").textContent = versionName(id);
  const created = displayedRevision().created;
  el("publication-label").textContent = `${historicalRevision ? "历史版本" : "当前版本"} ${versionName(id)}${created ? ` · ${new Date(created).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} 发布` : ""}`;
}
function renderMode() {
  renderUpdateNotice();
  const preview = mode === "experience";
  el("preview-label").textContent = preview ? "退出预览" : "预览";
  el("mobile-preview-label").textContent = preview ? "退出预览" : "预览";
  el("mobile-preview-toggle").setAttribute("aria-pressed", String(preview));
  el<HTMLButtonElement>("mobile-preview-toggle").disabled = !!historicalRevision;
  el("preview-toggle").setAttribute("aria-pressed", String(preview));
  el("canvas-mode-text").textContent = historicalRevision ? "原版本 · 只读查看" : preview ? "预览模式 · 直接体验页面" : "元素评论 · 点击即可留下想法";
  el("canvas-help").textContent = historicalRevision ? "查看历史设计，评论内容保持不变" : preview ? "正在体验原型 · 切回评论模式可选择元素" : "点击画布中的元素，留下你的想法";
  if (context?.hosted) {
    el("eyebrow").textContent = historicalRevision ? "历史版本 · 只读" : websiteDemo ? "演示项目 · 刷新后重置" : "当前发布版本 · 所有人可查看";
    const manifest = displayedRevision().manifest as Manifest; const device = manifest.devices.find(d => d.id === view.device);
    const name = view.kind === "page" ? manifest.pages.find(p => p.id === view.id)?.name : manifest.components.find(c => c.id === view.id)?.name;
    el("canvas-caption").textContent = `${name ?? "设计令牌"}${device ? ` · ${device.name} · ${device.width} × ${device.height}` : ""}`;
  }
  el("interaction-hint").textContent = historicalRevision ? "正在查看原版本，返回最新版本后可继续评论。" : preview ? "正在体验设计，退出预览后可选择元素评论。" : "点击元素即可添加评论或打开进行中的讨论。";
}
function togglePreview(): boolean {
  if (!context || historicalRevision) return false;
  const preview = mode !== "experience";
  if (preview) { composerBeforePreview = !el("composer").hidden; el("composer").hidden = true; }
  else if (composerBeforePreview) { el("composer").hidden = false; placeComposer(); }
  mode = preview ? "experience" : "element";
  placeComposer();
  renderMode();
  for (const f of frames.values()) { message(f, "mode", mode); message(f, "shortcuts", availableShortcuts()); }
  return true;
}
function selectDevice(device?: string): boolean {
  if (!device || view.kind === "tokens" || device === view.device || ![...el<HTMLSelectElement>("device").options].some(o => o.value === device)) return false;
  choose({ ...view, device }); return true;
}
function selectState(id?: string): boolean {
  if (!id || view.kind !== "page" || id === (pendingState?.next.state ?? view.state)) return false;
  const revision = displayedRevision();
  const target = (revision.manifest as Manifest).pages.find(p => p.id === view.id)?.states.find(s => s.id === id);
  if (!target) return false;
  const entry = target.entries[view.device];
  const next = { ...view, state: target.id, device: entry ? view.device : Object.keys(target.entries)[0] };
  const frame = frames.values().next().value;
  if (!entry || !frame?.ready || !frame.stateDocument || frame.stateRequest || frame.locate ||
      frame.target.kind !== "page" || frame.target.objectId !== view.id ||
      frame.target.deviceId !== next.device || frame.target.revisionId !== revision.id ||
      frame.entry.path !== entry.path) {
    choose(next);
    return true;
  }
  const from = previewUrl(frame.entry, revision.id);
  const to = previewUrl(entry, revision.id);
  if (context.previewSandboxed && from.searchParams.get("port") !== to.searchParams.get("port")) {
    choose(next);
    return true;
  }
  const request: StateRequest = {
    id: browserUuid(),
    documentId: frame.stateDocument,
    from: from.href,
    to: to.href,
    state: { stateId: target.id, query: entry.query ?? {}, hash: to.hash },
  };
  navigation++;
  const timer = setTimeout(() => choose(next), 1000);
  pendingState = { id: request.id, frame, next, timer };
  frame.stateRequest = request.id;
  message(frame, "apply-state", request);
  return true;
}
function shortcutDestination(action: ShortcutAction): string | undefined {
  if (action.startsWith("device-")) return view.kind === "tokens" ? undefined : adjacent([...el<HTMLSelectElement>("device").options].map(o => o.value), view.device, action === "device-next" ? 1 : -1);
  if (action.startsWith("state-")) return view.kind !== "page" ? undefined : adjacent([...el<HTMLSelectElement>("state").options].map(o => o.value), pendingState?.next.state ?? view.state ?? "", action === "state-next" ? 1 : -1);
}
function availableShortcuts(): ShortcutAction[] {
  if (!context) return [];
  return (["preview", "device-previous", "device-next", "state-previous", "state-next"] as ShortcutAction[]).filter(action => action === "preview" ? !historicalRevision : !!shortcutDestination(action));
}
function performShortcut(action: ShortcutAction): boolean {
  if (!context) return false;
  if (action === "preview") return togglePreview();
  return action.startsWith("device-") ? selectDevice(shortcutDestination(action)) : selectState(shortcutDestination(action));
}
bindShortcuts(window, () => ({}), performShortcut);
el<HTMLSelectElement>("device").onchange = () => { selectDevice(el<HTMLSelectElement>("device").value); };
el<HTMLSelectElement>("state").onchange = () => { selectState(el<HTMLSelectElement>("state").value); };
el("preview-toggle").onclick = () => { togglePreview(); };
el("mobile-preview-toggle").onclick = () => { togglePreview(); };
el("active-tab").onclick = () => { hostedFilter = "all"; renderComments(); };
el("mine-tab").onclick = () => { hostedFilter = "mine"; renderComments(); };
el("review-tab").onclick = () => { hostedFilter = "review"; renderComments(); };
el("archive-tab").onclick = () => { hostedFilter = "archive"; renderComments(); };
el("cancel-comment").onclick = () => {
  rememberReply();
  closeComposer();
  commentNotice("");
  renderComments();
};
el("comment-text").addEventListener("keydown", (e: KeyboardEvent) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) {
    e.preventDefault();
    el<HTMLFormElement>("composer").requestSubmit();
  }
});
async function submitHostedComment() {
  const submit = el<HTMLButtonElement>("composer").querySelector<HTMLButtonElement>('button[type="submit"]')!;
  if (submit.disabled) return;
  submit.disabled = true;
  const submittedGeneration = composerGeneration;
  const submittedText = el<HTMLTextAreaElement>("comment-text").value;
  try {
    const text = submittedText;
    if (context.hosted) replyIntent = el<HTMLInputElement>("reply-change").checked ? "change" : "discussion";
    const payload = JSON.stringify({ text, editing, selection, replyIntent, editingVersion });
    if (!saveOperation || saveOperation.payload !== payload) saveOperation = { payload, id: browserUuid() };
    const operationId = context.hosted ? saveOperation.id : undefined;
    if (editing?.startsWith("reply:")) {
      const id = editing.slice(6);
      await api(`comments/${id}/review`, { action: "reply", message: text, intent: replyIntent }, undefined, operationId);
      if (submittedGeneration === composerGeneration) replyDrafts.delete(id);
    }
    else if (editing) await api(`comments/${editing}`, { text, ...(context.hosted ? { expectedVersion: editingVersion } : {}) }, "PATCH", operationId);
    else if (selection) {
      const created = await api("comments", { text, target: selection }, undefined, operationId);
      if (submittedGeneration === composerGeneration) { selectedDiscussionId = discussionId(created); activeCommentId = created.id; hostedFilter = 'all'; }
    }
    if (submittedGeneration === composerGeneration) {
      el("composer").hidden = true;
      composerBeforePreview = false;
      editing = undefined;
      editingVersion = undefined;
      selection = undefined;
      saveOperation = undefined;
    }
    await refresh();
  } catch (e: any) {
    if (submittedGeneration !== composerGeneration) {
      notice(`上一条评论保存失败：${e.message}。当前草稿已保留。`, "error");
      el("notice").append(button("查看未保存内容", () => {
        const content = document.createElement('textarea'); content.readOnly = true; content.value = submittedText; content.rows = 6;
        return hostedDialog({ title: '未保存的评论', description: '可复制下方内容重试；当前元素的输入保持不变。', content, submit: '知道了', hideCancel: true, onSubmit: async () => {} });
      }));
      return;
    }
    if (e.code === "comment_exists" && e.details?.existingCommentId) {
      await refresh();
      notice("该元素已有评论，当前输入已保留。", "warning");
      el("notice").append(button("在已有讨论中补充", () => {
        const existing = context.comments.find((c: any) => c.id === e.details.existingCommentId);
        if (!existing) return notice("已有评论已变化，请刷新后重试；当前输入仍保留。", "warning");
        selection = existing.target;
        editing = `reply:${existing.id}`;
        activeCommentId = existing.id;
        selectedDiscussionId = discussionId(existing);
        renderComments();
        el("comment-text").focus();
      }));
    } else notice(e.message, "error");
  } finally { submit.disabled = false; }
}

type CommentChange = {
  id: string;
  target: Target;
  apply: (current: Comment | undefined, acknowledged: boolean) => Comment | undefined;
  send: () => Promise<unknown>;
  draft?: { text: string; restore: () => void };
  body?: { creating: boolean; text: string };
  action?: CardAction;
  onSuccess?: () => void;
};
type PendingCommentChange = CommentChange & { acknowledged: boolean; failed: boolean; task: Promise<void> };
const commentChanges = new Set<PendingCommentChange>();
function pendingBody(id: string) {
  return [...commentChanges].findLast(change => change.id === id && change.body && !change.acknowledged);
}
function pendingCardAction(id: string) {
  return [...commentChanges].find(change => change.id === id && change.action && !change.acknowledged);
}

function visibleComments(): Comment[] {
  const comments = new Map<string, Comment>((context.comments as Comment[]).map(comment => [comment.id, comment]));
  for (const change of commentChanges) {
    const updated = change.apply(comments.get(change.id), change.acknowledged);
    if (updated) comments.set(change.id, updated);
    else comments.delete(change.id);
  }
  return [...comments.values()];
}

function addCommentChange(change: CommentChange) {
  const previous = [...commentChanges].filter(pending => !pending.acknowledged && !pending.failed &&
    (pending.id === change.id || sameCommentElement(pending.target, change.target)));
  const task = Promise.all(previous.map(pending => pending.task)).then(async () => {
    try {
      await change.send();
    } catch (error) {
      if (pending.body) pending.failed = true;
      else commentChanges.delete(pending);
      renderComments();
      reportCommentFailure(pending, error);
      return;
    }
    pending.acknowledged = true;
    pending.onSuccess?.();
    renderComments();
    // Keep applying the change until a read issued after the write has completed.
    void refreshCommentList();
  });
  const pending = { ...change, acknowledged: false, failed: false, task };
  commentChanges.add(pending);
  renderComments();
}

function reportCommentFailure(change: PendingCommentChange, error: unknown) {
  const failure = error as { code?: string; message?: string; details?: { existingCommentId?: string } };
  const conflictId = failure.code === "comment_exists" ? failure.details?.existingCommentId : undefined;
  if (change.body) {
    if (conflictId) {
      commentNotice("该元素已有进行中的讨论，待提交正文已保留。", "warning",
        openConflictingDiscussion(conflictId, change.body.text, () => {
          commentChanges.delete(change);
          renderComments();
        }));
    } else commentNotice(`评论提交失败。 ${failure.message ?? ""}`, "error");
    return;
  }
  if (change.action) {
    if (conflictId)
      commentNotice("该元素已有进行中的讨论。", "warning", openConflictingDiscussion(conflictId));
    else commentNotice(`评论操作失败。 ${failure.message ?? ""}`, "error");
    return;
  }
  const entry = document.createElement("div");
  entry.className = "hint comment-feedback";
  entry.dataset.tone = conflictId ? "warning" : "error";
  const status = document.createElement("span");
  status.setAttribute("role", conflictId ? "status" : "alert");
  const actions = [];
  if (conflictId && change.draft)
    actions.push(openConflictingDiscussion(conflictId, change.draft.text, () => entry.remove()));
  else actions.push(button("重试提交", () => {
    entry.remove();
    addCommentChange(change);
  }));
  if (change.draft) actions.push(button("恢复输入", () => {
    change.draft!.restore();
    entry.remove();
  }));
  entry.append(status, ...actions);
  el("comment-failures").append(entry);
  status.textContent = conflictId ? "该元素已有进行中的讨论，已保留输入。" :
    `评论同步失败。 ${failure.message ?? "请重试。"}`;
}

function runCommentAction(comment: Comment, action: CardAction) {
  if (pendingBody(comment.id) || pendingCardAction(comment.id)) return;
  commentNotice("");
  let confirmed: Comment | undefined;
  addCommentChange({
    id: comment.id,
    target: comment.target,
    action,
    apply: (_current, acknowledged) => acknowledged ? confirmed : comment,
    send: async () => {
      if (action === "delete") await api(`comments/${comment.id}`, undefined, "DELETE");
      else confirmed = await api(`comments/${comment.id}/review`, { action });
    },
    onSuccess: () => {
      if (editing?.replace(/^reply:/, "") === comment.id) closeComposer();
      if (action === "delete" && activeCommentId === comment.id) activeCommentId = undefined;
      if (action === "reopen") { hostedFilter = "all"; selectedDiscussionId = discussionId(comment); }
    },
  });
}

el("composer").onsubmit = (e) => {
  e.preventDefault();
  if (context.hosted) return submitHostedComment();
  const input = el<HTMLTextAreaElement>("comment-text").value;
  const text = input.trim();
  const target = selection;
  if (!text || !target) return;
  if (input.length > 20000) return commentNotice("评论最多可输入 20000 个字符。", "error");

  const reply = editing?.startsWith("reply:");
  const existing = visibleComments().find(c => c.id === editing?.replace(/^reply:/, ""));
  if (editing && !existing) return commentNotice("评论已变化，当前输入仍保留。", "warning");
  const previous = existing && pendingBody(existing.id);
  if (existing && pendingCardAction(existing.id)) return;
  if (previous && !previous.failed) return;
  commentNotice("");
  const draft = { text: input, restore: () => {
    const current = existing && visibleComments().find(c => c.id === existing.id);
    compose(current?.target ?? target, current, reply && current ? input : undefined);
    el<HTMLTextAreaElement>("comment-text").value = input;
  } };
  if (reply && existing) replyDrafts.delete(existing.id);
  closeComposer();

  if (!existing || !reply) {
    const creating = !existing || previous?.body?.creating === true;
    const comment: Comment = existing ?? { id: browserUuid(), text, target, status: "draft", results: [], thread: [] };
    if (previous) commentChanges.delete(previous);
    activeCommentId = comment.id;
    addCommentChange({
      id: comment.id, target, body: { creating, text: input },
      apply: (current, acknowledged) => ({
        ...(current ?? comment), text: acknowledged ? text : input,
        ...(!acknowledged ? { status: "draft" as const } : {}),
      }),
      send: async () => {
        if (creating) {
          const saved = await api("comments", { id: comment.id, text, target });
          if (saved.text === text) return;
        }
        await api(`comments/${comment.id}`, { text }, "PATCH");
      },
    });
  } else {
    const messageId = browserUuid();
    const entry = { author: "user", text: input, at: Date.now(), messageId };
    if (existing.status === "resolved") { hostedFilter = "all"; selectedDiscussionId = discussionId(existing); }
    addCommentChange({
      id: existing.id, target, draft,
      apply: current => {
        if (!current || current.thread.some(message => message.messageId === messageId)) return current;
        const updated = { ...current, thread: [...current.thread, entry] };
        if (current.status !== "draft" && !commentFacts(current, context.batches).busy) {
          updated.previousDraft = { text: current.text, status: current.status };
          updated.status = "draft";
        }
        return updated;
      },
      send: () => api(`comments/${existing.id}/review`, { action: "reply", message: input, messageId }),
    });
  }
};

async function refreshCommentList() {
  try {
    await refresh();
  } catch {
    if (![...commentChanges].some(change => change.acknowledged)) return;
    const notice = el("comment-refresh-notice");
    if (notice.hasChildNodes()) return;
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    notice.append(status, button("重试刷新", refreshCommentList));
    status.textContent = "评论已提交，列表同步失败。";
  }
}
el("return-latest").onclick = async () => {
  const requested = ++navigation;
  if (cancelStateSwitch()) renderCanvas();
  try {
    await refresh();
    if (requested !== navigation) return;
    if (!originalCommentId) { historicalRevision = undefined; choose(latestAvailableView(), true); notice("已返回最新版本。"); return; }
    const comment = context.comments.find((c: any) => c.id === originalCommentId);
    if (comment) await locateComment(comment);
    else {
      historicalRevision = undefined;
      originalCommentId = undefined;
      choose(latestAvailableView(), true);
      notice("已返回最新版本，原评论记录已不可用。", "warning");
    }
  } catch (error: any) { notice(error.message, "error"); }
};
window.onpopstate = async () => {
  const requested = ++navigation;
  const pending = cancelStateSwitch();
  const requestedUrl = location.href;
  const p = new URLSearchParams(location.search);
  try {
    const revisionId = p.get("revision");
    const revision = revisionId
      ? await api(`revisions/${encodeURIComponent(revisionId)}`) : undefined;
    if (requested !== navigation || location.href !== requestedUrl) return;
    historicalRevision = revision;
    originalCommentId = p.get("comment") ?? undefined;
  } catch (e: any) {
    if (requested !== navigation) return;
    if (pending) renderCanvas();
    notice(e.message, "error");
    return;
  }
  view = {
    kind: p.get("kind") as View["kind"],
    id: p.get("id") ?? "",
    device: p.get("device") ?? "",
    state: p.get("state") ?? undefined,
  };
  renderNav(true);
  renderCanvas();
};
async function init() {
  if (hostedWorkspace && !websiteDemo) {
    const sessionResponse = await fetch(workspacePath("/api/account/session")).catch(() => undefined);
    if (sessionResponse?.status === 200) accountCsrf = (await sessionResponse.json()).csrf;
  }
  if (!websiteDemo && !token && !accountCsrf) throw new Error("请从 AI 客户端提供的评审链接打开工作区。");
  await refresh();
  if (websiteDemo) document.title = `${context.revision.manifest.name} · 评审演示 · 如意设计`;
  if (hostedWorkspace && !websiteDemo && context.hosted.actor.id === "visitor") {
    try {
      localStorage.setItem(invitationKey, token);
      const remembered = localStorage.getItem(identityKey);
      if (remembered) { token = remembered; await refresh(); }
    } catch (error: any) { notice(error.message ?? "浏览器无法恢复匿名身份，请检查存储权限。", "warning"); }
  }
  if (hostedWorkspace && context.hosted.actor.role === "owner" && suppliedInvitation) {
    const response = await fetch(apiUrl("context"), { headers: { Authorization: `Bearer ${suppliedInvitation}` } });
    if (response.ok && (await response.json()).hosted?.actor.id === "visitor") {
      try { localStorage.setItem(invitationKey, suppliedInvitation); } catch { /* Private browsing can block persistent storage. */ }
      renderSharing();
    }
  }
  cursor = context.cursor;
  const revisionId = params.get("revision");
  if (revisionId)
    historicalRevision = await api(`revisions/${encodeURIComponent(revisionId)}`);
  const m = displayedRevision().manifest as Manifest;
  if (websiteDemo && !view.id) view = context.initialView;
  if (!view.id) {
    const first = combinations(m)[0];
    if (first)
      view = {
        kind: first.kind,
        id: first.objectId,
        state: first.kind === "page" ? first.stateId : undefined,
        device: first.deviceId,
      };
    else view = { kind: "tokens", id: "tokens", device: m.devices[0].id };
  }
  if (!view.device) view.device = m.devices[0].id;
  writeViewUrl(true);
  renderNav(true);
  renderCanvas();
  connected = true;
  if (websiteDemo) connectionStatus("评审演示", "connected");
  else void events();
}
void init().catch((e) => {
  if (accessStopped) return;
  connectionStatus("连接失败", "error");
  notice(e.message, "error");
});

for (const [id, selector, opened] of [["feedback-open", ".feedback", true], ["feedback-close", ".feedback", false], ["navigation-open", ".navigation", true], ["navigation-close", ".navigation", false]] as const) {
  el(id).onclick = () => { document.querySelector(selector)!.classList.toggle("mobile-open", opened); el(id).setAttribute("aria-expanded", String(opened)); };
}

for (const id of ["history-open", "history-open-footer"]) el(id).onclick = () => { void showHistory(); };
for (const [id, name] of [["mobile-preview-toggle", "play"], ["navigation-open", "menu"], ["navigation-close", "close"], ["feedback-close", "close"], ["history-open", "history"], ["history-open-footer", "history"]] as const) {
  if (["navigation-open", "navigation-close", "feedback-close"].includes(id)) el(id).replaceChildren();
  el(id).prepend(icon(name));
}

el("review-update-banner").prepend(icon("check"));
el("review-update-open").onclick = () => {
  composerGeneration++;
  const own = context.comments.find((c: any) => c.authorId === context.hosted.actor.id && c.status === "awaiting_review");
  const target = own ?? context.comments.find((c: any) => c.status === "awaiting_review");
  if (target) { rememberReply(); editing = undefined; selection = undefined; el("composer").hidden = true; selectedDiscussionId = target.discussionId ?? target.id; hostedFilter = own ? "review" : "all"; renderComments(); if (matchMedia("(max-width:760px)").matches) document.querySelector(".feedback")!.classList.add("mobile-open"); }
};

el("local-sync-help").onclick = () => { void showSynchronizationHelp(); };
