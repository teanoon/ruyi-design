import type { Target } from "./catalog.js";
import { z } from "zod";

export const feedbackLocationSchema = z.object({
  kind: z.literal("deleted"),
  container: z.object({
    selector: z.string().min(1).max(2000),
    reviewId: z.string().nullable().optional(),
    tag: z.string().optional(),
  }),
});
export type FeedbackLocation = z.infer<typeof feedbackLocationSchema>;

export type Comment = {
  id: string;
  text: string;
  target: Target;
  status:
    | "draft"
    | "submitted"
    | "needs_clarification"
    | "awaiting_review"
    | "resolved";
  resolution?: "confirmed" | "archived";
  previousDraft?: { text: string; status: Comment["status"] };
  thread: { author: string; text: string; at: number; messageId?: string }[];
  results: {
    batchId: string;
    message: string;
    scope: string;
    action?: string;
    revisionId?: string;
    location?: FeedbackLocation;
  }[];
};
