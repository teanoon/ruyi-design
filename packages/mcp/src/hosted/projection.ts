import type { HostedSnapshot } from "../../../shared/src/contracts/hosted.js";

/** Present personal requests to the existing MCP feedback contract. */
export function hostedProjection(snapshot: HostedSnapshot) {
  const state = snapshot.state;
  const comments = state.requests.map(r => {
    const message = state.messages.find(m => m.id === r.messageId)!;
    return { ...r, text: message.text, messageVersion: message.version, createdAt: message.at,
      authorName: state.members.find(m => m.id === r.authorId)?.name ?? (r.authorId === "owner" ? "发起人" : "历史本地用户"),
      thread: state.messages.filter(m => m.requestId === r.id).map(m => ({ ...m, author: m.authorId === "agent" ? "agent" : "user", authorName: state.members.find(p => p.id === m.authorId)?.name ?? (m.authorId === "agent" ? "AI" : "发起人") })) };
  });
  const batches = state.batches.map(b => ({ ...b, items: b.items.map(i => ({ ...i.request, text: i.message.text, thread: i.replies, id: i.request.id })) }));
  return { comments, batches, revision: state.revisions.find(r => r.id === state.activeRevision), remoteCursor: snapshot.cursor };
}
