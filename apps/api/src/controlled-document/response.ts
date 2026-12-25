import { selfApprovalSchema } from "../approval-policy/self-approval-schema";
import {
  CONTROLLED_DOCUMENT_KINDS,
  CONTROLLED_REVISION_STATUSES,
} from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

const person = z
  .object({ id: z.string(), name: z.string() })
  .nullable()
  .openapi("ControlledDocumentPerson");

const revisionRef = z.object({
  revisionId: z.string(),
  revision: z.number().int(),
  effectiveFrom: z.string().nullable(),
});

export const documentSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    title: z.string(),
    kind: z.enum(CONTROLLED_DOCUMENT_KINDS),
    owner: person,
    state: z.enum(["draft", "effective", "retired"]),
    review: z
      .object({
        intervalMonths: z.number().int().nullable().openapi({
          description: "Months between periodic reviews; null: none.",
        }),
        lastReviewedAt: nullableResponseTimestamp,
        lastReviewedBy: person,
        dueOn: z.string().nullable().openapi({
          description:
            "The day the document in force is due for review (YYYY-MM-DD).",
        }),
        due: z.boolean().openapi({
          description: "The review day has come in the workspace's calendar.",
        }),
      })
      .openapi("ControlledDocumentReview"),
    effective: revisionRef.nullable(),
    pending: revisionRef
      .extend({ status: z.enum(CONTROLLED_REVISION_STATUSES) })
      .nullable(),
    readers: z.object({
      assigned: z.number().int(),
      acknowledged: z.number().int(),
    }),
    mustRead: z.boolean().openapi({
      description:
        "The caller is asked to read the revision in force and hasn't.",
    }),
    updatedAt: responseTimestamp,
  })
  .openapi("ControlledDocumentSummary");

export const documentListSchema = z
  .object({ documents: z.array(documentSummarySchema) })
  .openapi("ControlledDocumentList");

export const documentDetailSchema = documentSummarySchema
  .extend({
    revisions: z.array(
      z.object({
        id: z.string(),
        revision: z.number().int(),
        status: z.enum(CONTROLLED_REVISION_STATUSES),
        changeSummary: z.string().nullable(),
        body: z
          .object({
            kind: z.enum(["page", "file"]),
            id: z.string().nullable().openapi({
              description: "Null when the page was deleted since.",
            }),
            name: z.string().nullable().openapi({
              description:
                "Null when the caller can't see the page, or it is gone.",
            }),
            projectId: z.string().nullable(),
            copied: z.boolean().openapi({
              description:
                "The approved text was kept: read it with the revision's text route, not from the page, which may have changed.",
            }),
          })
          .nullable(),
        effectiveFrom: z.string().nullable(),
        own: z.boolean().openapi({
          description:
            "The caller started it, changed it or its text, or sent it for review, so someone else approves it.",
        }),
        selfApproval: selfApprovalSchema,
        submittedBy: person,
        submittedAt: nullableResponseTimestamp,
        reviewNote: z.string().nullable(),
        approvedBy: person,
        approvedAt: nullableResponseTimestamp,
        effectiveAt: nullableResponseTimestamp,
        retiredAt: nullableResponseTimestamp,
        retiredBy: person,
        createdAt: responseTimestamp,
      }),
    ),
    assignees: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        acknowledgedAt: nullableResponseTimestamp,
      }),
    ),
    formerReaders: z
      .array(z.object({ name: z.string(), acknowledgedAt: responseTimestamp }))
      .openapi({
        description:
          "People who read the revision in force and are not asked any more: taken off the list, or their account is gone.",
      }),
    links: z
      .array(
        z.object({
          id: z.string(),
          targetType: z.enum(["item", "operation", "work_instruction"]),
          targetId: z.string().nullable(),
          itemId: z.string().nullable(),
          label: z.string().nullable(),
        }),
      )
      .openapi({
        description:
          "What it is used for. Ids and label are null when the caller can't read that item, operation or work instruction.",
      }),
    mayDelete: z.boolean(),
  })
  .openapi("ControlledDocument");

export const documentInForceSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    title: z.string(),
    kind: z.enum(CONTROLLED_DOCUMENT_KINDS),
    revisionId: z.string(),
    revision: z.number().int(),
    effectiveFrom: z.string().nullable(),
    file: z
      .object({
        id: z.string(),
        name: z.string(),
        mimeType: z.string(),
        size: z.number(),
      })
      .nullable()
      .openapi({
        description: "The file that is its text, when the caller may open it.",
      }),
    hasText: z.boolean().openapi({
      description:
        "Its text is a page the caller may read with the revision's text route.",
    }),
    operationIds: z.array(z.string()).openapi({
      description: "The operations of the method asked for that it applies to.",
    }),
  })
  .openapi("ControlledDocumentInForce");

export const documentsInForceSchema = z
  .object({ documents: z.array(documentInForceSchema) })
  .openapi("ControlledDocumentsInForce");

export const revisionTextSchema = z
  .object({
    title: z.string(),
    markdown: z.string(),
    hash: z.string().openapi({
      description: "SHA-256 of the title, a line break and the text.",
    }),
  })
  .openapi("ControlledDocumentText");

export const okSchema = z
  .object({ ok: z.literal(true) })
  .openapi("ControlledDocumentOk");
