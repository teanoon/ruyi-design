import { bindShortcuts, isShortcutAction, type ShortcutAction } from "../../contracts/shortcuts.js";
import { BRAND, BRAND_COLORS } from "../../contracts/brand.js";
import { exampleAttribute, isBridgeMessage, type BridgeMessage, type PreviewState, type StateRequest } from "../../contracts/bridge.js";
import { HOSTED_PREVIEW_QUERY, previewHtmlCacheParam } from "../../contracts/urls.js";
import { browserUuid } from "../uuid.js";

declare global {
  interface Window {
    __RUYI_DESIGN_CONFIG__?: { origin: string; sessionId: string; previewHtmlCacheScope?: string };
    ruyiDesignApplyState?: (state: PreviewState) => void | boolean | Promise<void | boolean>;
    ruyiUxaiReviewState?: Window["ruyiDesignReviewState"];
    uxaiReviewState?: Window["ruyiDesignReviewState"];
    ruyiDesignReviewState?: {
      exportState: () => unknown;
      restoreState: (state: unknown) => void | Promise<void>;
    };
  }
}
const config = window[BRAND.configGlobal];
const stateApi = () => window.ruyiDesignReviewState ?? window.ruyiUxaiReviewState ?? window.uxaiReviewState;
if (config && window.parent !== window) {
  const frameId = window.name;
  const documentId = browserUuid();
  let appliedEntry: { document: URL; href: string } | undefined;
  let applyingState = false;
  function entryUrl() {
    const actual = new URL(location.href);
    const entry = appliedEntry;
    if (!entry || actual.pathname !== entry.document.pathname || actual.search !== entry.document.search)
      return actual;
    // The effective entry also works in the opaque gateway frame, where changing the document URL can fail.
    const effective = new URL(entry.href);
    if (actual.hash !== entry.document.hash) effective.hash = actual.hash;
    return effective;
  }
  function reviewedUrl() {
    const url = entryUrl();
    url.searchParams.delete(HOSTED_PREVIEW_QUERY);
    if (url.searchParams.get(previewHtmlCacheParam) === config?.previewHtmlCacheScope)
      url.searchParams.delete(previewHtmlCacheParam);
    return url;
  }
  let mode = "experience";
  let exampleIds: ReadonlySet<string> | undefined;
  let exampleObserver: MutationObserver | undefined;
  const exampleSelector = `[${exampleAttribute}]`;
  type StateApi = NonNullable<Window["ruyiDesignReviewState"]>;
  type ExampleRoot = HTMLElement & { ruyiDesignReviewState?: StateApi };
  function exampleRoot(id: unknown): ExampleRoot | undefined {
    if (typeof id !== "string" || !exampleIds?.has(id)) return;
    const roots = document.querySelectorAll<ExampleRoot>(`[${exampleAttribute}="${CSS.escape(id)}"]`);
    if (roots.length === 1 && !roots[0].parentElement?.closest(exampleSelector)) return roots[0];
  }
  function composedElements(event: Event) {
    return event.composedPath().filter((node): node is Element => node instanceof Element);
  }
  function owningExample(element: Element): Element | undefined {
    let current: Element | null = element;
    while (current) {
      if (current.hasAttribute(exampleAttribute)) return current;
      const tree = current.getRootNode();
      current = current.parentElement ?? (tree instanceof ShadowRoot ? tree.host : null);
    }
  }
  function scopedElements(root: ExampleRoot, selector: string): Element[] {
    const sites = [root, ...root.querySelectorAll("*")];
    const matches = [...(root.matches(selector) ? [root] : []), ...root.querySelectorAll(selector)];
    function visitShadow(site: Element) {
      const tree = site.shadowRoot;
      if (!tree) return;
      matches.push(...tree.querySelectorAll(selector));
      tree.querySelectorAll("*").forEach(visitShadow);
    }
    sites.forEach(visitShadow);
    return matches.filter(element => owningExample(element) === root);
  }
  function anchorElement(anchor: { selector?: string; reviewId?: string; tag?: string }, root?: ExampleRoot) {
    const query = root && anchor.reviewId
      ? `[data-review-id="${CSS.escape(anchor.reviewId)}"]` : anchor.selector;
    if (typeof query !== "string" || !query) return;
    const matches = root ? scopedElements(root, query) : [...document.querySelectorAll(query)];
    const element = matches[0];
    if (matches.length === 1 && (!anchor.reviewId || element.getAttribute("data-review-id") === anchor.reviewId) &&
        (!anchor.tag || element.tagName.toLowerCase() === anchor.tag.toLowerCase())) return element;
  }
  function selectedElement(event: Event) {
    const path = composedElements(event);
    const element = path[0];
    if (!element) return;
    const id = exampleIds && path.find(node => node.hasAttribute(exampleAttribute))?.getAttribute(exampleAttribute);
    const root = exampleRoot(id);
    if (exampleIds && (!root || !path.includes(root))) return;
    return { element, root, id };
  }
  let allowedShortcuts = new Set<ShortcutAction>();
  let start: { x: number; y: number } | undefined;
  const send = (type: BridgeMessage["type"], payload?: any) =>
    window.parent.postMessage(
      { channel: BRAND.bridgeChannel, version: 1, frameId, type, payload },
      config.origin,
    );
  const outline = document.createElement("div");
  outline.setAttribute(BRAND.overlayAttribute, "");
  outline.setAttribute("aria-hidden", "true");
  const topLayer = typeof outline.showPopover === "function";
  if (topLayer) outline.setAttribute("popover", "manual");
  outline.style.cssText =
    `all:initial;position:fixed;inset:auto;margin:0;max-width:none;max-height:none;pointer-events:none;border:2px solid ${BRAND_COLORS.primary};background:${BRAND_COLORS.primary}14;z-index:2147483647;display:none;box-sizing:border-box`;
  let highlighted: Element | undefined;
  const visible = (target: Element) => target.getClientRects().length > 0 &&
    target.checkVisibility?.({ visibilityProperty: true }) !== false;
  const hide = () => {
    highlighted = undefined;
    if (topLayer && outline.matches(":popover-open")) outline.hidePopover();
    outline.style.display = "none";
  };
  const show = (r: { x: number; y: number; width: number; height: number }, deleted = false, target?: Element) => {
    // A modal makes nodes outside its DOM subtree inert. Keep the helper in
    // that subtree, then promote it without moving the prototype's elements.
    const host = target?.closest("dialog:modal") ?? document.body;
    if (outline.parentElement !== host) {
      hide();
      host.append(outline);
    }
    highlighted = target;
    outline.textContent = deleted ? "此处已删除" : "";
    Object.assign(outline.style, {
      display: "block",
      left: r.x + "px",
      top: r.y + "px",
      width: r.width + "px",
      height: r.height + "px",
      borderStyle: deleted ? "dashed" : "solid",
      borderColor: deleted ? BRAND_COLORS.deletion : BRAND_COLORS.primary,
      background: deleted ? "#f59e0b14" : `${BRAND_COLORS.primary}14`,
      color: "#78500b",
      font: "600 12px/1.5 system-ui, sans-serif",
      padding: deleted ? "6px" : "0",
    });
    if (topLayer && !outline.matches(":popover-open")) outline.showPopover();
  };
  const pins = document.createElement("div"); pins.setAttribute(BRAND.overlayAttribute, ""); pins.setAttribute("aria-label", "元素讨论编号");
  if (typeof pins.showPopover === "function") pins.setAttribute("popover", "manual");
  pins.style.cssText = "all:initial;position:fixed;inset:0;margin:0;padding:0;border:0;width:100vw;height:100vh;max-width:none;max-height:none;background:transparent;pointer-events:none;overflow:hidden;z-index:2147483646";
  let markerTargets: { target: Element; button: HTMLButtonElement }[] = [];
  function positionMarkers() {
    for (const { target, button } of markerTargets) {
      const rect = target.getBoundingClientRect(); const shown = mode !== "experience" && visible(target) && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
      button.style.display = shown ? "flex" : "none";
      if (shown) { button.style.left = Math.min(innerWidth - 26, Math.max(3, rect.right - 9)) + "px"; button.style.top = Math.min(innerHeight - 26, Math.max(3, rect.top - 9)) + "px"; }
    }
  }
  function renderMarkers(markers: any[]) {
    pins.replaceChildren(); markerTargets = [];
    if (!pins.isConnected) document.body.append(pins);
    for (const marker of markers.slice(0, 5000)) {
      if (typeof marker.id !== "string" || marker.id.length > 80 || !/^\d{2,4}$/.test(marker.number) || !marker.anchor) continue;
      try {
        const root = exampleRoot(marker.exampleId);
        if (exampleIds && !root) continue;
        const target = anchorElement(marker.anchor, root);
        if (!target || target.closest(`[${BRAND.overlayAttribute}]`)) continue;
        const button = document.createElement("button"); button.type = "button"; button.dataset.ruyiDiscussion = marker.id; button.textContent = marker.number; button.setAttribute("aria-label", `查看讨论 ${marker.number}`);
        if (root) button.dataset.ruyiDiscussionExample = marker.exampleId;
        button.style.cssText = `all:initial;position:absolute;display:flex;align-items:center;justify-content:center;box-sizing:border-box;width:24px;height:24px;border-radius:50%;border:2px solid white;background:${BRAND_COLORS.primary};color:white;font:11px/1.5 system-ui,sans-serif;box-shadow:0 1px 5px #213d3033;pointer-events:auto;cursor:pointer`;
        button.onfocus = () => { button.style.outline = "2px solid white"; }; button.onblur = () => { button.style.outline = "none"; };
        pins.append(button); markerTargets.push({ target, button });
      } catch { /* Stale or ambiguous anchors never guess an element. */ }
    }
    if (pins.hasAttribute("popover") && !pins.matches(":popover-open")) pins.showPopover();
    positionMarkers();
  }
  window.addEventListener("scroll", positionMarkers, true); window.addEventListener("resize", positionMarkers);
  const key = (e: Element) =>
    e.getAttribute("data-review-id")
      ? `[data-review-id="${CSS.escape(e.getAttribute("data-review-id")!)}"]`
      : exampleIds && e.hasAttribute(exampleAttribute)
        ? `[${exampleAttribute}="${CSS.escape(e.getAttribute(exampleAttribute)!)}"]`
        : e.id
        ? `#${CSS.escape(e.id)}`
        : e.getAttribute("name")
          ? `${e.tagName.toLowerCase()}[name="${CSS.escape(e.getAttribute("name")!)}"]`
          : undefined;
  function selector(e: Element): string {
    const k = key(e);
    if (k) return k;
    const p = e.parentElement;
    return p
      ? `${selector(p)} > ${e.tagName.toLowerCase()}:nth-child(${[...p.children].indexOf(e) + 1})`
      : e.tagName.toLowerCase();
  }
  function capturedFields(root?: ExampleRoot) {
    const inputs = "input,textarea,select";
    return (root ? scopedElements(root, inputs) : [...document.querySelectorAll(inputs)])
      .filter(e => !["password", "file", "hidden"].includes((e as HTMLInputElement).type))
      .flatMap(e => {
        const selector = key(e);
        return selector ? [{ selector, value: (e as HTMLInputElement).value, checked: (e as HTMLInputElement).checked }] : [];
      });
  }
  function capture(root?: ExampleRoot) {
    const url = reviewedUrl();
    const examples = !root && exampleIds ? [...exampleIds].flatMap(id => {
      const example = exampleRoot(id);
      return example ? [{ id, fields: capturedFields(example), custom: example.ruyiDesignReviewState?.exportState() }] : [];
    }) : undefined;
    return {
      path: url.pathname,
      query: url.search,
      hash: url.hash,
      scroll: { x: scrollX, y: scrollY },
      fields: examples ? [] : capturedFields(root),
      focus: !exampleIds && document.activeElement ? key(document.activeElement) : undefined,
      custom: root ? root.ruyiDesignReviewState?.exportState() : stateApi()?.exportState(),
      ...(examples ? { examples } : {}),
    };
  }
  function selectElement(selection: NonNullable<ReturnType<typeof selectedElement>>) {
    const { element, root, id } = selection;
    const rect = element.getBoundingClientRect();
    show(rect, false, element);
    send("selection", {
      anchor: {
        kind: "element",
        selector: selector(element),
        reviewId: element.getAttribute("data-review-id"),
        tag: element.tagName,
        text: (element.textContent ?? "").trim().slice(0, 300),
        role: element.getAttribute("role"),
        ancestors: [element.parentElement, element.parentElement?.parentElement]
          .filter((parent): parent is HTMLElement => !!parent && parent !== document.body && parent !== document.documentElement)
          .map(parent => ({ selector: selector(parent), tag: parent.tagName, reviewId: parent.getAttribute("data-review-id") })),
        rect: { x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height },
      },
      url: reviewedUrl().href,
      viewport: { width: innerWidth, height: innerHeight },
      state: capture(root),
      ...(root ? { exampleId: id } : {}),
    });
  }
  async function restoreFields(s: any, root?: ExampleRoot) {
    if (s.failed) return false;
    let restored = true;
    for (const f of s.fields ?? []) {
      const matches = root ? scopedElements(root, f.selector) : [...document.querySelectorAll(f.selector)];
      if (matches.length !== 1) { restored = false; continue; }
      const e = matches[0] as HTMLInputElement;
      if (["password", "file", "hidden"].includes(e.type)) continue;
      e.value = f.value;
      if (typeof f.checked === "boolean") e.checked = f.checked;
      e.dispatchEvent(new Event("input", { bubbles: true }));
      e.dispatchEvent(new Event("change", { bubbles: true }));
    }
    if (s.custom !== undefined) {
      const api = root ? root.ruyiDesignReviewState : stateApi();
      if (api) await api.restoreState(s.custom);
      else restored = false;
    }
    return restored;
  }
  let measuring = false;
  let lastHeight = 0;
  let measureScheduled = false;
  const reportSize = () => {
    if (!measuring || measureScheduled) return;
    measureScheduled = true;
    setTimeout(() => {
      measureScheduled = false;
      const dialogs = [...document.querySelectorAll("dialog[open]")].map(e => e.getBoundingClientRect().height + 48);
      const body = document.body.getBoundingClientRect();
      // body.scrollHeight can report the iframe viewport itself, preventing shrink.
      // Measure laid-out content instead, excluding the fixed review overlay.
      const bottoms = [...document.body.children]
        .filter(e => !e.hasAttribute(BRAND.overlayAttribute) && getComputedStyle(e).position !== "fixed")
        .map(e => e.getBoundingClientRect().bottom - body.top + parseFloat(getComputedStyle(e).marginBottom || "0"));
      const height = Math.min(7680, Math.max(160, Math.ceil(body.height), ...bottoms.map(Math.ceil), ...dialogs));
      if (height !== lastHeight) { lastHeight = height; send("resize", { height }); }
    });
  };
  const loaded = () => {
    document.body.append(outline);
    const style = document.createElement("style");
    style.textContent = `[${BRAND.overlayAttribute}]::backdrop{background:transparent!important;pointer-events:none!important}`;
    document.head.append(style);
    // Ignore our own mutations to avoid observer/render loops.
    new MutationObserver(records => {
      if (!highlighted || !records.some(record => record.target !== outline &&
        !(record.type === "childList" && [...record.addedNodes, ...record.removedNodes].every(node => node === outline)))) return;
      if (!highlighted.isConnected || !visible(highlighted)) hide();
    }).observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ["open", "hidden", "style", "class"] });
    send("ready", { documentId, canApplyState: typeof window.ruyiDesignApplyState === "function" });
  };
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", loaded, { once: true });
  else loaded();
  async function applyState(request: StateRequest) {
    if (typeof request?.id !== "string" || request.documentId !== documentId) return;
    const respond = (ok: boolean) => send("state-applied", { id: request.id, documentId, ok });
    const apply = window.ruyiDesignApplyState;
    const current = entryUrl();
    if (applyingState || !apply || !request.state || request.from !== current.href) return respond(false);

    applyingState = true;
    hide();
    const beforeApply = location.href;
    try {
      const target = new URL(request.to);
      if (target.origin !== current.origin || target.pathname !== current.pathname)
        return respond(false);
      const applied = await apply(request.state);
      if (applied === false || location.href !== beforeApply) return respond(false);
      appliedEntry = { document: new URL(beforeApply), href: target.href };
      respond(true);
    } catch {
      respond(false);
    } finally {
      applyingState = false;
    }
  }
  window.addEventListener("message", async (event) => {
    if (
      event.source !== window.parent ||
      event.origin !== config.origin ||
      !isBridgeMessage(event.data) ||
      event.data.frameId !== frameId
    )
      return;
    const m = event.data;
    if (m.type === "apply-state") return applyState(m.payload);
    if (m.type === "examples" && Array.isArray(m.payload) && m.payload.every(id => typeof id === "string")) {
      exampleIds = new Set(m.payload);
      exampleObserver?.disconnect();
      const check = () => {
        if (![...exampleIds!].every(id => exampleRoot(id))) return;
        exampleObserver?.disconnect();
        send("examples-ready", { documentId });
      };
      exampleObserver = new MutationObserver(check);
      exampleObserver.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: [exampleAttribute] });
      check();
    }
    if (m.type === "measure" && !measuring) {
      measuring = true;
      const style = document.createElement("style");
      style.textContent = "html,body{min-height:0!important;height:auto!important}";
      document.head.append(style);
      new ResizeObserver(reportSize).observe(document.body);
      new MutationObserver(reportSize).observe(document.body, { subtree: true, childList: true, attributes: true });
      document.fonts.ready.then(reportSize);
      document.addEventListener("load", reportSize, true);
      reportSize();
    }
    if (m.type === "shortcuts" && Array.isArray(m.payload)) {
      allowedShortcuts = new Set(m.payload.filter(isShortcutAction));
    }
    if (m.type === "mode") {
      mode = m.payload;
      hide(); positionMarkers();
    }
    if (m.type === "markers" && Array.isArray(m.payload)) renderMarkers(m.payload);
    if (m.type === "capture") {
      try {
        send("captured", capture());
      } catch {
        send("captured", { failed: true });
      }
    }
    if (m.type === "restore") {
      try {
        const s = m.payload;
        if (s.failed) throw new Error("State capture failed");
        const root = exampleRoot(s.exampleId);
        if (exampleIds && s.exampleId !== undefined && !root) throw new Error("Unknown example");
        let restored = await restoreFields(s, root);
        if (exampleIds && !root) {
          for (const example of s.examples ?? []) {
            const scope = exampleRoot(example.id);
            if (!scope || !await restoreFields(example, scope)) restored = false;
          }
        }
        if (!root && s.hash) location.hash = s.hash;
        if (!root && s.focus)
          (document.querySelector(s.focus) as HTMLElement | null)?.focus();
        if (!root) scrollTo(s.scroll?.x ?? 0, s.scroll?.y ?? 0);
        send("restored", { ok: restored });
      } catch {
        send("restored", { ok: false });
      }
    }
    if (m.type === "styles") {
      history.replaceState(
        null,
        "",
        entryUrl().href.replace(/\/r\/[^/]+\//, `/r/${m.payload.revisionId}/`),
      );
      appliedEntry = undefined;
      const stylesheet = 'link[rel="stylesheet"]';
      const links = [...document.querySelectorAll(stylesheet)];
      for (const id of exampleIds ?? []) {
        const root = exampleRoot(id);
        if (root) links.push(...scopedElements(root, stylesheet));
      }
      for (const link of new Set(links))
        if (link instanceof HTMLLinkElement) link.href = link.href.replace(
          /\/r\/[^/]+\//,
          `/r/${m.payload.revisionId}/`,
        );
    }
    if (m.type === "locate") {
      try {
        const a = m.payload.deletion ?? m.payload;
        const root = exampleRoot(m.payload.exampleId);
        const e = !exampleIds || root ? anchorElement(a, root) : undefined;
        if (!e || !visible(e)) {
          hide();
          send("located", { ok: false });
          return;
        }
        e.scrollIntoView({ block: "center" });
        const deleted = !!m.payload.deletion;
        show(e.getBoundingClientRect(), deleted, e);
        send("located", { ok: true, kind: deleted ? "deleted" : "element" });
      } catch {
        hide();
        send("located", { ok: false });
      }
    }
  });
  document.addEventListener(
    "pointermove",
    (e) => {
      if (mode === "experience" || mode === "readonly" || e.target instanceof Element && e.target.closest(`[${BRAND.overlayAttribute}]`)) return;
      if (mode === "region" && start)
        show({
          x: Math.min(start.x, e.clientX),
          y: Math.min(start.y, e.clientY),
          width: Math.abs(e.clientX - start.x),
          height: Math.abs(e.clientY - start.y),
        });
      else {
        const target = exampleIds ? composedElements(e)[0] : e.target;
        if (target instanceof Element) show(target.getBoundingClientRect(), false, target);
      }
    },
    true,
  );
  document.addEventListener(
    "pointerdown",
    (e) => {
      // A select/input takes native focus on pointerdown, before our click
      // selection message reaches the comment composer. Suppress that default
      // in element mode as well as prototype pointer handlers.
      if (mode === "element" || mode === "readonly") {
        e.preventDefault();
        e.stopImmediatePropagation();
        // Native disabled controls suppress clicks. They are still reviewable.
        if (exampleIds && mode === "element" && !applyingState && e.button === 0) {
          const selection = selectedElement(e);
          const disabled = selection?.element.closest(":disabled");
          if (selection && disabled) selectElement({ ...selection, element: disabled });
        }
      }
      if (mode === "region") {
        start = { x: e.clientX, y: e.clientY };
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );
  document.addEventListener(
    "pointerup",
    (e) => {
      if (mode !== "region" || !start) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const r = {
        x: Math.min(start.x, e.clientX) + scrollX,
        y: Math.min(start.y, e.clientY) + scrollY,
        width: Math.abs(e.clientX - start.x),
        height: Math.abs(e.clientY - start.y),
      };
      start = undefined;
      send("selection", {
        anchor: { kind: "region", rect: r },
        url: reviewedUrl().href,
        viewport: { width: innerWidth, height: innerHeight },
        state: capture(),
      });
    },
    true,
  );
  document.addEventListener(
    "click",
    (e) => {
      if (mode === "experience") return;
      const pin = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-ruyi-discussion]") : null;
      if (pin && pins.contains(pin)) { e.preventDefault(); e.stopImmediatePropagation(); send("discussion", { id: pin.dataset.ruyiDiscussion, exampleId: pin.dataset.ruyiDiscussionExample }); return; }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (applyingState || mode !== "element" || !(e.target instanceof Element)) return;
      const target = exampleIds ? selectedElement(e) : { element: e.target, root: undefined, id: undefined };
      if (!target) { hide(); return; }
      if (exampleIds && target.element.closest(":disabled")) return;
      selectElement(target);
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      const target = exampleIds ? composedElements(e)[0] : e.target;
      if (mode === "readonly" && target instanceof HTMLElement && target.matches("input,textarea,select,[contenteditable]")) {
        if (e.key !== "Tab" && !((e.ctrlKey || e.metaKey) && ["a", "c"].includes(e.key.toLowerCase()))) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }
      if (e.key === "Escape") {
        start = undefined;
        hide();
      }
      if (
        mode === "element" &&
        e.key === "Enter" &&
        e.target instanceof HTMLElement
      ) {
        e.preventDefault();
        if (target instanceof HTMLElement) target.click();
      }
    },
    true,
  );
  document.addEventListener("beforeinput", e => {
    if (mode === "readonly") { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  document.addEventListener("submit", e => {
    if (mode === "readonly") { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  // Re-promote on the next selection after another top-layer element opens.
  // Do not hide/show on every pointermove, which would churn the top layer.
  for (const event of ["beforetoggle", "close"]) {
    document.addEventListener(event, e => {
      if (e.target instanceof Element && e.target !== outline &&
        e.target.matches("dialog,[popover]")) hide();
    }, true);
  }
  bindShortcuts(window, () => ({ preview: mode === "experience", inCanvas: true }), action => {
    if (!allowedShortcuts.has(action)) return false;
    send("shortcut", { action, id: browserUuid() });
    return true;
  });

}
