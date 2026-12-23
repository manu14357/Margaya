import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

export const recordCommentSchema = z
  .object({
    id: z.string(),
    content: z.string().openapi({ description: "Plain text." }),
    author: z
      .object({
        id: z.string(),
        name: z.string(),
        image: z.string().nullable(),
      })
      .nullable(),
    createdAt: responseTimestamp,
    editedAt: nullableResponseTimestamp,
    canEdit: z.boolean().openapi({
      description: "The caller wrote it, so may edit it.",
    }),
    canDelete: z.boolean().openapi({
      description: "The caller wrote it, or may update the record.",
    }),
  })
  .openapi("RecordComment");

export const recordCommentListSchema = z
  .object({
    comments: z.array(recordCommentSchema),
    canComment: z.boolean(),
  })
  .openapi("RecordCommentList");

export const recordCommentDeletedSchema = z
  .object({ deleted: z.boolean() })
  .openapi("RecordCommentDeleted");
