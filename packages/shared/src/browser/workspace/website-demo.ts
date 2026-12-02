import { hostedName, hostedText, hostedTargetSchema, type HostedActor } from "../../contracts/hosted.js";
import { ensure } from "../../core/errors.js";
import { applyHostedFeedback, projectHostedComments, requestFor, type HostedFeedbackState, type HostedFeedbackCommand } from "../../hosted/feedback.js";
import { browserUuid } from "../uuid.js";

type Seed = { feedback: HostedFeedbackState; sessionId: string; revision: { id: string } };
type CommentBody = { text?: string; target?: unknown; expectedVersion?: number; action?: string; message?: string; intent?: string; resultId?: string };

// Only the seed is fetched. Each open page owns its feedback state for its lifetime.
export function createWebsiteDemo(load: () => Promise<Seed>) {
  let seed: Seed | undefined;
  let actor: HostedActor = { id: "visitor", name: "访客", role: "participant" };

  function feedback() {
    ensure(seed, "not_found", "示例评审尚未载入。", 404);
    return seed.feedback;
  }

  function apply(command: HostedFeedbackCommand) {
    ensure(actor.id !== "visitor", "forbidden", "请先取名参与评审。", 403);
    return applyHostedFeedback(feedback(), actor, command, browserUuid);
  }

  async function api(route: string, input?: unknown, method = input === undefined ? "GET" : "POST") {
    const body = input as CommentBody | undefined;
    if (route === "context" && method === "GET") {
      seed ??= await load();
      const { feedback, ...context } = seed;
      return { ...context, comments: projectHostedComments(feedback), hosted: {
        actor: { ...actor }, members: feedback.members.filter(member => actor.id !== "visitor" || member.id !== "demo-participant"),
      } };
    }
    if (method === "GET" && route === `revisions/${seed?.revision.id}`) return seed?.revision;
    if (route === "comments" && method === "POST") {
      return apply({ action: "request", target: hostedTargetSchema.parse(body?.target), text: hostedText.parse(body?.text) });
    }
    const match = route.match(/^comments\/([^/]+)(\/review)?$/);
    ensure(match, "not_found", "示例中没有此操作。", 404);
    const request = requestFor(feedback(), match[1]);
    if (!match[2] && method === "PATCH") {
      return apply({ action: "edit", messageId: request.messageId, expectedVersion: body?.expectedVersion ?? 0, text: hostedText.parse(body?.text) });
    }
    if (!match[2] && method === "DELETE") return apply({ action: "delete", requestId: request.id });
    if (match[2] && method === "POST") {
      if (body?.action === "reply") return apply({ action: "reply", requestId: request.id, discussionId: request.discussionId,
        text: hostedText.parse(body.message), intent: body.intent === "change" ? "change" : "discussion" });
      if (body?.action === "resolve") return apply({ action: "accept", requestId: request.id, resultId: body.resultId ?? "" });
      if (body?.action === "reopen") return apply({ action: "reopen", requestId: request.id });
    }
    ensure(false, "not_found", "示例中没有此操作。", 404);
  }

  return {
    api,
    join(name: string) {
      const member = feedback().members.find(candidate => candidate.id === "demo-participant")!;
      member.name = hostedName.parse(name);
      actor = member;
    },
    command(action: string, fields: { name?: string; messageId?: string; expectedVersion?: number; text?: string }) {
      if (action === "rename") return apply({ action, name: hostedName.parse(fields.name) });
      if (action === "edit") return apply({ action, messageId: fields.messageId ?? "", expectedVersion: fields.expectedVersion ?? 0, text: hostedText.parse(fields.text) });
      ensure(false, "not_found", "示例中没有此操作。", 404);
    },
  };
}
