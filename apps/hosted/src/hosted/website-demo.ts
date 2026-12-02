import { readFile } from "node:fs/promises";
import path from "node:path";
import { manifestSchema } from "../../../../packages/shared/src/contracts/catalog.js";
import type { HostedRequest } from "../../../../packages/shared/src/contracts/hosted.js";
import type { HostedFeedbackState } from "../../../../packages/shared/src/hosted/feedback.js";
import { ensure } from "../../../../packages/shared/src/core/errors.js";

// A dedicated preview origin, separate from the website and each hosted share.
export const websiteDemoId = "c05cf21c-6a8d-4c00-8a9d-44b7d8f3731f";
export const websiteDemoRevision = "northstar-v1";

export async function websiteDemoContext(directory: string, previewBase: string) {
  const manifest = manifestSchema.parse(JSON.parse(await readFile(path.join(directory, "manifest.json"), "utf8")));
  const created = Date.UTC(2026, 10, 30);
  const revision = { id: websiteDemoRevision, manifest, created, mode: "reload" };
  const feedback: HostedFeedbackState = {
    revisions: [{ ...revision, status: "published" }],
    members: [
      { id: "demo-reviewer", name: "示例评审者", role: "participant" },
      { id: "demo-participant", name: "示例参与者", role: "participant" },
    ],
    discussions: [], requests: [], messages: [], batches: [],
  };
  const examples = [
    { id: "search", reviewId: "project-search", tag: "input", text: "项目多了以后，需要能按名称快速找到项目。", status: "draft" },
    { id: "grid", reviewId: "project-grid", tag: "div", text: "项目卡片上的进度需要在列表里直接可见。", status: "resolved", result: "项目卡片已显示进度和已完成的任务数。" },
    { id: "heading", reviewId: "home-heading", tag: "h1", text: "请在工作台标题里明确这是项目总览。", status: "awaiting_review", result: "已在工作台标题中明确页面用途。" },
  ] as const;
  for (const example of examples) {
    const { id, reviewId, tag, text, status } = example;
    const authorId = status === "awaiting_review" ? "demo-participant" : "demo-reviewer";
    const target: HostedRequest["target"] = { kind: "page", objectId: "home", stateId: "default", deviceId: "desktop", revisionId: revision.id,
      context: { anchor: { kind: "element", reviewId, tag, selector: `[data-review-id="${reviewId}"]` } } };
    const messageId = `${id}-message`;
    feedback.discussions.push({ id, target });
    feedback.messages.push({ id: messageId, discussionId: id, text, authorId, at: created, version: 1 });
    feedback.requests.push({ id, messageId, discussionId: id, authorId, target, status, acceptances: [],
      results: "result" in example ? [{ id: `${id}-result`, batchId: "demo-update", revisionId: revision.id, message: example.result, scope: "instance", action: "modified" }] : [] });
  }
  return { sessionId: websiteDemoId, revision, feedback, cursor: 0, batches: [],
    history: [{ id: revision.id, created, status: "published", summary: "发布 Northstar 示例" }],
    initialView: { kind: "page", id: "home", state: "default", device: "desktop" },
    previewBase, previewSandboxed: false };
}

export async function readWebsiteDemoAsset(directory: string, asset: string) {
  ensure(asset.split("/").every(part => /^[\w-][\w.-]*$/.test(part)), "not_found", "Resource not found", 404);
  try { return await readFile(path.join(directory, asset)); }
  catch (error: any) {
    if (["ENOENT", "EISDIR", "ENOTDIR"].includes(error.code)) ensure(false, "not_found", "Resource not found", 404);
    throw error;
  }
}
