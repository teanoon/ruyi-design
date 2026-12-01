import { mountTeamReview } from "../components/team-review/app.js";
import { renderShowcase } from "./showcase.js";

const params = new URLSearchParams(location.search);
const id = params.get("component");
const device = params.get("device");
const response = await fetch(new URL("../manifest.json", import.meta.url));
const manifest = await response.json();
const component = manifest.components.find(component => component.id === id);
const team = id === "team-collaboration";
const sheet = document.querySelector(".examples");
document.querySelector("h1").textContent = component.name + "总览";
document.querySelector("main").classList.toggle("team", team);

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
  content.className = "example-content";
  const root = content.attachShadow({ mode: "open" });
  const stylesheet = document.createElement("link");
  stylesheet.rel = "stylesheet";
  stylesheet.href = new URL(team ? "../components/team-review/styles.css" : "../components/styles.css", import.meta.url).href;
  const style = document.createElement("style");
  style.textContent = team
    ? ".workspace { height: 620px; min-height: 0 } .modal[open] { position: relative; margin: 14px auto; width: min(440px, calc(100% - 28px)) }"
    : ".showcase { margin: 0; padding: 0 } .showcase > :not(.showcase-stage) { display: none } .showcase-stage { margin: 0; padding: 0; border: 0 }";
  // The overrides follow the product stylesheet in the cascade.
  root.append(stylesheet, style);
  section.append(heading, content);
  sheet.append(section);
  if (team) {
    const app = document.createElement("div");
    app.id = "team-app";
    const toast = document.createElement("div");
    toast.id = "announcement";
    toast.className = "toast";
    toast.setAttribute("role", "status");
    toast.hidden = true;
    root.append(app, toast);
    section.ruyiDesignReviewState = mountTeamReview(root, entry.query.state, { inlineDialogs: true });
  } else {
    const app = document.createElement("div");
    app.id = "app";
    root.append(app);
    renderShowcase(app, id, entry.query?.state ?? example.id, "ruyi-navigation-" + example.id);
  }
}
