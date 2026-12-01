import { componentExample } from "./components/examples.js";
import { mountPageNavigation } from "./components/page-navigation.js";
import { button, escapeHtml, sampleNavigation, samplePages } from "./components/ui.js";
import { mountTeamReview } from "./components/team-review/app.js";
import componentExamples from "./component-examples.js";

const params = new URLSearchParams(location.search);
const id = params.get("component");
const device = params.get("device");
const component = componentExamples[id];
const examples = component.devices[device];
const sheet = document.getElementById("examples");
const demo = document.querySelector(".demo");
const locate = document.getElementById("locate");
const status = document.getElementById("location-status");
const selectedLabel = document.getElementById("selected-example");
const main = document.querySelector("main");
document.querySelector("h1").textContent = component.name + "总览";
document.title = "如意设计 · " + component.name + "总览";
if (id === "team-collaboration") main.classList.add("scene-layout");

function scopeIds(root, prefix) {
  const ids = new Map();
  for (const element of root.querySelectorAll("[id]")) {
    const scoped = prefix + "-" + element.id;
    ids.set(element.id, scoped);
    element.id = scoped;
  }
  for (const attribute of ["for", "aria-describedby", "aria-labelledby", "aria-controls"]) {
    for (const element of root.querySelectorAll("[" + attribute + "]")) {
      element.setAttribute(attribute, element.getAttribute(attribute).split(/\s+/)
        .filter(Boolean).map((ref) => ids.get(ref) ?? ref).join(" "));
    }
  }
}

function addTeamScene(sample, example) {
  const host = document.createElement("div");
  host.className = "team-scene";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <link rel="stylesheet" href="./components/team-review/styles.css">
    <style>
      .workspace { height: 620px; min-height: 0; }
      .modal[open] { position: relative; box-sizing: border-box; margin: 14px auto; width: min(440px, calc(100% - 28px)); }
    </style>
    <div id="team-app"></div><div id="announcement" class="toast" role="status" hidden></div>`;
  sample.append(host);
  mountTeamReview(root, example.state, { inlineDialogs: true });
}

let selected;
const pin = document.createElement("button");
pin.type = "button";
pin.className = "marker";
pin.textContent = "01";
pin.addEventListener("click", () => {
  demo.scrollIntoView({ block: "nearest" });
  locate.focus({ preventScroll: true });
});

function select(example, section) {
  selected?.section.classList.remove("located");
  selected = { example, section };
  status.textContent = "";
  selectedLabel.textContent = "01 · " + example.name;
  pin.setAttribute("aria-label", "查看「" + example.name + "」的演示评论");
  section.querySelector(".section-heading").append(pin);
  locate.disabled = false;
}

for (const example of examples) {
  const { id: stateId, name, state } = example;
  const title = "example-" + stateId;
  const section = document.createElement("section");
  section.className = "example";
  section.dataset.example = stateId;
  section.dataset.reviewId = id + "-" + stateId;
  section.setAttribute("aria-labelledby", title);
  section.innerHTML = `
    <div class="section-heading"><h2 id="${title}">${escapeHtml(name)}</h2></div>
    <div class="sample"></div>
    ${button("选择此示例", { variant: "text example-picker" })}`;
  sheet.append(section);
  const sample = section.querySelector(".sample");
  const picker = section.querySelector(".example-picker");
  picker.hidden = true;
  picker.setAttribute("aria-label", "选择「" + name + "」示例");
  picker.addEventListener("click", () => select(example, section));
  if (id === "team-collaboration") {
    addTeamScene(sample, example);
    continue;
  }
  sample.innerHTML = componentExample(id, state).replaceAll("../assets/", "./assets/");
  scopeIds(sample, stateId);
  for (const element of sample.querySelectorAll("[data-review-id]")) {
    element.dataset.reviewId = id + "-" + stateId + "-" + element.dataset.reviewId;
  }
  if (id === "button") {
    const save = sample.querySelector(".button.primary");
    save.dataset.reviewId = "save-comment-" + stateId;
    if (stateId === "default") {
      const result = document.createElement("span");
      result.setAttribute("role", "status");
      save.addEventListener("click", () => { result.textContent = "评论已保存"; });
      sample.append(result);
    }
  }
  if (id === "navigation") {
    const host = sample.querySelector("[data-prototype-page-navigation]");
    let active = state === "selected" ? "story" : "home";
    const options = () => ({
      projectId: "ruyi-navigation-overview-" + stateId,
      pages: samplePages,
      nodes: sampleNavigation,
      activePage: active,
      onSelect: (page) => { active = page; navigation.update(options()); },
    });
    const navigation = mountPageNavigation(host, options());
  }
}

locate.disabled = true;
demo.addEventListener("toggle", () => {
  for (const picker of sheet.querySelectorAll(".example-picker")) picker.hidden = !demo.open;
  if (demo.open) {
    sheet.querySelector(".example-picker").scrollIntoView({ block: "nearest" });
  } else {
    selected?.section.classList.remove("located");
    selected = undefined;
    locate.disabled = true;
    selectedLabel.textContent = "选择上方的示例以查看定位效果。";
    status.textContent = "";
    pin.remove();
  }
});
locate.addEventListener("click", () => {
  if (!selected) return;
  selected.section.classList.add("located");
  selected.section.scrollIntoView({ block: "center" });
  pin.focus({ preventScroll: true });
  status.textContent = "已定位到「" + selected.example.name + "」示例。";
});
