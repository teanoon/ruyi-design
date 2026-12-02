import "../../../../../design/components/portal/styles.css";
import "../../../../../design/components/portal/home.css";
import { assignReviewIds, renderHomepage, setHomepageMemberState, websiteChrome } from "../../../../../design/components/portal/views-home.js";
import { auth as renderAccountAuth, guide, renderAuth } from "../../../../../design/components/portal/views-public.js";
import { alert, empty, heading, icon, pill, renderConsoleFrame, stat, table } from "../../../../../design/components/portal/ui.js";
import { browserUuid } from "../../../../../packages/shared/src/browser/uuid.js";
import { pageRoute, workspacePath } from "../../../../../packages/shared/src/browser/workspace/base.js";

const app = document.querySelector<HTMLDivElement>("#portal-app")!;
const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const path = pageRoute(location.pathname);
function readMailToken() {
  if (!["/account/verify", "/account/reset"].includes(path)) return "";
  const received = new URLSearchParams(location.hash.slice(1)).get("token") ?? "";
  if (received) history.replaceState(null, "", workspacePath(path));
  return received;
}
let token = readMailToken();
const verificationEmailKey = "ruyi.registration-email";
let verificationByCode = false;
let verification: "waiting" | "checking" | "verified" | "expired" | "failed" = "waiting";
let verificationAttempt = 0;
window.addEventListener("hashchange", () => {
  const received = readMailToken();
  if (received) {
    token = received;
    if (path === "/account/verify") void verifyFromMail();
    else displayAuth("reset");
  }
});
type Account = { id: string; name: string; email: string; verified: boolean; passwordChangedAt?: string | null };
type Session = { account: Account; csrf: string };
type Project = {
  id: string; name: string; status: string; shareId?: string; invitation?: string;
  currentBytes: number; historyBytes: number; totalVersionBytes: number;
  feedback: number; awaiting: number; participants: number; requesters: number;
  preview?: { name: string; page: string; state: string; device?: string; version: number };
  sync?: { at: number; upToDate: boolean };
  history: { id: string; created: number; current: boolean; summary: string; number: number }[];
};
let session: Session | undefined;
let operatorCsrf: string | undefined;
let operatorEmail = "";
let pendingReauthentication: { form: HTMLFormElement; submit: HTMLButtonElement } | undefined;
let planPublicationNotice = "";
const checkoutOperations = new Map<string, string>();
type Plan = { id: string; version: number; name: string; currency: string; monthly: number; annual: number; projects: number; bytes: number };
type PurchaseOptions = { manualRenewal: boolean; salesEnabled: boolean };
type Order = { id: string; plan_id: string; plan_version: number; plan_name?: string; currency: string; amount_minor: string; cycle: "month" | "year"; status: string; created_at: string; starts_at?: string; ends_at?: string; refund_status?: string; reason?: string; rejection?: string; can_refund?: boolean; renewal_of?: string; project_limit?: number; byte_limit?: string };
type Membership = Order & { plan_name: string; auto_renew: boolean; ends_at: string; next_order_id?: string };

const websiteRoutes = {
  "site-home": workspacePath("/"), "site-pricing": workspacePath("/pricing"), "site-guide": workspacePath("/guide"),
  "account-login": workspacePath("/account/login"), "account-register": workspacePath("/account/register"),
  "account-verify": workspacePath("/account/verify"), "account-recovery": workspacePath("/account/forgot"), "console-projects": workspacePath("/console/projects"),
  "console-keys": workspacePath("/console/keys"), "console-membership": workspacePath("/console/membership"),
} as const;
const websiteTitles: Record<string, string> = {
  "/": "官网首页", "/pricing": "会员套餐", "/guide": "开始使用",
  "/account/login": "登录", "/account/register": "注册", "/account/verify": "邮箱验证",
  "/account/forgot": "找回密码", "/account/reset": "找回密码", "/operations/login": "运营登录",
};
const chrome = websiteChrome(websiteRoutes, workspacePath("/ruyi-mark.svg"));
const header = chrome.header;
const link = (label: string, href: string, variant = "secondary") => `<a class="button ${variant}" href="${escape(workspacePath(href))}">${escape(label)}</a>`;
const button = (label: string, variant = "primary") => `<button class="button ${variant}" type="submit">${escape(label)}</button>`;
function field(name: string, label: string, type = "text", extra = "", value = "", help = "", id = name) {
  return `<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${name}" type="${type}" value="${escape(value)}" ${extra}>
    ${help ? `<small>${escape(help)}</small>` : ""}</div>`;
}
const email = () => field("email", "邮箱", "email", 'required maxlength="254" autocomplete="email" placeholder="你的邮箱地址"');
const password = (id = "password", label = "密码", type = "current-password") =>
  field(id, label, "password", `required maxlength="1024" autocomplete="${type}" ${type === "new-password" ? 'minlength="12"' : ""}`);
function form(action: string, fields: string, submit: string, submitMarkup = button(submit)) {
  return `<form data-action="${action}">${fields}<p class="form-error" role="alert"></p><p class="muted" role="status"></p>${submitMarkup}</form>`;
}
const checkbox = (name: string, label: string) => `<label class="check-line" for="${name}"><input id="${name}" name="${name}" type="checkbox" required><span>${label}</span></label>`;
const hidden = (name: string, value: unknown) => `<input name="${name}" type="hidden" value="${escape(value)}">`;
const notice = (title: string, detail: string) => `<div class="notice"><div><strong>${escape(title)}</strong><p>${escape(detail)}</p></div></div>`;
const dialogTrigger = (id: string, label: string, variant = "secondary") =>
  `<button class="button ${variant}" type="button" data-open-dialog="${escape(id)}">${escape(label)}</button>`;
const cancelDialog = '<button class="button secondary" type="button" data-close-dialog>取消</button>';
const dialogMarkup = (id: string, title: string, body: string, description = "", danger = false) =>
  `<dialog class="portal-dialog" id="${escape(id)}" aria-labelledby="${escape(id)}-title">
    <div class="dialog-heading"><div><p class="eyebrow">${danger ? "请确认操作影响" : "如意设计"}</p>
      <h2 id="${escape(id)}-title">${escape(title)}</h2>${description ? `<p>${escape(description)}</p>` : ""}</div>
      <button class="button icon-button" type="button" data-close-dialog aria-label="关闭弹窗">${icon("close")}</button>
    </div><div class="dialog-body">${body}</div></dialog>`;

function confirmationForm(action: string, fields: string, label: string, danger = false) {
  return form(action, fields, label, `<div class="dialog-actions">${cancelDialog}
    <button class="button primary${danger ? " danger" : ""}" type="submit" data-confirm-submit disabled>${escape(label)}</button></div>`);
}

