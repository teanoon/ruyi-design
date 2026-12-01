import { renderExample } from "./example.js";

const params = new URLSearchParams(location.search);
const id = params.get("component");
const device = params.get("device");
const response = await fetch(new URL("../manifest.json", import.meta.url));
const manifest = await response.json();
const component = manifest.components.find(component => component.id === id);
const sheet = document.querySelector(".examples");
document.querySelector("h1").textContent = component.name + "总览";

for (const example of component.examples) {
  const entry = example.entries[device];
  if (!entry) continue;
  const section = document.createElement("section");
  section.className = "example";
  section.dataset.ruyiExample = example.id;
  const heading = document.createElement("h2");
  heading.id = "example-" + example.id;
  heading.textContent = example.name;
  section.setAttribute("aria-labelledby", heading.id);
  const content = document.createElement("div");
  const root = content.attachShadow({ mode: "open" });
  const stylesheet = document.createElement("link");
  stylesheet.rel = "stylesheet";
  stylesheet.href = new URL("../components/shared.css", import.meta.url).href;
  const style = document.createElement("style");
  style.textContent = `
    .project-dialog { position: static; width: 100%; max-width: 460px; margin: 12px 0 0; box-shadow: none; }
    .initial-focus input:not(:disabled) { border-color: var(--color-primary); box-shadow: 0 0 0 3px var(--color-primary-soft); }
    .showcase-result:empty { display: none; }
  `;
  const stage = document.createElement("div");
  stage.id = "example";
  const result = document.createElement("p");
  result.id = "result";
  result.className = "showcase-result";
  result.setAttribute("role", "status");
  root.append(stylesheet, style, stage, result);
  section.append(heading, content);
  // Build each initial state while detached so an error or dialog cannot
  // take focus from the other examples when opening the overview.
  section.ruyiDesignReviewState = renderExample(root, id, entry.query?.state ?? "default", { inline: true });
  sheet.append(section);
}
