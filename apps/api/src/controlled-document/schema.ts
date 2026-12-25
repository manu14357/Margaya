import { CONTROLLED_DOCUMENT_KINDS } from "../database/schema";
import { z } from "../openapi";
import { signatureBodySchema } from "../signature";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";

const id = (description: string) => z.string().min(1).openapi({ description });

export const workspaceIdParam = z.object({
  workspaceId: id("The workspace's id."),
});
export const documentIdParam = z.object({
  documentId: id("The controlled document's id."),
});
export const revisionParam = documentIdParam.extend({
  revisionId: id("The revision's id."),
});
export const linkParam = documentIdParam.extend({
  linkId: id("The link's id."),
});

const kind = z.enum(CONTROLLED_DOCUMENT_KINDS);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
  .refine(isInputDay, INPUT_DAY_MESSAGE)
  .openapi({
    description: "A calendar day, YYYY-MM-DD.",
    example: "2026-12-31",
  });

export const listDocumentsQuery = z.object({
  q: z
    .string()
    .max(200)
    .optional()
    .openapi({ description: "Number or title." }),
  kind: kind.optional(),
  state: z
    .enum(["draft", "effective", "retired", "in_review", "review_due"])
    .optional()
    .openapi({
      description:
        "draft: never in force; effective; retired; in_review: a revision waits for approval; review_due: the periodic review day has come.",
    }),
  toRead: z.enum(["true", "false"]).optional().openapi({
    description: "Only documents the caller is asked to read and hasn't.",
  }),
  itemId: z
    .string()
    .optional()
    .openapi({ description: "Linked to this item." }),
  operationId: z
    .string()
    .optional()
    .openapi({ description: "Linked to this make method operation." }),
  workInstructionId: z
    .string()
    .optional()
    .openapi({ description: "Linked to this work instruction." }),
});

export const inForceQuery = z
  .object({
    itemId: z.string().min(1).optional().openapi({
      description: "Linked to this item as a whole.",
    }),
    methodId: z.string().min(1).optional().openapi({
      description: "Linked to an operation of this make method version.",
    }),
    workInstructionId: z.string().min(1).optional().openapi({
      description: "Linked to this work instruction.",
    }),
  })
  .refine(
    (query) =>
      Boolean(query.itemId || query.methodId || query.workInstructionId),
    { message: "Name an item, a method or a work instruction" },
  );

export const createDocumentBody = z
  .object({
    title: z.string().trim().min(1).max(200),
    kind: kind.optional(),
    ownerId: z.string().nullable().optional().openapi({
      description: "Who looks after it; the caller when left out.",
    }),
    changeSummary: z.string().max(2000).nullable().optional(),
    bodyPageId: z.string().nullable().optional().openapi({
      description: "A Margaya page that is the body of revision 1.",
    }),
  })
  .openapi("CreateControlledDocument");

export const copyDocumentBody = z
  .object({
    title: z.string().trim().min(1).max(200).optional().openapi({
      description: 'The copy\'s title; "{title} (copy)" when left out.',
    }),
    bodyPageId: z.string().nullable().optional().openapi({
      description:
        "A Margaya page for the copy's text, or null for none. Left out: the newest revision's page, when the caller may read it.",
    }),
  })
  .openapi("CopyControlledDocument");

export const updateDocumentBody = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    kind: kind.optional(),
    ownerId: z.string().nullable().optional(),
    reviewIntervalMonths: z
      .number()
      .int()
      .min(1)
      .max(120)
      .nullable()
      .optional()
      .openapi({
        description:
          "Months between periodic reviews of the document in force; null: no periodic review.",
      }),
  })
  .openapi("UpdateControlledDocument");

export const reviewDocumentBody = z
  .object({
    note: z.string().trim().max(2000).nullable().optional().openapi({
      description: "What the review found; kept in the history.",
    }),
  })
  .openapi("ReviewControlledDocument");

export const updateRevisionBody = z
  .object({
    changeSummary: z.string().max(2000).nullable().optional(),
    bodyPageId: z.string().nullable().optional().openapi({
      description: "A Margaya page as the body; clears a body file.",
    }),
    bodyFileId: z.string().nullable().optional().openapi({
      description:
        "One of the document's own files as the body; clears a body page.",
    }),
  })
  .openapi("UpdateControlledDocumentRevision");

export const sendBackBody = z
  .object({ note: z.string().trim().min(1).max(2000) })
  .openapi("SendBackControlledDocumentRevision");

export const approveBody = z
  .object({
    effectiveFrom: day.nullable().optional().openapi({
      description:
        "The day it takes effect, today or later; today when left out.",
    }),
    signature: signatureBodySchema.optional(),
  })
  .openapi("ApproveControlledDocumentRevision");

export const retireBody = z
  .object({ signature: signatureBodySchema.optional() })
  .openapi("RetireControlledDocument");

export const assigneesBody = z
  .object({ userIds: z.array(z.string().min(1)).max(500) })
  .openapi("SetControlledDocumentReaders");

export const acknowledgeBody = z
  .object({ revisionId: z.string().min(1) })
  .openapi("AcknowledgeControlledDocument");

export const linkBody = z
  .object({
    targetType: z.enum(["item", "operation", "work_instruction"]),
    targetId: z.string().min(1),
  })
  .openapi("LinkControlledDocument");