async function api<T>(route: string, method = "GET", body?: unknown): Promise<T> {
  const target = route.startsWith("/api/") ? route : "/api/account" + route;
  const csrf = target.startsWith("/api/operations/") ? operatorCsrf : session?.csrf;
  const response = await fetch(workspacePath(target), {
    method, headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(csrf && { "X-Ruyi-CSRF": csrf }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = response.status === 204 ? undefined : await response.json();
  if (!response.ok) throw Object.assign(new Error(result?.error?.message ?? "暂时无法完成请求。"), { code: result?.error?.code, status: response.status });
  return result;
}

function auth(title: string, description: string, body: string) {
  return renderAuth(`<h1>${escape(title)}</h1><p class="muted">${escape(description)}</p>${body}`, chrome);
}

const nav = [
  ["我的项目", "/console/projects", "grid"], ["我的会员", "/console/membership", "shield"],
  ["我的订单", "/console/orders", "page"], ["API Key", "/console/keys", "key"],
  ["账号设置", "/console/account", "settings"],
] as const;

const pageIntroductions: Record<string, [string, string]> = {
  "我的项目": ["YOUR CREATIVE SPACE", "把正在打磨的想法，放在一起。"],
  "我的会员": ["SPACE FOR YOUR NEXT IDEA", "选一份刚好适合的空间，把精力留给创作。"],
  "我的订单": ["YOUR MEMBERSHIP RECORDS", "查看订阅、支付和退款记录。"],
  "API Key": ["CONNECT YOUR LOCAL WORK", "连接本地插件，访问你账号下的所有项目。"],
  "账号设置": ["ACCOUNT & SECURITY", "管理你的身份与登录连接。"],
  "运营概览": ["GROW WITH EVERY CREATOR", "围绕会员增长与订阅体验，了解业务的每一步。"],
  "会员账号": ["MEMBERS / ACCOUNTS", "通过业务账号定位订阅服务。"],
  "套餐与权益": ["PLANS / ENTITLEMENTS", "维护清楚的定价与项目权益，为每笔订阅保留成交承诺。"],
  "订阅管理": ["MEMBERSHIPS / SUBSCRIPTIONS", "查看会员有效期与续费状态。"],
  "订单记录": ["COMMERCE / ORDERS", "查看订单与支付状态，审核和处理用户提交的退款。"],
  "运营审计": ["OPERATIONS / AUDIT", "查看套餐发布、订单核查和退款处理的操作人、原因与结果。"],
};

function consoleLayout(content: string, admin = false) {
  const account = session?.account;
  const name = admin ? "管理员" : account?.name ?? "";
  const email = admin ? operatorEmail : account?.email ?? "";
  const actions = admin ? operationsNav : nav;
  const active = actions.find(([, href]) => path === href || path.startsWith(href + "/"));
  const navigation = actions.map(([label, href, iconName]) =>
    `<a class="${href === active?.[1] ? "active" : ""}" href="${workspacePath(href)}">${icon(iconName)}<span>${label}</span></a>`
  ).join("");
  const logout = admin ? "operator-logout" : "logout";
  return renderConsoleFrame({
    admin, brand: chrome.brand(), area: admin ? "商业运营" : "个人工作区", role: admin ? "管理员" : "个人",
    navigation, guide: `<a href="${workspacePath("/guide")}">${icon("page")}<span>使用指南</span></a>`,
    initial: [...name][0] ?? "", name, email,
    logout: form(logout, "", "退出登录", `<button class="button icon-button" type="submit" aria-label="退出登录">${icon("logout")}</button>`),
    menu: `<button class="button icon-button menu-toggle" type="button" data-console-menu aria-label="打开导航" aria-expanded="false">${icon("menu")}</button>`,
    breadcrumb: admin ? "商业运营" : "工作空间", title: path === active?.[1] ? active[0] : "项目详情",
    badge: pill(admin ? "运营操作将记录审计" : account?.verified ? "邮箱已验证" : "邮箱待验证", admin ? "sand" : "success"),
    footer: admin ? '<span>运营记录只读</span>' : `<a href="${workspacePath("/console/membership")}">管理会员权益 ${icon("arrow")}</a>`,
  }, content);
}

function consolePage(title: string, content: string, actions = "", admin = false) {
  const [section, description] = pageIntroductions[title] ?? ["PROJECT", "查看项目版本、用量与分享设置。"];
  const reauthentication = admin ? "" : dialogMarkup("reauthenticate", "请再次确认是你本人",
    form("reauthenticate", password("password", "账号密码") + '<p class="key-note">我们不会通过 API Key 确认账号敏感操作。</p>',
      "验证并继续"), "此操作涉及访问权限。验证密码后，再继续。");
  return consoleLayout(heading(section, title, description, actions) + content + reauthentication, admin);
}

function publicPage() {
  if (path === "/guide") return guide({ scene: "default" }, chrome);
  return renderHomepage({
    routes: websiteRoutes,
    brandImage: workspacePath("/ruyi-mark.svg"),
    previewHref: workspacePath("/preview/"),
    screenshots: {
      tokens: workspacePath(new URL("../../../../../design/assets/site-home/workbench-tokens.webp", import.meta.url).pathname),
      states: workspacePath(new URL("../../../../../design/assets/site-home/workbench-states.webp", import.meta.url).pathname),
    },
  });
}

async function refreshHomepageMember() {
  const signedIn = await api<Session>("/session").then(result => Boolean(result?.account?.id), () => false);
  setHomepageMemberState(app, signedIn, websiteRoutes);
}

async function pricingPage() {
  const annual = new URLSearchParams(location.search).get("cycle") === "year";
  const [quota, plans, purchase] = await Promise.all([
    api<{ projects: number; bytes: number }>("/api/billing/free-quota"), api<Plan[]>("/api/billing/plans"),
    api<PurchaseOptions>("/api/billing/purchase-options"),
  ]);
  const freeCard = pricingCard("免费版", "轻松开始", "把第一个想法，分享给大家。", "0", "无需付款 · 持续可用", quota, annual, link("免费开始", "/account/register", "secondary full"));
  const paidCards = plans.map((plan, index) => {
    const featured = index === 0;
    const savings = plan.monthly * 12 - plan.annual;
    const note = purchase.manualRenewal ? `按${annual ? "年" : "月"}支付 · 手动续费`
      : annual && savings > 0 ? `按年支付并自动续费 · 相比月付省 ${htmlMoney(savings, plan.currency)}`
        : `按${annual ? "年" : "月"}支付 · 自动续费`;
    return pricingCard(plan.name, featured ? "为持续创作而设" : "更多创作空间",
      featured ? "给持续创作，留出更多空间。" : "让多个项目，都能从容推进。",
      htmlMoney(annual ? plan.annual : plan.monthly, plan.currency), note, plan, annual,
      purchase.salesEnabled ? link("选择" + plan.name, "/account/login", featured ? "primary full" : "secondary full") : "", featured);
  });
  return `${header()}<main id="main-content" class="pricing-page">
    <div class="pricing-heading"><p class="eyebrow">从一个好想法，到更多可能</p>
      <h1>让创作，多一点空间。</h1><p class="muted">免费开始。需要更多项目时，选择适合你的会员。</p>
      <nav class="billing-switch" aria-label="订阅周期">
        <a href="${workspacePath("/pricing")}" class="${annual ? "" : "active"}" ${annual ? "" : 'aria-current="page"'}>按月</a>
        <a href="${workspacePath("/pricing?cycle=year")}" class="${annual ? "active" : ""}" ${annual ? 'aria-current="page"' : ""}>${purchase.manualRenewal ? "按年" : "按年 · 更划算"}</a>
      </nav>
    </div>
    <div class="plan-grid">${freeCard}${paidCards.join("")}</div>
    <div class="membership-footnotes"><p>所有套餐均支持匿名评审。项目名额包含已结束但尚未删除的项目。</p><p>${purchase.manualRenewal ? "付费会员到期后，可主动购买新的会员周期。" : "付费订阅经确认后按所选周期自动续费，可随时关闭。"}到期超额时保留已有项目，只限制新增分配。</p></div>
    <section class="panel padded pricing-faq"><h2>更多项目，不增加评审门槛。</h2>
      <p>你订阅会员，获得更多项目与容量；评审者打开链接后，可使用已登录的账号或取名参与。</p>
      <a href="${workspacePath("/guide")}" class="text-link">查看首次分享步骤 ${icon("arrow")}</a>
    </section>
    </main><footer class="site-footer"><span>如意设计 · 小爱好出品</span><a href="${workspacePath("/")}">返回首页</a></footer>`;
}

function pricingCard(name: string, badge: string, description: string, price: string, note: string,
  quota: { projects: number; bytes: number }, annual: boolean, action: string, featured = false) {
  return `<article class="panel plan-card${featured ? " featured" : ""}"><div class="plan-card-top">
    ${pill(badge, featured ? "success" : "")}<h2>${escape(name)}</h2><p class="muted">${description}</p>
    <div class="plan-price"><strong>${price}</strong><span>/${annual ? "年" : "月"}</span></div><small class="muted">${note}</small>
    </div><ul class="plan-features"><li>${icon("check")} ${quota.projects} 个项目</li>
    <li>${icon("check")} ${size(quota.bytes)} 托管空间</li><li>${icon("check")} 匿名评审与实时同步</li>
    <li>${icon("check")} 有限设计历史与逐项验收</li></ul>${action}</article>`;
}

const authScreen = path === "/account/register" ? "account-register"
  : path === "/account/forgot" || path === "/account/reset" ? "account-recovery" : "account-login";
type AuthScene = "default" | "error" | "loading" | "locked" | "expired" | "verify-sent" | "sent" | "reset" | "invalid" | "success";

function authPage(scene: AuthScene = "default", values?: Record<string, FormDataEntryValue>) {
  return path === "/account/verify" ? verificationPage() : renderAccountAuth({
    page: authScreen, scene, email: String(values?.email ?? ""), name: String(values?.name ?? ""),
    retryText: "登录尝试过于频繁，请稍后重试。",
  }, chrome);
}

function setupAuthForm(values?: Record<string, FormDataEntryValue>) {
  const form = app.querySelector<HTMLFormElement>("form[data-form]");
  if (!form) return;
  for (const input of form.querySelectorAll("input")) {
    if (input.name === "email") {
      input.maxLength = 254;
      input.autocomplete = "email";
    } else if (input.name === "name") {
      input.maxLength = 100;
      input.autocomplete = "name";
    } else if (input.type === "password") {
      input.maxLength = 1024;
      if (form.dataset.form !== "login") {
        input.minLength = 12;
        input.autocomplete = "new-password";
      }
    } else if (input.name === "remember") {
      input.checked = values?.remember === "on";
    }
  }
}

function displayAuth(scene: AuthScene, values?: Record<string, FormDataEntryValue>) {
  app.innerHTML = authPage(scene, values);
  setupAuthForm(values);
  assignReviewIds(app);
  if (scene !== "loading") {
    const title = app.querySelector<HTMLElement>(".auth-form h1");
    if (title) {
      title.tabIndex = -1;
      title.focus();
    }
  }
}

async function submitAuth(form: HTMLFormElement) {
  const action = form.dataset.form;
  const values = Object.fromEntries(new FormData(form));
  const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  if (submit.disabled) return;
  const previousError = form.querySelector(".form-error");
  previousError?.remove();
  submit.disabled = true;
  const resetToken = token;
  try {
    if (action === "login") {
      displayAuth("loading", values);
      await api("/login", "POST", { email: values.email, password: values.password, remember: values.remember === "on" });
      location.href = workspacePath("/console/projects");
    } else if (action === "register") {
      const reply = await api<{ verification?: "code" }>("/register", "POST", values);
      if (reply.verification === "code") {
        try { sessionStorage.setItem(verificationEmailKey, String(values.email)); } catch { /* The email can be entered again. */ }
        location.href = workspacePath("/account/verify");
      } else displayAuth("verify-sent", values);
    } else if (action === "forgot-password") {
      await api("/password-reset-email", "POST", values);
      displayAuth("sent");
    } else if (action === "reset-password") {
      if (values.password !== values["password-confirm"]) throw new Error("两次输入的密码不一致。");
      await api("/reset", "POST", { token: resetToken, password: values.password });
      if (resetToken === token) {
        token = "";
        displayAuth("success");
      }
    }
  } catch (error) {
    if (action === "reset-password" && resetToken !== token) return;
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if ((action === "login" && code === "bad_credentials") || (action === "register" && code === "email_registered")) {
      displayAuth("error", values);
    } else if (action === "login" && code === "account_rate_limited") {
      displayAuth("locked", values);
    } else if (action === "reset-password" && code === "invalid_mail_token") {
      token = "";
      displayAuth("invalid");
    } else {
      if (action === "login") displayAuth("default", values);
      const current = app.querySelector("form[data-form]");
      const message = document.createElement("p");
      message.className = "form-error";
      message.setAttribute("role", "alert");
      message.textContent = error instanceof Error ? error.message : "暂时无法完成请求。";
      current?.querySelector("button[type=submit]")?.before(message);
    }
  } finally {
    submit.disabled = false;
  }
}

function verificationPage() {
  if (verification === "checking") return renderAuth(`<div class="status-symbol">${icon("mail")}</div>
    <h1>正在验证邮箱</h1><p class="muted" role="status">请稍候。</p>`, chrome);
  if (verification === "verified") return renderAuth(`<div class="status-symbol">${icon("check")}</div>
    <h1>邮箱验证完成</h1><p class="muted">你的如意工作区准备好了。登录后可创建 API Key，从本地上传第一份设计。</p>
    ${link("登录后进入我的项目", "/account/login", "primary full")}`, chrome);
  if (verificationByCode) {
    let address = "";
    try { address = sessionStorage.getItem(verificationEmailKey) ?? ""; } catch { /* The email can be entered again. */ }
    return renderAuth(`<div class="status-symbol">${icon("mail")}</div>
      <h1>输入邮箱验证码</h1><p class="muted">请输入注册邮件中的 6 位验证码。</p>
      ${form("verify-code", field("email", "邮箱", "email", 'required maxlength="254" autocomplete="email"', address)
        + field("code", "验证码", "text", 'required inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}"'),
        "验证邮箱", `<div class="heading-actions">${button("验证邮箱")}<button class="button secondary" type="submit" name="resend" value="1" formnovalidate>重新发送</button></div>`)}
      <p class="auth-switch"><a class="text-link" href="${workspacePath("/account/login")}">返回登录</a></p>`, chrome);
  }
  const expired = verification === "expired";
  return renderAuth(`<div class="status-symbol">${icon("mail")}</div>
    <h1>${expired ? "验证链接已过期" : "请验证你的邮箱"}</h1>
    <p class="muted">${expired ? "这条链接已失效，请重新获取验证邮件。" : "请点击验证邮件中的链接完成邮箱验证。"}</p>
    ${verification === "failed" ? alert("暂时无法完成验证", "请稍后重新打开邮件链接，或重新发送邮件。", "danger") : ""}
    ${alert("验证后即可开始托管", "验证完成前，无法创建托管项目或 API Key。你仍然可以在本地创作。", expired ? "warning" : "info")}
    <div class="heading-actions">${dialogTrigger("resend-verification", "重新发送邮件", "primary")}</div>
    <p class="auth-switch"><a class="text-link" href="${workspacePath("/account/login")}">返回登录</a></p>
    ${dialogMarkup("resend-verification", "重新发送验证邮件", form("verification-email", email(), "发送验证邮件"))}`, chrome);
}

async function verifyFromMail() {
  if (!token) return;
  const request = ++verificationAttempt;
  const candidate = token;
  token = "";
  verification = "checking";
  app.innerHTML = verificationPage();
  let result: "verified" | "expired" | "failed" = "verified";
  try {
    await api("/verify", "POST", { token: candidate });
  } catch (error) {
    result = error instanceof Error && "code" in error && error.code === "invalid_mail_token" ? "expired" : "failed";
  }
  if (request === verificationAttempt) {
    verification = result;
    app.innerHTML = verificationPage();
  }
}

const size = (bytes: number) => `${new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(bytes / 1048576)} MiB`;

type AccountSessionRow = {
  id: string; createdAt: string; current: boolean;
  client: { browser?: string; platform?: string; device: "desktop" | "mobile" | "unknown" } | null;
};

function sessionRow(row: AccountSessionRow) {
  const label = [row.client?.browser, row.client?.platform].filter(Boolean).join(" · ") || "未知设备";
  const symbol = row.client?.device === "mobile" ? "mobile" : row.client?.device === "desktop" ? "desktop" : "history";
  const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" }).format(new Date(row.createdAt));
  return `<div class="session-row">${icon(symbol)}<div><strong>${escape(label)}</strong>
    <small>${escape(date)}${row.current ? " · 当前浏览器" : ""}</small></div>
    ${row.current ? pill("当前会话", "success") : form("revoke-session:" + row.id, "", "退出", button("退出", "quiet danger"))}</div>`;
}

function passwordChangeLabel(value?: string | null) {
  return value ? "上次修改于 " + new Intl.DateTimeFormat("zh-CN", { dateStyle: "long" }).format(new Date(value))
    : "暂无密码修改记录";
}

async function consoleContent() {
  session = await api<Session>("/session");
  if (path === "/console/membership") return membershipPage();
  if (path === "/console/orders") return ordersPage();
  if (path === "/console/account") {
    const sessions = await api<AccountSessionRow[]>("/sessions");
    return consolePage("账号设置", `${session.account.verified ? "" : notice("请先验证邮箱", "完成验证后才能上传项目和创建 API Key。")}
      <section class="panel">
        <div class="settings-row"><div><h3>个人资料</h3><p>账号名称用于项目管理，不会自动取得同名评审者的评论权限。</p></div>
        ${form("profile", field("name", "名称", "text", 'required maxlength="100"', session.account.name)
          + field("email", "邮箱", "email", 'readonly aria-readonly="true"', session.account.email,
            session.account.verified ? "已完成验证" : "尚未验证"), "保存资料",
          `<div class="inline-form-actions profile-actions">${session.account.verified ? "" : '<button class="button quiet" type="submit" name="resendVerification" value="yes" formnovalidate>重新发送验证邮件</button>'}${button("保存资料")}</div>`)}</div>
        <div class="settings-row"><div><h3>密码</h3><p>使用独立密码，并允许密码管理器帮你保存。</p></div><div><p class="muted" data-password-changed>${escape(passwordChangeLabel(session.account.passwordChangedAt))}</p>${dialogTrigger("change-password", "修改密码")}</div></div>
        <div class="settings-row"><div><h3>登录会话</h3><p>退出登录不会结束分享。丢失设备后，请及时撤销对应登录或 Key。</p></div>
          <div class="account-sessions">${sessions.map(sessionRow).join("")}
          <div class="session-actions">${form("revoke-sessions", "", "退出其他会话", sessions.some(row => !row.current)
            ? button("退出其他会话", "secondary") : '<button class="button secondary" type="submit" disabled>退出其他会话</button>')}</div></div></div>
      </section>
      ${dialogMarkup("change-password", "修改密码", form("password", password("currentPassword", "当前密码")
        + password("password", "新密码", "new-password") + password("confirmPassword", "确认新密码", "new-password"), "更新密码"),
        "先验证当前密码，再设置一个新的独立密码。")}`);

  }
  if (path === "/console/keys") {
    const keys = await api<{ id: string; name: string; prefix: string; revokedAt: string | null; lastUsedAt: string | null }[]>("/keys");
    const canCreate = session.account.verified;
    const create = canCreate ? dialogTrigger("create-key", "创建 API Key", "primary") : link("先验证邮箱", "/account/verify");
    const keyTable = table(["名称 / 前缀", "最近使用", "状态", "操作"], keys.map(row => [
      `${icon("key")} <strong>${escape(row.name)}</strong><small>${escape(row.prefix)}…</small>`,
      row.lastUsedAt ? escape(new Date(row.lastUsedAt).toLocaleString()) : "尚未使用",
      pill(row.revokedAt ? "已撤销" : "有效", row.revokedAt ? "" : "success"),
      row.revokedAt ? "" : dialogTrigger("revoke-key-" + row.id, "撤销", "quiet danger"),
    ]));
    return consolePage("API Key", `${notice("Key 只在创建时完整展示一次", "请妥善保存。你可以随时撤销，已有匿名评审不会因此结束。")}
      <section class="panel">${keys.length ? keyTable : empty("连接，从一个 Key 开始", "Key 可用于首次分享自动建项目，也可继续更新已有项目。", canCreate ? dialogTrigger("create-key", "创建第一个 Key", "primary") : create)}</section>
      <section class="panel padded"><h2>在本地插件中使用</h2><p class="key-note">Key 长期有效，直到撤销。它可管理你账号下的所有项目和分享。</p>
        ${link("打开连接指南", "/guide")}</section>
      ${canCreate ? dialogMarkup("create-key", "创建 API Key", form("create-key", field("name", "名称", "text", 'required maxlength="100" placeholder="例如：MacBook · 本地设计"'), "创建 Key"),
        "适用于你的全部项目，撤销前持续有效。") : ""}
      ${canCreate ? dialogMarkup("created-key", "你的 Key，准备好了",
        alert("请在本地插件中保存", "完整 Key 请保存在本地受保护的凭证存储。", "success")
        + '<div data-key-output data-review-id="portal-created-key"></div>'
        + `<div class="heading-actions"><button class="button secondary" type="button" data-copy-key>${icon("copy")} 复制 Key</button></div>
           <p class="muted" role="status"></p>
           ${checkbox("saved-key", "我已经妥善保存这个 Key。")}<div class="dialog-actions">${cancelDialog}
           <button class="button primary" type="button" data-close-dialog data-key-done disabled>完成</button></div>`,
        "完整 Key 仅在此展示一次。关闭后只能查看前缀，无法再次取回。") : ""}
      ${keys.filter(row => !row.revokedAt).map(row => dialogMarkup("revoke-key-" + row.id, "撤销这个 API Key？",
        notice("对应插件连接将停止", "此 Key 将不能同步、上传或发布，匿名评审继续在线。")
        + form("revoke-key:" + row.id, checkbox("confirm-revoke-" + row.id, "我确认撤销此 Key。"), "撤销 Key"), row.name)).join("")}`, create);
  }
  const projectPath = /^\/console\/projects\/([a-f0-9-]+)$/.exec(path);
  if (projectPath) {
    const data = await api<Project>("/projects/" + projectPath[1]);
    const invitation = data.shareId && data.invitation
      ? location.origin + workspacePath("/?session=") + encodeURIComponent(data.shareId) + "&hosted=1#token=" + encodeURIComponent(data.invitation)
      : undefined;
    const projectUrl = "/console/projects/" + encodeURIComponent(data.id);
    const historyView = new URLSearchParams(location.search).get("view") === "history";
    const tabs = `<nav class="tabs" aria-label="项目详情"><a href="${workspacePath(projectUrl)}" class="${historyView ? "" : "active"}">概览</a>
      <a href="${workspacePath(projectUrl)}?view=history" class="${historyView ? "active" : ""}">版本历史</a></nav>`;
    const reviewUrl = data.shareId ? "/?session=" + encodeURIComponent(data.shareId) + "&hosted=1" : "";
    const actions = dialogTrigger("rename-project", "重命名")
      + (reviewUrl ? `<a class="button primary" href="${escape(workspacePath(reviewUrl))}">${icon("eye")} 进入评审</a>` : "");
    const renameDialog = dialogMarkup("rename-project", "重命名项目", form("rename:" + data.id,
      field("name", "项目名称", "text", 'required maxlength="100"', data.name), "保存名称"));
    if (historyView) {
      const history = [...data.history].reverse().map(item => [
        projectVersion(item.number), escape(item.summary), escape(new Date(item.created).toLocaleString("zh-CN")),
        item.current ? pill("当前版", "success") : data.shareId ? link("查看版本",
          "/?session=" + encodeURIComponent(data.shareId) + "&hosted=1&revision=" + encodeURIComponent(item.id), "quiet") : pill("历史版"),
      ]);
      return consolePage(escape(data.name), tabs + `<section class="panel"><div class="panel-heading"><div><h2>版本历史</h2>
        <p>当前版及保留的历史发布版本。</p></div></div>
        ${history.length ? table(["版本", "发布说明", "发布时间", "状态"], history) : empty("暂无在线版本", "已同步到本地的记录仍可查看。")}</section>` + renameDialog, actions);
    }
    const preview = data.shareId ? data.preview : undefined;
    const pendingCleanup = data.status === "closing" || data.status === "deleting";
    const shareState = data.shareId ? "分享中" : pendingCleanup ? "清理中" : "已结束";
    const description = data.shareId ? "让大家通过同一个链接体验、讨论与验收。"
      : pendingCleanup ? "资源实际清理后，账号用量将更新。" : "邀请链接已失效，可从本地插件开启新一轮分享。";
    const warning = alert("本地已同步的记录会保留", "请先确认需要的反馈已同步。", "warning");
    const end = data.shareId ? dialogMarkup("end-share", "结束这次分享？",
      warning + confirmationForm("end-share:" + data.shareId, checkbox("confirm-end", "我确认结束分享并清理远程内容。"), "结束并清理", true),
      "邀请链接将失效，远程设计稿、评论和历史随后会被清理。", true) : "";
    const remove = data.status === "deleting" ? "" : dialogMarkup("delete-project", "删除这个项目？",
      warning + confirmationForm("delete-project:" + data.id,
        field("confirmName", "输入项目名确认", "text", 'required autocomplete="off" placeholder="' + escape(data.name) + '"')
        + hidden("projectName", data.name) + checkbox("confirm-delete", "我确认移除项目目录及远程评审内容。"),
        "删除项目", true), "项目目录及远程评审内容将删除，此操作不能撤回。", true);
    return consolePage(escape(data.name), `
      ${tabs}<div class="columns"><div data-review-id="portal-project-share-details"><section class="panel">
      <div class="detail-preview" data-review-id="portal-project-preview">
        <h2>${escape(preview?.name ?? (data.shareId ? "暂时无法加载预览" : "暂无在线预览"))}</h2>
        <p>${preview ? escape([preview.page, preview.state, preview.device].filter(Boolean).join(" / "))
          : data.shareId ? "请进入评审查看当前发布的设计稿。" : "重新分享并发布后，这里会显示新的设计稿。"}</p>
        ${preview ? `<span class="preview-label">${pill("当前发布 " + projectVersion(preview.version), "success")}</span>` : ""}
      </div>
      <div class="panel-heading"><div><h2>当前分享</h2><p>${description}</p></div>${pill(shareState, data.shareId ? "success" : pendingCleanup ? "sand" : "")}</div>
      <div class="project-share-facts">${facts([
        ["分享入口", invitation ? `<div class="invite-value project-invitation"><code>${escape(location.host + workspacePath("/?session=") + data.shareId)}</code>
          ${form("copy-invite", hidden("invitation", invitation), "复制邀请链接", `<button type="submit" class="button icon-button invite-copy" aria-label="复制邀请链接">${icon("copy")}</button>`)}</div>`
          : data.shareId ? "暂无邀请链接" : "原链接已失效"],
        ["参与者", data.shareId ? `${data.participants} 人 · ${data.requesters} 位需求提出者` : "—"],
        ["当前反馈", data.shareId ? `${data.feedback} 项需求 · ${data.awaiting} 项待验收` : pendingCleanup ? "清理中" : "已清理"],
        ["本地同步", data.shareId ? data.sync
          ? pill(`${data.sync.upToDate ? "已追平" : "有新变更"} · ${new Date(data.sync.at).toLocaleString("zh-CN")}`, data.sync.upToDate ? "success" : "sand")
          : pill("暂无同步记录") : "已同步内容保留"],
      ])}</div>
      </section></div>
      <aside class="project-detail-aside"><section class="panel padded" data-review-id="portal-project-usage"><h2>项目用量</h2>
        ${facts([["当前版本", size(data.currentBytes)], ["历史版本", size(data.historyBytes)], ["合计", size(data.totalVersionBytes)]])}</section>
      <section class="panel padded"><h2>从本地继续创作</h2><p class="key-note">使用你账号的 API Key 连接插件，验证后发布你的下一次修改。</p>
        <div class="heading-actions">${link(data.shareId ? "查看连接方式" : "查看重新分享步骤", "/guide")}</div></section>
      <section class="panel padded danger-zone"><h2>分享与项目</h2><p class="key-note">结束分享会清理远程评审内容；删除项目还会移除项目目录。</p>
        <div class="heading-actions">${end ? dialogTrigger("end-share", "结束分享", "danger") : ""}${remove ? dialogTrigger("delete-project", "删除项目", "quiet danger") : ""}</div></section>
      </aside></div>${renameDialog}${end}${remove}`, actions);

  }
  const data = await api<{ projects: Project[]; usage: { projects: number; usedBytes: number; reservedBytes: number }; limits: { projects: number; bytes: number } }>("/projects");
  const statusFilter = new URLSearchParams(location.search).get("status") ?? "";
  const statuses = [["", "全部项目"], ["active", "分享中"], ["ended", "已结束"], ["cleanup", "清理中"]];
  const visible = data.projects.filter(project => project.name.toLowerCase().includes(searchQuery().toLowerCase()) &&
    (!statusFilter || (statusFilter === "cleanup" ? ["closing", "deleting"].includes(project.status) : project.status === statusFilter)));
  const awaiting = data.projects.reduce((total, project) => total + (project.status === "active" ? project.awaiting : 0), 0);
  const projectSearch = `<form method="get" class="list-toolbar">
    <label class="search">${icon("search")}<input type="search" name="q" aria-label="搜索项目名称" placeholder="搜索项目名称" value="${escape(searchQuery())}"></label>
    <select name="status" aria-label="项目状态">${statuses.map(([value, label]) =>
      `<option value="${value}" ${value === statusFilter ? "selected" : ""}>${label}</option>`).join("")}</select>
    ${button("搜索", "secondary")}</form>`;
  const fraction = data.limits.bytes ? Math.min(100, (data.usage.usedBytes + data.usage.reservedBytes) / data.limits.bytes * 100) : 0;
  return consolePage("我的项目", `
    <div class="stats">
      ${stat("项目", `${data.usage.projects} / ${data.limits.projects}`, "包含已结束但未删除的项目")}
      ${stat("分享中", data.projects.filter(project => project.status === "active").length, "当前可访问的分享")}
      ${stat("待验收需求", awaiting, "由提出者分别确认")}
      ${stat("已用存储", size(data.usage.usedBytes), `另有 ${size(data.usage.reservedBytes)} 上传预留`)}
    </div>
    ${data.usage.projects >= data.limits.projects ? notice("项目名额已用完", "可升级会员，或删除不再使用的项目。") : ""}
    ${data.projects.length ? projectSearch : ""}
    ${visible.length ? `<div class="project-grid">${visible.map(projectCard).join("")}
      <div class="new-project-tile" data-review-id="portal-new-project-tile">${icon("plus")}<h3>下一个想法，会是什么？</h3>
        <p>从本地创作开始，分享你的设计，收集大家的想法。</p>${link("从本地分享", "/guide", "quiet")}</div></div>` :
      `<section class="panel">${data.projects.length ? empty("没有匹配的项目", "请调整项目名称或状态后重试。")
        : empty("从第一个想法开始", "在本地使用 API Key 直接分享，首次上传会自动创建项目。评审者无需注册。", link("查看首次分享步骤", "/guide", "primary"))}</section>`}
    <div class="usage-aside"><div><div class="usage-line"><span>工作区存储 · ${size(data.usage.usedBytes)} 已用</span><span>${size(data.limits.bytes)} 总额度</span></div>
      <div class="usage-track"><span style="width:${fraction}%"></span></div><p>包含当前版、历史版本与评审内容 · 预留 ${size(data.usage.reservedBytes)}</p></div>
      ${link("管理会员权益", "/console/membership")}</div>`, link("从本地分享", "/guide", "primary"));
}

const projectVersion = (number: number) => "v" + String(number).padStart(2, "0");

function projectCard(project: Project) {
  const href = "/console/projects/" + encodeURIComponent(project.id);
  const current = project.history.find(revision => revision.current);
  const status = project.status === "active" ? "分享中" : project.status === "ended" ? "已结束" : "清理中";
  return `<article class="project-card">
    <a href="${workspacePath(href)}" class="project-cover ${project.status === "active" ? "forest" : "sand"}" aria-label="${escape(project.name)}">
      <strong>${escape([...project.name][0])}</strong>${pill(status, project.status === "active" ? "success" : "")}</a>
    <div class="project-card-body"><h2><a href="${workspacePath(href)}">${escape(project.name)}</a></h2>
      <div class="project-facts"><span>${icon("history")} ${current ? projectVersion(current.number) : "—"}</span>
        <span>${icon("comment")} ${project.feedback} 条反馈</span><span>${project.awaiting ? `待验收 ${project.awaiting}` : "暂无待验收"}</span></div></div>
    <footer class="project-card-footer"><span>${current ? dateLabel(new Date(current.created).toISOString()) + " 更新 · " : ""}${size(project.totalVersionBytes)}</span>
      ${link("查看项目", href, "quiet")}</footer></article>`;
}

const money = (minor: string | number, code: string) => {
  const formatter = new Intl.NumberFormat("zh-CN", { style: "currency", currency: code });
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return formatter.format(Number(minor) / 10 ** digits);
};
const htmlMoney = (minor: string | number, code: string) => escape(money(minor, code));
const orderStatus: Record<string, string> = { paid: "已付款", pending: "付款确认中", failed: "付款失败" };
const refundStatus: Record<string, string> = { requested: "退款待审核", processing: "退款处理中", rejected: "退款未通过", failed: "退款失败", refunded: "已退款" };
const orderCycle = (row: Pick<Order, "cycle">) => row.cycle === "month" ? "月付" : "年付";
const dateLabel = (stamp?: string) => stamp ? escape(new Date(stamp).toLocaleDateString()) : "—";
const paidLabel = (row: Order) => row.refund_status ? refundStatus[row.refund_status] : orderStatus[row.status];

const facts = (rows: [string, string][]) => `<dl class="detail-list">${rows.map(([label, value]) =>
  `<dt>${escape(label)}</dt><dd>${value}</dd>`).join("")}</dl>`;

async function membershipPlans(annual: boolean, freeQuota: { projects: number; bytes: number }, purchase: PurchaseOptions) {
  const plans = await api<Plan[]>("/api/billing/plans");
  const cycle = annual ? "year" : "month";
  const interval = annual ? "年" : "月";
  const cards = plans.map((plan, index) => {
    const amount = htmlMoney(annual ? plan.annual : plan.monthly, plan.currency);
    const savings = plan.monthly * 12 - plan.annual;
    return pricingCard(plan.name, index ? "更多创作空间" : "为持续创作而设",
      index ? "让多个项目，都能从容推进。" : "给持续创作，留出更多空间。", amount,
      purchase.manualRenewal ? `按${interval}支付 · 手动续费`
        : annual && savings > 0 ? `按年支付并自动续费 · 相比月付省 ${htmlMoney(savings, plan.currency)}` : `按${interval}支付 · 自动续费`,
      plan, annual, purchase.salesEnabled ? dialogTrigger("checkout-" + plan.id, "选择" + plan.name, index ? "secondary full" : "primary full") : "", index === 0);
  });
  const checkoutDialogs = purchase.salesEnabled ? plans.map(plan => {
    const amount = htmlMoney(annual ? plan.annual : plan.monthly, plan.currency);
    return dialogMarkup("checkout-" + plan.id, "确认你的会员订阅", facts([
      ["套餐", escape(plan.name)], ["项目 / 容量", `${plan.projects} 个项目 / ${size(plan.bytes)}`],
      ["订阅周期", annual ? "1 年" : "1 个月"], ["本次应付", `<strong>${amount}</strong>`],
      ["生效规则", "首次付款核验成功后生效"], [purchase.manualRenewal ? "续费方式" : "续费扣款", purchase.manualRenewal ? "到期后手动续费" : `到期自动续费，每${interval} ${amount}，可随时关闭`],
    ]) + confirmationForm("checkout:" + plan.id, hidden("version", plan.version) + hidden("currency", plan.currency)
      + hidden("monthly", plan.monthly) + hidden("annual", plan.annual) + hidden("cycle", cycle)
      + checkbox("consent-" + plan.id, purchase.manualRenewal ? "我确认本次购买的金额和使用期限。" : "我同意按此金额和周期自动续费。"),
      "确认订单并付款"), purchase.manualRenewal ? "请确认套餐和本次付款。" : "首次付款前，确认套餐和自动续费方式。");
  }) : [];
  const free = pricingCard("免费版", "轻松开始", "把第一个想法，分享给大家。", "¥0", "无需付款 · 持续可用",
    freeQuota, annual, link("当前免费权益", "/console/projects", "secondary full"));
  return `<div class="section-heading membership-plan-heading"><div><p class="eyebrow">给接下来的创作</p><h2>选择你的会员</h2></div>
    <nav class="billing-switch" aria-label="订阅周期"><a href="${workspacePath("/console/membership")}" ${annual ? "" : 'class="active" aria-current="page"'}>按月</a>
    <a href="${workspacePath("/console/membership?cycle=year")}" ${annual ? 'class="active" aria-current="page"' : ""}>按年</a></nav></div>
    <div class="plan-grid">${free}${cards.join("")}</div>
    ${plans.length && purchase.salesEnabled ? "" : notice("暂无可购买的套餐", "免费权益仍可使用。")}
    <div class="membership-footnotes"><p>${purchase.manualRenewal ? "如需继续使用付费权益，请在到期后打开会员页面重新购买。" : "付费订阅到期时按所选周期自动续费。可在此关闭自动续费，当前权益保留到期末。"}</p>
    <p>到期或降低套餐不删除已有内容；超额时只限制新增分配，查看、评审、同步和清理继续可用。</p></div>
    ${checkoutDialogs.join("")}`;
}

function renewalDialog(membership: Membership) {
  const enable = !membership.auto_renew;
  const date = dateLabel(membership.ends_at);
  const detail = enable ? facts([
    ["预计扣款日", date],
    ["续费金额", `${htmlMoney(membership.amount_minor, membership.currency)} / ${membership.cycle === "month" ? "月" : "年"}`],
  ]) : alert("期末回到免费权益", "关闭后将在期末停止扣款。已有项目与评审保留，超出免费额度时不能新增。", "warning");
  return dialogMarkup("renewal", enable ? "开启自动续费？" : "关闭自动续费？", detail
    + confirmationForm("renewal", hidden("enable", enable) + hidden("amount", membership.amount_minor) + hidden("currency", membership.currency)
      + hidden("cycle", membership.cycle) + checkbox("renewal-confirm", enable ? "我同意按此金额和周期自动续费。" : "我已了解期末权益变化。"),
      enable ? "确认开启自动续费" : "确认关闭自动续费"),
    enable ? "当前权益仍可使用至期末。开启后，下一周期由支付服务扣款。" : `当前${membership.plan_name}仍可使用至 ${date}。`);
}

function paymentState(order: Order) {
  const confirming = Boolean(order.renewal_of) && order.status === "pending";
  const failed = order.status === "failed";
  const title = failed ? order.renewal_of ? "自动续费扣款未成功" : "付款未完成"
    : confirming ? "正在确认付款结果" : "等待完成付款";
  const description = failed ? "当前权益未改变。可继续处理同一订单。"
    : confirming ? "确认前不会增加权益，请勿重复付款。" : "请在支付页面完成付款。当前会员权益保持不变。";
  return `<section class="panel padded payment-state" data-review-id="portal-payment-status">
    <span class="status-symbol">${icon(failed ? "close" : "history")}</span><h2>${title}</h2><p class="muted">${description}</p>
    ${facts([["订单", escape(order.id)], ["套餐", escape(order.plan_name ?? order.plan_id) + " · " + orderCycle(order)],
      ["应付金额", htmlMoney(order.amount_minor, order.currency)], ["支付方式", "第三方安全支付"]])}
    <div class="heading-actions">${confirming
      ? link("刷新付款状态", "/console/membership", "primary")
      : form("resume-payment:" + order.id, "", order.renewal_of ? "更新付款方式" : failed ? "重新支付此订单" : "前往付款")}
      ${link("订单详情", "/console/orders")}</div></section>`;
}

async function membershipPage() {
  const [membership, projects, orders, purchase] = await Promise.all([
    api<Membership | null>("/api/billing/membership"),
    api<{ usage: { projects: number; usedBytes: number; reservedBytes: number }; limits: { projects: number; bytes: number } }>("/projects"),
    api<Order[]>("/api/billing/orders"),
    api<PurchaseOptions>("/api/billing/purchase-options"),
  ]);
  const active = membership && Date.parse(membership.ends_at) > Date.now();
  const annual = new URLSearchParams(location.search).get("cycle") === "year";
  const membershipName = active ? membership.plan_name : "免费版";
  const unpaid = orders.find(order => order.status !== "paid" &&
    (order.renewal_of || active ? order.id === membership?.next_order_id : true));
  const overLimit = projects.usage.projects > projects.limits.projects ||
    projects.usage.usedBytes + projects.usage.reservedBytes > projects.limits.bytes;
  return consolePage("我的会员", `<section class="membership-summary panel" data-review-id="portal-member-summary"><div>
    <p class="eyebrow">当前权益</p><h2>${escape(membershipName)} ${pill(active ? membership.auto_renew || purchase.manualRenewal ? "生效中" : "到期不续费" : "免费", "success")}</h2>
    <p class="muted">${active ? `有效至 ${dateLabel(membership.ends_at)} · ${purchase.manualRenewal ? "到期手动续费" : membership.auto_renew ? "自动续费已开启" : "已关闭自动续费"}` : "免费权益持续可用，按需升级。"}</p>
    ${active && !purchase.manualRenewal ? `<div class="heading-actions">${dialogTrigger("renewal", membership.auto_renew ? "关闭自动续费" : "开启自动续费",
      membership.auto_renew ? "secondary" : "primary")}</div>` : active ? "" : pill("评审者无需购买会员")}</div>
    <div class="membership-allowance">${stat("项目名额", `${projects.usage.projects} / ${projects.limits.projects}`, "包含已结束但未删除的项目")}
      ${stat("托管空间", `${size(projects.usage.usedBytes)} / ${size(projects.limits.bytes)}`, "包含保留历史与评审数据")}</div></section>
    ${overLimit ? alert("当前权益已超额", "已有项目保留，评审与同步继续。调整用量或升级后可继续新增。", "warning") : ""}
    ${unpaid ? paymentState(unpaid) : ""}
    ${active ? purchase.manualRenewal ? "" : renewalDialog(membership) : unpaid ? "" : await membershipPlans(annual, projects.limits, purchase)}`, link("查看订单", "/console/orders"));
}

async function ordersPage() {
  const orders = await api<Order[]>("/api/billing/orders");
  const rows = orders.map(row => [
    escape(row.id), `${escape(row.plan_name ?? row.plan_id)} · ${orderCycle(row)}`, htmlMoney(row.amount_minor, row.currency),
    dateLabel(row.created_at), pill(paidLabel(row)), dialogTrigger("member-order-" + row.id, "查看详情", "quiet"),
  ]);
  return consolePage("我的订单", `<section class="panel">${rows.length
    ? table(["订单", "套餐", "金额", "下单时间", "状态", "操作"], rows)
    : empty("暂无订单", "可以在「我的会员」查看套餐。", link("查看会员套餐", "/console/membership"))}</section>
    ${orders.map(row => dialogMarkup("member-order-" + row.id, "订阅订单",
    `${facts([["状态", pill(paidLabel(row))], ["成交套餐", escape(row.plan_name ?? row.plan_id) + " · " + orderCycle(row) + " · v" + row.plan_version],
      ["项目 / 容量", `${row.project_limit ?? "—"} 个项目 / ${row.byte_limit ? size(Number(row.byte_limit)) : "—"}`],
      ["订单金额", htmlMoney(row.amount_minor, row.currency)],
      ["权益有效期", row.starts_at && row.ends_at ? `${dateLabel(row.starts_at)} 至 ${dateLabel(row.ends_at)}` : "付款确认后生效"]])}
    ${row.status !== "paid" && (!row.renewal_of || row.status === "failed")
      ? form("resume-payment:" + row.id, "", row.renewal_of ? "更新付款方式" : "继续付款") : ""}
    ${row.refund_status ? notice(refundStatus[row.refund_status], row.rejection ?? "") : ""}
    ${row.can_refund ? form("refund:" + row.id, field("reason", "退款原因", "text", 'maxlength="500" required'), "提交全额退款申请") : ""}`, row.id)).join("")}`);
}

const operationsNav = [
  ["运营概览", "/operations/overview", "grid"], ["会员账号", "/operations/accounts", "users"],
  ["套餐与权益", "/operations/plans", "settings"], ["订阅管理", "/operations/subscriptions", "history"],
  ["订单记录", "/operations/orders", "page"], ["运营审计", "/operations/audit", "shield"],
] as const;
function operationsShell(title: string, content: string, actions = "") {
  return consolePage(title, content + '<p class="privacy-caption">仅用于会员与订阅服务；账号联系方式已脱敏，客户创作内容由用户自行管理。</p>', actions, true);
}

const searchQuery = () => new URLSearchParams(location.search).get("q") ?? "";
const operationsSearch = (label: string, auditAction = "") => `<form method="get" class="list-toolbar">
  ${auditAction ? hidden("action", auditAction) : ""}<label class="search">${escape(label)}<input type="search" name="q" value="${escape(searchQuery())}"></label>
  ${button("搜索", "secondary")}</form>`;

async function operationsPage() {
  if (path === "/operations/login") return auth("登录运营工作区", "使用独立的运维身份。", form("operator-login", email() + password(), "登录"));
  const operator = await api<{ csrf: string; email: string }>("/api/operations/session");
  operatorCsrf = operator.csrf;
  operatorEmail = operator.email;
  if (path === "/operations/orders") {
    const orders = await api<(Order & { account_id: string })[]>("/api/operations/orders?q=" + encodeURIComponent(searchQuery()));
    const rows = orders.map(row => [
      `${escape(row.id)}<small>${escape(row.account_id)}</small>`, `${escape(row.plan_name ?? row.plan_id)} · ${orderCycle(row)}`,
      htmlMoney(row.amount_minor, row.currency), dateLabel(row.created_at), pill(paidLabel(row)),
      dialogTrigger("operations-order-" + row.id, "查看详情", "quiet"),
    ]);
    return operationsShell("订单记录", operationsSearch("搜索业务订单或业务账号 ID") +
      `<section class="panel">${rows.length ? table(["订单 / 业务账号", "套餐", "金额", "日期", "状态", "操作"], rows)
        : empty("没有匹配的订单", "请调整订单号或业务账号 ID。")}</section>
      ${orders.map(row => dialogMarkup("operations-order-" + row.id, "业务订单详情", `<p>${htmlMoney(row.amount_minor, row.currency)} · ${escape(orderStatus[row.status])}</p>
      ${row.refund_status ? notice(refundStatus[row.refund_status], row.reason ?? "") : ""}
      ${row.refund_status === "requested" ? form("approve-refund:" + row.id, checkbox("approve-" + row.id, "已核对订单及全额原路退款金额。"), "同意并发起退款") +
        form("reject-refund:" + row.id, field("reason", "拒绝原因", "text", 'required maxlength="500"'), "确认拒绝退款") : ""}
      ${["processing", "failed"].includes(row.refund_status ?? "") ? form("retry-refund:" + row.id, "", "重新请求退款处理") : ""}`, row.id)).join("")}`);
  }
  if (path === "/operations/audit") {
    const plans = new URLSearchParams(location.search).get("action") === "plan.published";
    const rows = await api<{ action: string; target: string; operator_id: string; reason: string | null; created_at: string; result?: string }[]>("/api/operations/audit" + (plans ? "?action=plan.published" : ""));
    const actions: Record<string, string> = { "plan.published": "发布套餐", "order.inspected": "核查订单",
      "refund.approve": "同意退款", "refund.reject": "拒绝退款", "refund.retry": "重试退款" };
    const visible = rows.filter(row => [row.action, actions[row.action] ?? "", row.target, row.operator_id]
      .some(value => value.toLowerCase().includes(searchQuery().toLowerCase())));
    return operationsShell("运营审计", operationsSearch("搜索运维身份、动作或商业对象", plans ? "plan.published" : "") +
      `<div class="list-toolbar">${link(plans ? "清除筛选" : "仅显示套餐发布记录", plans ? "/operations/audit" : "/operations/audit?action=plan.published")}
        ${pill(plans ? "已筛选 · 套餐发布" : "运营记录只读")}</div><section class="panel">${visible.length
        ? table(["时间", "运维身份", "动作 / 商业对象", "原因", "结果"], visible.map(row => [
          escape(new Date(row.created_at).toLocaleString()), escape(row.operator_id), `${escape(actions[row.action] ?? row.action)}<small>${escape(row.target)}</small>`,
          escape(row.reason ?? "—"), pill(row.result ? row.action.startsWith("refund.") ? refundStatus[row.result] : orderStatus[row.result] ?? "已发布" : "已记录"),
        ])) : empty("没有匹配的运营记录", "请调整查询条件。")}</section>`);
  }
  if (path === "/operations/plans") {
    const [plans, quota] = await Promise.all([
      api<Plan[]>("/api/billing/plans"), api<{projects: number; bytes: number}>("/api/billing/free-quota"),
    ]);
    const edit = (plan?: Plan) => {
      const control = (name: string, label: string, type: string, rules: string, value = "") =>
        field(name, label, type, rules, value, "", `plan-${plan?.id ?? "new"}-${name}`);
      return form("preview-plan", hidden("expectedVersion", plan?.version ?? 0) +
        (plan ? hidden("id", plan.id) : control("id", "套餐标识", "text", 'required pattern="[a-z0-9-]{1,50}"')) +
        control("name", "套餐名称", "text", 'required maxlength="80"', plan?.name) +
        control("currency", "币种", "text", 'required pattern="[A-Z]{3}"', plan?.currency) +
        control("monthly", "月付金额（最小货币单位）", "number", 'min="1" required', String(plan?.monthly ?? "")) +
        control("annual", "年付金额（最小货币单位）", "number", 'min="1" required', String(plan?.annual ?? "")) +
        control("projects", "项目名额", "number", 'min="1" required', String(plan?.projects ?? "")) +
        control("bytes", "托管空间（字节）", "number", 'min="1" required', String(plan?.bytes ?? "")) +
        control("reason", "发布原因", "text", 'required maxlength="500"'), "预览发布");
    };
    const rows = [["免费版", `${quota.projects} 个`, size(quota.bytes), "免费", "—", pill("系统额度")], ...plans.map(plan => [
      escape(plan.name), `${plan.projects} 个`, size(plan.bytes),
      `${htmlMoney(plan.monthly, plan.currency)} / ${htmlMoney(plan.annual, plan.currency)}`, `v${plan.version}`,
      pill("已发布", "success") + dialogTrigger("plan-" + plan.id, "修改套餐", "quiet"),
    ])];
    return operationsShell("套餐与权益", `${planPublicationNotice ? alert(planPublicationNotice, "仅新订单使用新权益；现有已付订阅与历史订单保留成交快照。", "success") : ""}
      <section class="panel">${table(["套餐", "项目名额", "托管空间", "月付 / 年付", "版本", "状态"], rows)}</section>
      <section class="panel padded"><h2>每一笔成交，都有自己的权益快照。</h2>
      <p>新版本只应用到新订单。修改套餐不会减少已付用户当前权益，不会删除已有项目。</p>
      <p>到期回免费套餐时，已有内容与评审继续保留，超额仅限制新增分配。</p></section>
      ${plans.map(plan => dialogMarkup("plan-" + plan.id, "修改" + plan.name, edit(plan), "发布前核对新订单价格和容量。")).join("")}
      ${dialogMarkup("plan-new", "新增套餐", edit())}
      ${dialogMarkup("confirm-plan-publication", "发布套餐新版本？", '<div data-plan-preview></div>', "本次配置仅应用新订单，不修改已付权益。")}`, dialogTrigger("plan-new", "新增套餐", "primary"));
  }
  if (path === "/operations/accounts") {
    const rows = await api<{
      id: string; email: string; ends_at?: string; plan_name?: string; cycle?: Order["cycle"]; auto_renew?: boolean;
    }[]>("/api/operations/accounts?q=" + encodeURIComponent(searchQuery()));
    const active = (row: typeof rows[number]) => Boolean(row.ends_at && Date.parse(row.ends_at) > Date.now());
    const status = (row: typeof rows[number]) => active(row) ? row.auto_renew ? "生效中" : "到期不续费" : row.ends_at ? "已到期" : "免费";
    return operationsShell("会员账号", operationsSearch("搜索业务账号 ID") + `<section class="panel">${rows.length
      ? table(["业务账号", "联系邮箱", "会员套餐", "订阅状态", "有效至", "操作"], rows.map(row => [
        escape(row.id), escape(row.email), escape(active(row) ? row.plan_name : "免费版"),
        pill(status(row), active(row) ? "success" : ""), dateLabel(row.ends_at),
        dialogTrigger("account-" + row.id, "订阅详情", "quiet"),
      ])) : empty("没有匹配的会员账号", "请检查业务账号 ID。")}</section>` + rows.map(row => {
        const query = "?q=" + encodeURIComponent(row.id);
        return dialogMarkup("account-" + row.id, "会员账号", facts([
          ["会员套餐", escape(row.plan_name ?? "免费版") + (row.cycle ? " · " + orderCycle({ cycle: row.cycle }) : "")],
          ["订阅状态", pill(status(row))], ["有效至", dateLabel(row.ends_at)],
          ["续费方式", active(row) ? row.auto_renew ? "自动续费" : "到期不续费" : "—"],
        ]) + `<div class="heading-actions">${link("查看订阅", "/operations/subscriptions" + query)}
          ${link("查看订单", "/operations/orders" + query)}</div>`, row.id + " · " + row.email);
      }).join(""));
  }
  if (path === "/operations/subscriptions") {
    const rows = await api<{
      account_id: string; order_id: string; email: string; plan_name: string; plan_version: number; cycle: "month" | "year";
      starts_at: string; ends_at: string; revoked_at: string | null; auto_renew: boolean; project_limit: number; byte_limit: string;
    }[]>("/api/operations/subscriptions?q=" + encodeURIComponent(searchQuery()));
    const state = (row: typeof rows[number]) => row.revoked_at ? "权益已结束" : Date.parse(row.ends_at) <= Date.now() ? "已到期" : row.auto_renew ? "自动续费" : "到期不续费";
    return operationsShell("订阅管理", operationsSearch("搜索业务账号或来源订单 ID") + `<section class="panel">${rows.length
      ? table(["订阅 / 业务账号", "套餐 / 周期", "有效期", "续费状态", "操作"], rows.map(row => [
        `${escape(row.order_id)}<small>${escape(row.account_id)} · ${escape(row.email)}</small>`,
        `${escape(row.plan_name)} · ${orderCycle(row)}`, `${dateLabel(row.starts_at)} 至 ${dateLabel(row.ends_at)}`,
        pill(state(row)), dialogTrigger("subscription-" + row.order_id, "查看详情", "quiet"),
      ])) : empty("没有匹配的订阅", "请检查业务账号或来源订单 ID。")}</section>` + rows.map(row => {
      return dialogMarkup("subscription-" + row.order_id, "商业订阅详情", `<h3>${escape(row.plan_name)} · v${row.plan_version} · ${orderCycle(row)}</h3>
        <p>${escape(row.email)}</p><p>${dateLabel(row.starts_at)} 至 ${dateLabel(row.ends_at)} · ${state(row)}</p>
        <p>${row.project_limit} 个项目 · ${escape(size(Number(row.byte_limit)))}</p>${link("查看来源订单", "/operations/orders?q=" + encodeURIComponent(row.order_id))}`, row.account_id);
    }).join(""));
  }
  const [counts, orders] = await Promise.all([
    api<{
      accounts: number; paying_accounts: number; expiring_soon: number; previous_paying: number; new_paying: number;
      renewed: number; has_legacy_settlements: boolean; net_revenue: { currency: string; amount_minor: string }[];
      distribution: { plan_id: string; name: string; accounts: number; monthly: number; annual: number }[];
    }>("/api/operations/overview"),
    api<Order[]>("/api/operations/orders"),
  ]);
  const percent = (rate: number) => new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 }).format(rate);
  const ratio = (count: number) => percent(counts.accounts ? count / counts.accounts : 0);
  const growth = counts.previous_paying ? (counts.paying_accounts - counts.previous_paying) / counts.previous_paying : undefined;
  const revenue = counts.net_revenue.map(row => htmlMoney(row.amount_minor, row.currency)).join("<br>") || "0";
  const free = Math.max(0, counts.accounts - counts.paying_accounts);
  const distribution = [["免费版", String(free), ratio(free), "—"], ...counts.distribution.map(row =>
    [escape(row.name), String(row.accounts), ratio(row.accounts), `${row.monthly} / ${row.annual}`])];
  const recent = orders.slice(0, 5);
  return operationsShell("运营概览", `<div class="stats">
    ${stat("有效付费会员", counts.paying_accounts, `月初 ${counts.previous_paying} 位`)}
    ${stat("本月实收", revenue, counts.has_legacy_settlements ? "扣除已退款；旧订单按权益起始日计入" : "已核验支付，扣除已退款")}
    ${stat("付费转化率", ratio(counts.paying_accounts), `${counts.paying_accounts} 位付费 / ${counts.accounts} 位注册`)}
    ${stat("未来 7 天到期", counts.expiring_soon, "当前有效订阅", "highlight")}
    </div><section class="operations-banner" data-review-id="portal-commercial-summary"><div>
      <p class="eyebrow">${escape(new Intl.DateTimeFormat("zh-CN", {year: "numeric", month: "long", timeZone: "UTC"}).format(new Date()))}</p>
      <h2>让更多创作者，持续把想法做出来。</h2><p>新增付费会员 ${counts.new_paying} 位，完成续费 ${counts.renewed} 笔。<br>统计时间以 UTC 为准。</p></div>
      <strong>${growth === undefined ? "—" : (growth > 0 ? "+" : "") + percent(growth)}<small class="operations-growth-label">付费会员环比增长</small></strong>
    </section><section class="panel"><div class="panel-heading"><div><h2>会员套餐分布</h2><p>当前有效权益，不含待付款订单。</p></div>
      ${link("查看订阅", "/operations/subscriptions", "quiet")}</div>
      ${table(["套餐", "账号数量", "占比", "月付 / 年付"], distribution)}</section>
    <section class="panel"><div class="panel-heading"><h2>最近订阅订单</h2>${link("全部订单", "/operations/orders", "quiet")}</div>
      ${recent.length ? table(["订单", "套餐", "金额", "日期", "状态"], recent.map(row => [
        escape(row.id), `${escape(row.plan_name ?? row.plan_id)} · ${orderCycle(row)}`, htmlMoney(row.amount_minor, row.currency),
        dateLabel(row.created_at), pill(paidLabel(row)),
      ])) : empty("暂无订单", "支付确认后会在这里显示。")}</section>`, link("刷新统计", "/operations/overview"));
}

app.addEventListener("click", async event => {
  if (!(event.target instanceof Element)) return;
  const dialogButton = event.target.closest<HTMLButtonElement>("button[data-open-dialog]");
  const dialogId = dialogButton?.dataset.openDialog;
  if (dialogId && dialogButton) {
    if (dialogId.startsWith("operations-order-")) {
      dialogButton.disabled = true;
      try {
        await api("/api/operations/orders/" + encodeURIComponent(dialogId.slice("operations-order-".length)) + "/inspect", "POST");
      } catch (error) {
        const announcement = document.getElementById("portal-announcement")!;
        announcement.hidden = false;
        announcement.textContent = error instanceof Error ? error.message : "暂时无法打开订单。";
        return;
      } finally { dialogButton.disabled = false; }
    }
    app.querySelector<HTMLDialogElement>("#" + CSS.escape(dialogId))?.showModal();
  }
  if (event.target.closest("[data-close-dialog]")) event.target.closest("dialog")?.close();
  if (event.target.closest("[data-copy-key]")) {
    const dialog = event.target.closest("dialog");
    const key = dialog?.querySelector(".key-secret")?.textContent;
    const status = dialog?.querySelector<HTMLElement>("[role=status]");
    if (key && status) {
      try {
        await navigator.clipboard.writeText(key);
        status.textContent = "已复制 Key。";
      } catch {
        status.textContent = "请手动选择并复制 Key。";
      }
    }
  }
  const menu = event.target.closest("[data-console-menu]");
  const sidebar = app.querySelector(".console-sidebar");
  if (menu) {
    const open = sidebar?.classList.toggle("mobile-open");
    menu.setAttribute("aria-expanded", String(Boolean(open)));
  } else if (sidebar?.classList.contains("mobile-open") && !sidebar.contains(event.target)) {
    sidebar.classList.remove("mobile-open");
    app.querySelector("[data-console-menu]")?.setAttribute("aria-expanded", "false");
  }
  if (event.target.closest('[data-action="copy-install"]')) {
    const announcement = document.getElementById("portal-announcement")!;
    announcement.hidden = false;
    try {
      await navigator.clipboard.writeText("npx @littlehobby/ruyi-design mcp");
      announcement.textContent = "已复制安装命令。";
    } catch {
      announcement.textContent = "请手动选择并复制安装命令。";
    }
  }
});
function updateConfirmation(form: HTMLFormElement, submit: HTMLButtonElement) {
  if (!submit.hasAttribute("data-confirm-submit")) return;
  const confirmation = form.querySelector<HTMLInputElement>('[name="confirmName"]');
  const projectName = form.querySelector<HTMLInputElement>('[name="projectName"]');
  submit.disabled = form.matches(":invalid") || (confirmation !== null && confirmation.value !== projectName?.value);
}

app.addEventListener("input", event => {
  if (!(event.target instanceof HTMLInputElement)) return;
  const form = event.target.form;
  const submit = form?.querySelector<HTMLButtonElement>("[data-confirm-submit]");
  if (form && submit && form.dataset.submitting !== "true") updateConfirmation(form, submit);
});

app.addEventListener("change", event => {
  const input = event.target;
  if (input instanceof HTMLInputElement && input.id === "saved-key") {
    const finish = app.querySelector<HTMLButtonElement>("[data-key-done]");
    if (finish) finish.disabled = !input.checked;
  }
});

app.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  const sidebar = app.querySelector(".console-sidebar.mobile-open");
  if (!sidebar) return;
  sidebar.classList.remove("mobile-open");
  const menu = app.querySelector<HTMLButtonElement>("[data-console-menu]");
  menu?.setAttribute("aria-expanded", "false");
  menu?.focus();
});

