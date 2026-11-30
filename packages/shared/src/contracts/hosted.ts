import { z } from "zod";
import { localPath, manifestSchema, targetSchema } from "./catalog.js";

/** The hosted protocol is independent of the local manifest and SQLite versions. */
export const HOSTED_PROTOCOL_VERSION = 1;
export const hostedId = z.uuid();
export const operationId = z.string().min(1).max(160);
export const hostedName = z.string().trim().min(1).max(80);
export const hostedText = z.string().trim().min(1).max(20000);
export const cursorSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const hostedTargetSchema = targetSchema.refine(target => new TextEncoder().encode(JSON.stringify(target)).length <= 128 * 1024, "Target context exceeds 128 KiB");
export const assetDescriptor = z.strictObject({
  path: localPath.max(1024), sha256: digestSchema, size: z.number().int().min(0).max(16 * 1024 * 1024),
});
export const hostedRevisionSchema = z.strictObject({
  id: hostedId, manifest: manifestSchema, files: z.array(assetDescriptor).min(1).max(2048),
});
export const hostedEnvelope = z.strictObject({
  protocolVersion: z.literal(HOSTED_PROTOCOL_VERSION),
  shareId: hostedId, operationId,
});
export const createShareSchema = z.strictObject({
  protocolVersion: z.literal(HOSTED_PROTOCOL_VERSION), operationId,
  name: hostedName, ownerCredential: z.string().regex(/^[a-f0-9]{64}$/),
  invitationCredential: z.string().regex(/^[a-f0-9]{64}$/),
});
export const joinSchema = z.strictObject({
  protocolVersion: z.literal(HOSTED_PROTOCOL_VERSION), name: hostedName,
  credential: z.string().regex(/^[a-f0-9]{64}$/),
});
export const requestSchema = hostedEnvelope.extend({ target: hostedTargetSchema, text: hostedText });
export const editMessageSchema = hostedEnvelope.extend({
  messageId: hostedId, expectedVersion: z.number().int().positive(), text: hostedText,
});
export const replySchema = hostedEnvelope.extend({
  discussionId: hostedId, requestId: hostedId.optional(), text: hostedText,
  intent: z.enum(["discussion", "change"]).default("discussion"),
});
export const acceptSchema = hostedEnvelope.extend({ requestId: hostedId, resultId: hostedId });
export type HostedRevision = z.infer<typeof hostedRevisionSchema>;
export type HostedEnvelope = z.infer<typeof hostedEnvelope>;
export type HostedActor = { id: string; name: string; role: "owner" | "participant" };
export type HostedMember = HostedActor & { credentialHash: string; revoked: boolean; accountId?: string };
export type HostedMessage = {
  id: string; authorId: string; text: string; version: number; at: number;
  discussionId: string; requestId?: string;
};
export type HostedRequest = {
  id: string; discussionId: string; authorId: string; messageId: string; target: z.infer<typeof targetSchema>;
  status: "draft" | "submitted" | "needs_clarification" | "awaiting_review" | "resolved";
  pendingChanges?: boolean;
  results: { id: string; batchId: string; message: string; scope: string; action: string; revisionId?: string; location?: unknown }[];
  acceptances: { actorId: string; resultId: string; revisionId: string; at: number }[];
};
export type HostedBatch = {
  id: string; items: { request: HostedRequest; message: HostedMessage; replies: HostedMessage[] }[];
  status: "queued" | "processing" | "awaiting_review" | "completed";
  owner?: string; leaseTokenHash?: string; leaseUntil?: number;
};
export type HostedState = {
  name: string; invitationHash: string; ownerHash: string; cursor: number;
  members: HostedMember[];
  discussions: { id: string; target: z.infer<typeof targetSchema> }[];
  messages: HostedMessage[]; requests: HostedRequest[]; batches: HostedBatch[];
  revisions: (HostedRevision & { status: "candidate" | "published" | "expired"; created: number; uploaded?: string[]; baseRevision?: string; source?: "initial" | "feedback" | "conversation" | "sync"; request?: string; batchId?: string; reconciling?: true })[];
  activeRevision?: string;
  /** Content-free tombstones prevent imports from resurrecting removed feedback. */
  prunedRequestIds?: string[];
  localSync?: { cursor: number; at: number };
  operations: Record<string, { hash: string; actorId: string; result: unknown }>;
  audit: { actorId: string; action: string; targetId?: string; at: number; accountId?: string; sessionId?: string; keyId?: string }[];
};
export type HostedSnapshot = {
  protocolVersion: 1; shareId: string; cursor: number;
  state: Omit<HostedState, "ownerHash" | "invitationHash" | "operations" | "members" | "batches"> & {
    members: Omit<HostedMember, "credentialHash" | "accountId">[];
    batches: Omit<HostedBatch, "leaseTokenHash">[];
  };
};
