import { z } from "../openapi";

export const MAX_COMMENT_LENGTH = 10_000;

const recordType = z.string().max(64).openapi({
  description: "The app record type, for example item.",
});

export const recordParam = z.object({
  workspaceId: z.string(),
  recordType,
  recordId: z.string().max(64),
});

export const commentParam = recordParam.extend({
  commentId: z.string().max(64),
});

export const commentBody = z
  .object({ content: z.string().trim().min(1).max(MAX_COMMENT_LENGTH) })
  .openapi("RecordCommentRequest");
