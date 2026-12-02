import { combinations } from "../contracts/catalog.js";
import { sameCommentElement } from "../contracts/comment-actions.js";
import type { HostedActor, HostedRequest, HostedState } from "../contracts/hosted.js";
import { ensure } from "../core/errors.js";

export type HostedFeedbackState = Pick<HostedState, "discussions" | "messages" | "requests" | "batches" | "prunedRequestIds"> & {
  members: HostedActor[];
  revisions: Pick<HostedState["revisions"][number], "id" | "status" | "manifest">[];
};

export type HostedFeedbackCommand =
  | { action: "rename"; name: string }
  | { action: "request"; target: HostedRequest["target"]; text: string }
  | { action: "edit"; messageId: string; expectedVersion: number; text: string }
  | { action: "reply"; discussionId: string; requestId?: string; text: string; intent: "discussion" | "change" }
  | { action: "accept"; requestId: string; resultId: string }
  | { action: "reopen" | "delete"; requestId: string };

function owns(actor: HostedActor, author: string) {
  ensure(actor.role === "owner" || actor.id === author, "forbidden", "This content belongs to another participant", 403);
}

function busy(state: HostedFeedbackState, requestId: string) {
  return state.batches.some(b => ["queued", "processing"].includes(b.status) && b.items.some(i => i.request.id === requestId));
}

export function requestFor(state: Pick<HostedFeedbackState, "requests">, id: string) {
  const request = state.requests.find(r => r.id === id);
  ensure(request, "not_found", "Request not found in this share", 404);
  return request;
}

function validateTarget(state: HostedFeedbackState, target: HostedRequest["target"]) {
  const revision = state.revisions.find(r => r.id === target.revisionId && r.status === "published");
  ensure(revision, "revision_expired", "Revision unavailable or expired", 410);
  const valid = target.kind === "token" ? revision.manifest.tokens.some(t => t.id === target.objectId)
    : combinations(revision.manifest).some(c => c.kind === target.kind && c.objectId === target.objectId && c.deviceId === target.deviceId && (c.kind === "page" ? c.stateId === target.stateId : c.exampleId === target.exampleId));
  ensure(valid, "invalid_target", "Target is not declared in this revision");
}

export function applyHostedFeedback(state: HostedFeedbackState, actor: HostedActor, a: HostedFeedbackCommand, id: () => string, now = Date.now) {
  switch (a.action) {
    case "rename": {
      const member = state.members.find(m => m.id === actor.id);
      ensure(member, "forbidden", "Owner name is fixed", 403);
      member.name = a.name; return { id: member.id, name: member.name };
    }
    case "request": {
      validateTarget(state, a.target);
      let discussion = state.discussions.find(d => sameCommentElement(d.target, a.target));
      if (!discussion) { discussion = { id: id(), target: a.target }; state.discussions.push(discussion); }
      const message = { id: id(), authorId: actor.id, text: a.text, version: 1, at: now(), discussionId: discussion.id };
      const request: HostedRequest = { id: id(), discussionId: discussion.id, authorId: actor.id, messageId: message.id, target: a.target, status: "draft", results: [], acceptances: [] };
      state.messages.push(message); state.requests.push(request); return request;
    }
    case "edit": {
      const message = state.messages.find(m => m.id === a.messageId);
      ensure(message, "not_found", "Message not found", 404); owns(actor, message.authorId);
      const request = state.requests.find(r => r.messageId === message.id || r.id === message.requestId);
      ensure(!request || !busy(state, request.id), "batch_active", "Frozen batch input cannot be edited", 409);
      ensure(message.version === a.expectedVersion, "edit_conflict", "Message has changed; reload before editing", 409);
      message.text = a.text; message.version++; return message;
    }
    case "reply": {
      ensure(state.discussions.some(d => d.id === a.discussionId), "not_found", "Discussion not found", 404);
      const request = a.requestId ? requestFor(state, a.requestId) : undefined;
      ensure(!request || request.discussionId === a.discussionId, "invalid_target", "Request belongs to another discussion");
      ensure(a.intent !== "change" || request, "invalid_target", "A change reply needs a request");
      const message = { id: id(), discussionId: a.discussionId, requestId: a.requestId, authorId: actor.id, text: a.text, version: 1, at: now() };
      state.messages.push(message);
      if (request && (a.intent === "change" || request.status === "needs_clarification")) {
        if (busy(state, request.id)) request.pendingChanges = true;
        else request.status = "draft";
      }
      return message;
    }
    case "accept": {
      const request = requestFor(state, a.requestId); owns(actor, request.authorId);
      ensure(!busy(state, request.id) && request.status === "awaiting_review", "not_reviewable", "Request is not ready for acceptance", 409);
      const result = request.results.at(-1);
      ensure(result && result.id === a.resultId && result.revisionId, "stale_result", "Acceptance must reference the latest published result", 409);
      request.acceptances.push({ actorId: actor.id, resultId: result.id, revisionId: result.revisionId, at: now() });
      request.status = "resolved"; return {};
    }
    case "reopen": {
      const request = requestFor(state, a.requestId); owns(actor, request.authorId);
      ensure(!busy(state, request.id), "batch_active", "Batch input is frozen", 409);
      request.status = "draft"; return {};
    }
    case "delete": {
      const request = requestFor(state, a.requestId); owns(actor, request.authorId);
      ensure(!busy(state, request.id) && !request.results.length && !state.batches.some(b => b.items.some(i => i.request.id === request.id)), "comment_has_history", "Only unprocessed requests can be deleted", 409);
      ensure(actor.role === "owner" || !state.messages.some(m => m.requestId === request.id && m.authorId !== actor.id), "forbidden", "Only the owner may remove a request containing other participants' replies", 403);
      state.requests = state.requests.filter(r => r.id !== request.id);
      state.prunedRequestIds = [...new Set([...(state.prunedRequestIds ?? []), request.id])];
      state.messages = state.messages.filter(m => m.id !== request.messageId && m.requestId !== request.id); return {};
    }
  }
}

export function projectHostedComments(state: {
  requests: HostedState["requests"]; messages: HostedState["messages"]; members: Pick<HostedActor, "id" | "name">[];
}) {
  return state.requests.map(request => {
    const message = state.messages.find(m => m.id === request.messageId)!;
    const author = state.members.find(member => member.id === request.authorId);
    return {
      ...request, text: message.text, messageVersion: message.version, createdAt: message.at,
      authorName: author?.name ?? (request.authorId === "owner" ? "发起人" : "历史本地用户"),
      thread: state.messages.filter(m => m.requestId === request.id).map(m => ({
        ...m, author: m.authorId === "agent" ? "agent" : "user",
        authorName: state.members.find(member => member.id === m.authorId)?.name ?? (m.authorId === "agent" ? "AI" : "发起人"),
      })),
    };
  });
}