app.addEventListener("submit", async event => {
  const target = event.target;
  if (!(target instanceof HTMLFormElement)) return;
  if (target.dataset.form && path.startsWith("/account/")) {
    event.preventDefault();
    await submitAuth(target);
    return;
  }
  if (!target.dataset.action) return;
  event.preventDefault();
  const [action, id] = target.dataset.action.split(":");
  const fieldError = target.querySelector<HTMLElement>("[role=alert]")!;
  const status = target.querySelector<HTMLElement>("[role=status]")!;
  const submit = event.submitter instanceof HTMLButtonElement ? event.submitter : target.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const values = Object.fromEntries(new FormData(target, event.submitter));
  if (submit.disabled || target.dataset.submitting) return;
  fieldError.textContent = "";
  status.textContent = "";
  submit.disabled = true;
  target.dataset.submitting = "true";
  try {
    if (action === "verify-code") {
      if (values.resend) {
        const address = target.elements.namedItem("email") as HTMLInputElement;
        if (!address.reportValidity()) return;
        await api("/verification-email", "POST", { email: address.value });
        status.textContent = "如果邮箱符合条件，新的验证码将发送到你的收件箱。";
        const code = target.elements.namedItem("code") as HTMLInputElement;
        code.value = "";
        code.focus();
      } else {
        await api("/verify", "POST", { email: values.email, code: values.code });
        try { sessionStorage.removeItem(verificationEmailKey); } catch { /* Storage may be disabled. */ }
        verification = "verified";
        displayAuth("success");
      }
    } else if (action === "verification-email") {
      await api("/verification-email", "POST", values);
      status.textContent = "如果邮箱符合条件，邮件会发送到你的收件箱。";
    } else if (action === "profile") {
      if (values.resendVerification) {
        await api("/verification-email", "POST", { email: session?.account.email });
        status.textContent = "如果邮箱符合条件，邮件会发送到你的收件箱。";
      } else {
        await api("/profile", "PATCH", { name: values.name });
        location.reload();
      }
    }
    else if (action === "password") {
      if (values.password !== values.confirmPassword) throw new Error("两次输入的密码不一致。");
      const response = await api<Pick<Session, "account">>("/password", "PUT", { currentPassword: values.currentPassword, password: values.password });
      const changed = app.querySelector("[data-password-changed]");
      if (changed) changed.textContent = passwordChangeLabel(response.account.passwordChangedAt);
      target.reset(); status.textContent = "密码已更新。";
    }
    else if (action === "reauthenticate") {
      await api("/reauthenticate", "POST", values);
      const pending = pendingReauthentication;
      pendingReauthentication = undefined;
      target.reset();
      target.closest("dialog")?.close();
      if (pending?.form.isConnected) pending.form.requestSubmit(pending.submit);
    }
    else if (action === "logout") { await api("/session", "DELETE"); location.href = workspacePath("/account/login"); }
    else if (action === "revoke-session" || action === "revoke-sessions") { await api("/sessions" + (id ? "/" + encodeURIComponent(id) : ""), "DELETE"); location.reload(); }
    else if (action === "rename") { await api("/projects/" + encodeURIComponent(id), "PATCH", { name: values.name }); location.reload(); }
    else if (action === "copy-invite") {
      await navigator.clipboard.writeText(String(values.invitation));
      status.textContent = "邀请链接已复制。";
    } else if (action === "end-share") {
      await api("/api/shares/" + encodeURIComponent(id) + "/commands", "POST", {
        protocolVersion: 1, shareId: id, operationId: browserUuid(), action: "end", synchronizedCursor: 0, discardUnsynchronized: Boolean(values.discardUnsynchronized),
      });
      location.reload();
    } else if (action === "delete-project") {
      if (values.confirmName !== values.projectName) throw new Error("请输入当前项目的完整名称。");
      await api("/projects/" + encodeURIComponent(id), "DELETE", { confirm: true, discardUnsynchronized: Boolean(values.discardUnsynchronized) });
      location.href = workspacePath("/console/projects");
    } else if (action === "create-key") {
      const key = await api<{ key: string }>("/keys", "POST", values);
      target.reset();
      target.closest("dialog")?.close();
      const dialog = app.querySelector<HTMLDialogElement>("#created-key")!;
      const output = dialog.querySelector("[data-key-output]")!;
      output.classList.add("key-secret");
      output.textContent = key.key;
      dialog.addEventListener("close", () => {
        output.textContent = "";
        output.classList.remove("key-secret");
        location.reload();
      }, { once: true });
      dialog.showModal();
    } else if (action === "revoke-key") { await api("/keys/" + encodeURIComponent(id), "DELETE"); location.reload(); }
    else if (action === "checkout") {
      const cycle = String(values.cycle);
      const selection = [id, values.version, cycle].join("/");
      const operationId = checkoutOperations.get(selection) ?? browserUuid();
      checkoutOperations.set(selection, operationId);
      const { checkoutUrl } = await api<{ checkoutUrl: string }>("/api/billing/checkout", "POST", {
        planId: id, version: Number(values.version), cycle, operationId,
        consent: values["consent-" + id] === "on",
        amount: Number(cycle === "month" ? values.monthly : values.annual), currency: values.currency,
      });
      location.href = checkoutUrl;
    } else if (action === "resume-payment") {
      const { checkoutUrl } = await api<{ checkoutUrl: string }>("/api/billing/orders/" + encodeURIComponent(id) + "/checkout", "POST");
      location.href = checkoutUrl;
    } else if (action === "sandbox-pay") {
      await api("/api/billing/sandbox/" + encodeURIComponent(id), "POST");
      location.href = workspacePath("/console/orders");
    } else if (action === "renewal") {
      const enable = values.enable === "true";
      await api("/api/billing/renewal", "PUT", {
        enable, ...(enable && { consent: { amount: Number(values.amount), currency: values.currency, cycle: values.cycle } }),
      });
      location.reload();
    } else if (action === "refund") {
      await api("/api/billing/orders/" + encodeURIComponent(id) + "/refund", "POST", { reason: values.reason });
      location.reload();
    } else if (action === "operator-login") {
      await api("/api/operations/login", "POST", values);
      location.href = workspacePath("/operations/overview");
    } else if (action === "operator-logout") {
      await api("/api/operations/session", "DELETE");
      location.href = workspacePath("/operations/login");
    } else if (action === "preview-plan") {
      const version = Number(values.expectedVersion) + 1;
      const currency = String(values.currency);
      const confirmation = app.querySelector<HTMLDialogElement>("#confirm-plan-publication")!;
      confirmation.querySelector("[data-plan-preview]")!.innerHTML = facts([
        ["新版本", escape(String(values.name)) + " · v" + version],
        ["项目 / 容量", `${Number(values.projects)} 个 / ${escape(size(Number(values.bytes)))}`],
        ["月付 / 年付", `${htmlMoney(Number(values.monthly), currency)} / ${htmlMoney(Number(values.annual), currency)}`],
        ["影响范围", "发布后新订单"], ["已有订阅", "保留原成交权益"], ["发布原因", escape(String(values.reason))],
      ]) + confirmationForm("publish-plan", Object.entries(values).map(([name, value]) => hidden(name, String(value))).join("")
        + checkbox("confirm-plan", "我确认不改写既有成交快照。"), "确认发布");
      confirmation.showModal();
    } else if (action === "publish-plan") {
      const publication = await api<{ version: number }>("/api/operations/plans/" + encodeURIComponent(String(values.id)), "POST", {
        expectedVersion: Number(values.expectedVersion), name: values.name, currency: values.currency,
        monthly: Number(values.monthly), annual: Number(values.annual), projects: Number(values.projects), bytes: Number(values.bytes), reason: values.reason,
      });
      planPublicationNotice = `${String(values.name)} · v${publication.version} 已发布`;
      target.closest("dialog")?.close();
      app.innerHTML = await operationsPage();
    } else if (action === "approve-refund" || action === "reject-refund" || action === "retry-refund") {
      await api("/api/operations/orders/" + encodeURIComponent(id) + "/refund", "POST", {
        action: action.split("-")[0], ...(values.reason && { reason: values.reason }),
      });
      location.reload();
    }
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code === "reauthentication_required" && action !== "reauthenticate") {
      const dialog = app.querySelector<HTMLDialogElement>("dialog#reauthenticate");
      if (dialog) {
        pendingReauthentication = { form: target, submit };
        dialog.querySelector("form")?.reset();
        dialog.querySelector("[role=alert]")?.replaceChildren();
        dialog.addEventListener("close", () => { pendingReauthentication = undefined; }, { once: true });
        dialog.showModal();
        return;
      }
    }
    if (action === "reauthenticate") target.reset();
    if (code === "unsynchronized_feedback" &&
        !target.querySelector('[name="discardUnsynchronized"]')) {
      fieldError.insertAdjacentHTML("afterend", checkbox("discardUnsynchronized", "我确认继续，未同步到本地的反馈将无法恢复。"));
    }
    fieldError.textContent = error instanceof Error ? error.message : "暂时无法完成请求。";
  } finally {
    delete target.dataset.submitting;
    submit.disabled = false;
    updateConfirmation(target, submit);
  }
});

