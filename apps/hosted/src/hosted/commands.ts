import { z } from "zod";
import { hostedEnvelope, hostedId, hostedName, hostedText, hostedRevisionSchema, digestSchema, cursorSchema, hostedTargetSchema } from "../../../../packages/shared/src/contracts/hosted.js";
import { targetSchema } from "../../../../packages/shared/src/contracts/catalog.js";
import { feedbackLocationSchema } from "../../../../packages/shared/src/contracts/feedback.js";

const command = <T extends z.ZodRawShape>(action: string, fields: T) => hostedEnvelope.extend({ action: z.literal(action), ...fields });
const importedComment = z.object({ id: hostedId, target: hostedTargetSchema, text: hostedText,
  status: z.enum(["draft", "submitted", "needs_clarification", "awaiting_review", "resolved"]),
  thread: z.array(z.object({ author: z.string(), text: z.string().max(20000), at: z.number() })).max(1000),
  results: z.array(z.object({ batchId: z.string(), message: z.string().max(20000), scope: z.string(), action: z.string().optional(),
    revisionId: z.string().optional(), location: feedbackLocationSchema.optional() })).max(1000),
});
export type ImportedComment = z.infer<typeof importedComment>;
// Individual command schemas remain strict: clients never supply an author or owner role.
export const hostedCommandSchema = z.union([
  command("request", { target: hostedTargetSchema, text: hostedText }),
  command("import", { comments: z.array(importedComment).max(5000), retainedLegacyIds: z.array(hostedId).max(5000).optional(),
    reconcile: z.literal(true).optional() }),
  command("edit", { messageId: hostedId, expectedVersion: z.number().int().positive(), text: hostedText }),
  command("reply", { discussionId: hostedId, requestId: hostedId.optional(), text: hostedText, intent: z.enum(["discussion", "change"]).default("discussion") }),
  command("accept", { requestId: hostedId, resultId: hostedId }),
  command("reopen", { requestId: hostedId }),
  command("delete", { requestId: hostedId }),
  command("rename", { name: hostedName }),
  command("revoke", { participantId: hostedId }),
  command("rotate", { invitationCredential: z.string().regex(/^[a-f0-9]{64}$/) }),
  command("prepare", { requestIds: z.array(hostedId).min(1).optional() }),
  command("claim", { batchId: hostedId, owner: hostedName, leaseToken: z.string().regex(/^[a-f0-9]{64}$/) }),
  command("update", { batchId: hostedId, leaseToken: z.string().regex(/^[a-f0-9]{64}$/), requestId: hostedId.optional(),
    update: z.enum(["renew", "reply", "needs_clarification", "modified", "unaddressed", "release"]), message: z.string().max(20000).default(""), scope: z.enum(["instance", "component", "token"]).default("instance") }),
  command("location", { requestId: hostedId, revisionId: hostedId, location: feedbackLocationSchema }),
  command("candidate", { revision: hostedRevisionSchema, expectedBaseRevision: hostedId.optional(), reconcile: z.literal(true).optional() }),
  command("publish", { revisionId: hostedId, expectedBaseRevision: hostedId.optional(), batchId: hostedId.optional(), leaseToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    source: z.enum(["feedback", "conversation", "initial", "sync"]), request: z.string().trim().min(1).max(20000).optional(), validationDigest: digestSchema }),
  command("end", { synchronizedCursor: cursorSchema, discardUnsynchronized: z.boolean().default(false) }),
]);
export type HostedCommand = z.infer<typeof hostedCommandSchema>;
