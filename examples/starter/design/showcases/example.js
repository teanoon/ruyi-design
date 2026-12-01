import { createBadge } from "../components/badge.js";
import { createButton } from "../components/button.js";
import { createProjectDialog } from "../components/dialog.js";
import { createInput } from "../components/input.js";
import { createProjectCard, projects } from "../components/project-card.js";

export function renderExample(root, component, state, { inline = false } = {}) {
  const example = root.getElementById("example");
  const result = root.getElementById("result");
  switch (component) {
    case "button":
      example.append(createButton({
        label: "保存更改", state, onClick: () => { result.textContent = "更改已保存"; },
      }));
      break;
    case "badge": {
      const tone = state === "default" ? "progress" : state;
      example.append(createBadge({ label: { progress: "进行中", success: "已完成", neutral: "待开始" }[tone], tone }));
      break;
    }
    case "input":
      example.append(createInput({
        error: state === "error" ? "请输入有效的邮箱地址" : "",
        placeholder: "you@studio.design",
        value: { filled: "xiaoman@studio.design", error: "xiaoman@" }[state] ?? "",
        disabled: state === "disabled",
        hint: state === "error" ? "" : "我们只会发送与你的工作有关的消息。",
      }));
      if (state === "focus") {
        if (inline) example.classList.add("initial-focus");
        else example.querySelector("input").focus();
      }
      break;
    case "project-card": {
      const project = { ...projects[0] };
      if (state === "new") Object.assign(project, {
        progress: 0, tasks: "0 / 5", status: "待开始", statusTone: "neutral", tone: "peach",
      });
      if (state === "completed") Object.assign(project, {
        progress: 100, tasks: "25 / 25", status: "已完成", statusTone: "success", tone: "mint",
      });
      example.append(createProjectCard({
        project, onOpen: () => { result.textContent = "已选择：" + project.name; },
      }));
      break;
    }
    case "dialog": {
      const dialog = createProjectDialog({ onCreate: name => { result.textContent = "已创建：" + name; } });
      const open = () => {
        if (dialog.open) return;
        if (inline) dialog.setAttribute("open", "");
        else dialog.showModal();
      };
      (root.body ?? root).append(dialog);
      example.append(createButton({ label: "新建项目", onClick: open }));
      if (state === "open" || state === "error") open();
      if (state === "error") dialog.querySelector("form").requestSubmit();
      return {
        exportState: () => ({ open: dialog.open }),
        restoreState: stored => {
          if (stored.open) open();
          else if (inline && dialog.open) dialog.close();
        },
      };
    }
  }
}