async function start() {
  if (path.startsWith("/sandbox-payment/")) {
    session = await api<Session>("/session");
    const id = path.split("/").at(-1)!;
    app.innerHTML = auth("本地测试付款", "此入口不产生真实扣款。", form("sandbox-pay:" + escape(id), "", "确认模拟付款"));
    return;
  }
  if (path === "/account/verify" && !token) {
    try { verificationByCode = (await api<{ mode: "code" | "link" }>("/verification-mode")).mode === "code"; }
    catch (error) { if (!(error instanceof Error && "status" in error && error.status === 404)) throw error; }
  }
  app.innerHTML = path.startsWith("/operations/") ? await operationsPage()
    : path === "/pricing" ? await pricingPage()
    : path.startsWith("/account/") ? authPage(path === "/account/reset" ? (token ? "reset" : "invalid")
      : path === "/account/login" && new URLSearchParams(location.search).get("reason") === "expired" ? "expired" : "default")
    : path.startsWith("/console/") ? await consoleContent()
    : publicPage();
  const name = websiteTitles[path] ?? [...nav, ...operationsNav].find(([, route]) => route === path)?.[0]
    ?? (path.startsWith("/console/projects/") ? "项目详情" : undefined);
  if (name) document.title = name + " · 如意设计";
  assignReviewIds(app);
  if (path === "/") {
    void refreshHomepageMember();
    window.addEventListener("pageshow", event => {
      if (event.persisted) void refreshHomepageMember();
    });
  }
  if (path.startsWith("/account/")) setupAuthForm();
  if (path === "/account/verify") await verifyFromMail();
}
void start().catch(error => {
  if (path.startsWith("/console/") && error?.code === "account_session_invalid") {
    location.replace(workspacePath("/account/login?reason=expired"));
    return;
  }
  if (path.startsWith("/operations/") && path !== "/operations/login" && error?.code === "operator_session_invalid") {
    location.replace(workspacePath("/operations/login"));
    return;
  }
  app.innerHTML = auth("无法打开页面", escape(error.message), link("返回登录", path.startsWith("/operations/") ? "/operations/login" : "/account/login", "primary"));
});
