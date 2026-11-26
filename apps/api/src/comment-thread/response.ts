import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { reactionGroupListSchema } from "../reaction/response";
import { ANCHOR_KINDS } from "./types";

// Response schemas for comment threads on pages and whiteboards.

const person = z
  .object({ id: z.string(), name: z.string(), image: z.string().nullable() })
  .nullable();

export const threadCommentSchema = z
  .object({
    id: z.string(),
    threadId: z.string(),
    userId: z.string().nullable().openapi({
      description: "The author, or null when their account was deleted.",
    }),
    content: z.string(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
    user: z
      .object({ name: z.string(), image: z.string().nullable() })
      .nullable()
      .openapi({
        description: "The author, or null when their account was deleted.",
      }),
    reactions: reactionGroupListSchema,
    canEdit: z.boolean().openapi({
      description: "The caller wrote it and may still comment here.",
    }),
    canDelete: z.boolean().openapi({
      description:
        "A reply the caller wrote (with the edit permission), or the caller moderates. The first comment goes with its thread.",
    }),
  })
  .openapi("ThreadComment");

export const commentThreadSchema = z
  .object({
    id: z.string(),
    targetType: z.enum(["page", "whiteboard"]),
    pageId: z.string().nullable(),
    whiteboardId: z.string().nullable(),
    anchorKind: z.enum(ANCHOR_KINDS),
    anchor: z
      .object({
        start: z.string().optional(),
        end: z.string().optional(),
        elementId: z.string().optional(),
        x: z.number().optional(),
        y: z.number().optional(),
      })
      .nullable()
      .openapi({
        description:
          "Text and block anchors: Yjs relative positions into the page's document. Element and point anchors: board coordinates and the element.",
      }),
    quote: z.string().nullable(),
    createdBy: person,
    resolvedAt: nullableResponseTimestamp,
    resolvedBy: person,
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp.openapi({
      description: "The last reply, edit, resolve or reopen.",
    }),
    comments: z.array(threadCommentSchema).openapi({
      description: "Oldest first; the first one opened the thread.",
    }),
    canDelete: z.boolean().openapi({
      description:
        "The caller started the thread (with the edit permission), or moderates.",
    }),
  })
  .openapi("CommentThread");

export const commentThreadListSchema = z
  .object({
    canComment: z.boolean().openapi({
      description:
        "The caller may start threads, reply, react, resolve and reopen.",
    }),
    threads: z.array(commentThreadSchema).openapi({
      description: "Oldest first.",
    }),
  })
  .openapi("CommentThreadList");

export const deletedCommentThreadSchema = z
  .object({ id: z.string() })
  .openapi("DeletedCommentThread");

export const deletedThreadCommentSchema = z
  .object({ id: z.string(), threadId: z.string() })
  .openapi("DeletedThreadComment");
