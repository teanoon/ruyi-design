# Asset contract v1

The source of truth is `design/manifest.json`. The generated schema is `schemas/manifest.schema.json`; the complete example is `examples/starter/design/manifest.json`.

```text
design/
  manifest.json
  tokens/tokens.css
  components/
  pages/
  showcases/
  assets/
```

Required manifest properties: `schemaVersion: 1`, `id`, `name`, and a nonempty `devices` array. Device IDs are stable and define logical `width` and `height`, independent of canvas fit scaling. IDs use letters, digits, hyphens or underscores; duplicate IDs in a collection are invalid.

Pages have `id`, `name`, optional `components` IDs, and `states`. Each state has `id`, `name` and `entries`, a device-ID map. Each entry contains `path` and optional `query` object and `hash`. Use relative HTML paths inside the design directory. Paths cannot contain traversal, hidden path segments, percent encoding, query strings or absolute URLs; encode initialization through the separate query/hash fields. The same file may initialize multiple states. Do not rely on earlier clicks or retained browser state for initial scenes.

Optional `pageNavigation` defines ordered recursive navigation nodes independently of the flat `pages` array. A node has a stable `id`, optional `pageId`, optional nonempty `name`, and optional `children`. A page node defaults its display name to the referenced page name; a pure group requires a name and nonempty children. Node IDs are unique across the whole tree; page references must exist and each page can be referenced at most once. Every node must reference a page or contain children. IDs and page/state/device identity do not depend on directory position.

```json
"pageNavigation": [
  {"id": "home-nav", "pageId": "home", "children": [
    {"id": "project-nav", "pageId": "project"}
  ]},
  {"id": "account-nav", "name": "Account", "children": [
    {"id": "settings-nav", "pageId": "settings"}
  ]}
]
```

A parent page name opens its own entry; its separate arrow expands/collapses children. No extra overview page is required. A pure group only expands/collapses. Missing or empty navigation keeps the original flat page order. Unreferenced pages are appended at root in page order. Prefer two or three levels; states and devices remain in content controls. Total count includes parent pages, while each branch count includes descendant pages only.

Search preserves matching pages and ancestor paths; clearing it restores expansion preferences. Link/comment/version navigation clears search and reveals the target in the displayed revision's tree. Expansion preferences are local to the browser and keyed by project `id` and node ID; give distinct projects distinct manifest IDs. Storage restrictions do not prevent navigation. Existing manifests need no migration; hierarchical display requires an updated workspace, and older clients may ignore the optional field. Removing the field restores flat navigation without rewriting comments or historical snapshots.

Components have `id`, `name`, `implementation` paths and `examples`; examples have `id`, `name`, and the same `entries` mapping. All applicable examples for the selected device appear in one component page. Unsupported combinations such as mobile hover can simply be omitted. Component parameters such as size or primary/secondary appearance are example metadata, not additional navigation levels.

An optional component `overview` maps device IDs to entries in the same format as `examples[].entries`. The overview document renders the device's applicable examples in manifest order in one iframe. Give each example a distinct, non-nested root in the overview's document with `data-ruyi-example="<example-id>"`. Add the root to the document after initializing its contents so review controls can find its elements. Keep `data-review-id` and form selectors stable within each example. When the same component is mounted in several examples, use unique document IDs or put the instance inside an open shadow root to isolate its DOM and interactions. An example root can expose an optional `ruyiDesignReviewState` object for capturing and restoring its own custom state.

Keep each example's direct entry valid. It retains the same example identity across revisions and is used for devices and revisions without an overview. Publication validates the overview HTML and checks the order and identity of its example roots.

Tokens have `id`, `name`, `group`, `type`, `value`, `description` and optionally `cssVariable`. Types are color, typography, spacing, radius, shadow or other. Keep group members adjacent for presentation. Keep actual CSS custom property values synchronized with the token catalog. The tool shows declared values; it does not infer the complete token graph from CSS.

Use shared CSS and ES modules for components, with `data-review-id` on stable interactive/visual elements. Page component associations assist agent impact analysis, but are not a complete static dependency graph. Page-level exceptions can remain local.

The service injects a version-1 bridge into HTML responses and leaves source HTML unchanged. Bridge envelopes contain `channel: ruyi-design`, `version: 1`, `frameId`, `type`, and optional payload. Parent and iframe check origin, window source and frame identity. Component overviews share a frame and scope the bridge's selection, markers and location to each example. Individual example entries use separate frames.

### In-place page state changes

To opt in, register `window.ruyiDesignApplyState` before the document finishes initializing. When the workspace switches between states of the same page, device, revision and HTML entry, it calls the handler with `{ stateId, query, hash }`. Render from those values and reset any state-specific state such as timers, forms or dialogs. Use the same rendering logic when initializing from the entry URL so each state can also be opened directly.

```js
applyState({ query: Object.fromEntries(new URLSearchParams(location.search)) });
window.ruyiDesignApplyState = ({ query }) => applyState({ query });
```

The handler may return immediately or await rendering. Returning `false`, throwing, timing out, or navigating the document causes the workspace to load the declared entry. The workspace updates its shareable state link on success. Use the handler arguments for the new state inside the iframe, since its document URL can retain the initial parameters. Existing pages can continue initializing entirely from their entry URL.

### Custom restoration

Optional custom restoration:

```js
window.ruyiDesignReviewState = {
  exportState() {
    return { dialogOpen: document.querySelector("dialog").open };
  },
  restoreState(state) {
    if (state.dialogOpen) document.querySelector("dialog").showModal();
  },
};
```

Only return JSON-serializable, non-sensitive state. Default capture covers URL, scroll, safe stable-ID/name form fields and focus; password, hidden and file fields are excluded. If restoration cannot reliably locate an element, it reports failure instead of guessing.

Snapshots include public HTML/CSS/JS/JSON, common images/fonts and video formats. Hidden files and `node_modules` are excluded. All prototype dependencies should reside under the design root. Browser validation checks every declared page/device and component example/device entry and fails on resource errors or JS exceptions.

Compatibility: use the first available API in this order: `window.ruyiDesignReviewState`, `window.ruyiUxaiReviewState`, `window.uxaiReviewState`. Each capture or restore calls only that API once. Immutable historical snapshots are not rewritten.
