import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import {
  IMPORT_OUTCOMES,
  IMPORT_RUN_KINDS,
  IMPORT_RUN_STATUSES,
} from "./types";

const reportSchema = z
  .object({
    total: z.number().openapi({
      description: "Items the import looked at: pages, issues or files.",
    }),
    created: z.number(),
    updated: z.number(),
    skipped: z.number(),
    failed: z.number(),
    details: z.record(z.string(), z.number()).openapi({
      description:
        "What came along, by name: pageLinks, images, attachments, folders and unusedFiles for pages; comments, history, attachments and relations for issues.",
    }),
    warnings: z.array(
      z.object({
        message: z.string(),
        count: z
          .number()
          .openapi({ description: "How many items it affects." }),
      }),
    ),
    unmatchedPeople: z.array(z.string()).openapi({
      description:
        "People of the source with no matching workspace member; their work stays unassigned and they are named in the text.",
    }),
    items: z
      .array(
        z.object({
          ref: z.string().openapi({
            description: "The path, issue number or issue key in the source.",
          }),
          name: z.string(),
          outcome: z.enum(IMPORT_OUTCOMES),
          reason: z.string().optional().openapi({
            description: "Why the item was skipped or failed.",
          }),
        }),
      )
      .openapi({
        description:
          "Every skipped and failed item (at most 1,000) and the first 1,000 created or updated ones.",
      }),
    itemsTruncated: z.boolean(),
    mapping: z
      .object({
        statuses: z.array(
          z.object({
            name: z.string(),
            category: z.string().nullable(),
            count: z.number(),
            suggestedStatus: z.string().openapi({
              description: "Column slug, or `planned` for the backlog.",
            }),
          }),
        ),
        priorities: z.array(
          z.object({
            name: z.string(),
            count: z.number(),
            suggestedPriority: z.string(),
          }),
        ),
        available: z.object({
          update: z.boolean(),
          comments: z.boolean(),
          cycles: z.boolean(),
          modules: z.boolean(),
        }),
      })
      .nullable()
      .openapi({
        description:
          "For issue imports: the statuses and priorities found, with a suggested match, and the options the caller may use. Null for page imports.",
      }),
  })
  .openapi("ImportReport");

const runFields = {
  id: z.string(),
  workspaceId: z.string(),
  projectId: z.string(),
  kind: z.enum(IMPORT_RUN_KINDS),
  dryRun: z.boolean().openapi({
    description:
      "A dry run writes nothing: its report says what a real run would do.",
  }),
  status: z.enum(IMPORT_RUN_STATUSES),
  source: z.string().openapi({
    description: "The file name or repository the import reads.",
  }),
  done: z.number(),
  total: z.number().nullable().openapi({
    description: "Steps in all, once known. `done` counts up to it.",
  }),
  error: z.string().nullable().openapi({
    description: "Why the run failed, in words safe to show.",
  }),
  createdAt: responseTimestamp,
  completedAt: nullableResponseTimestamp,
};

export const importRunSchema = z
  .object({
    ...runFields,
    report: reportSchema.nullable().openapi({
      description:
        "Set when the run has finished; a failed run keeps what it did before it stopped.",
    }),
  })
  .openapi("ImportRun");

export const importRunSummarySchema = z
  .object({
    ...runFields,
    counts: z
      .object({
        total: z.number(),
        created: z.number(),
        updated: z.number(),
        skipped: z.number(),
        failed: z.number(),
      })
      .nullable(),
  })
  .openapi("ImportRunSummary");

export const importRunListSchema = z.array(importRunSummarySchema);
