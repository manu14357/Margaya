import { z } from "../openapi";

const sure = z.boolean().openapi({
  description: "False: the model or the check behind it had doubts.",
});

export const jobNotesSchema = z
  .object({
    notes: z.array(
      z.object({
        id: z.string(),
        kind: z.enum(["problem", "findings", "resolution", "comment"]),
        text: z.string(),
        author: z.string().nullable(),
        createdAt: z.string().nullable(),
        shared: z.boolean().openapi({
          description: "A public comment: the customer may see it already.",
        }),
      }),
    ),
  })
  .openapi("AiJobNotes");

export const ideaGroupsSchema = z
  .object({
    groups: z.array(
      z.object({
        title: z.string(),
        summary: z.string(),
        ideaIds: z.array(z.string()),
        sure,
      }),
    ),
    read: z.number().int().openapi({ description: "Ideas that were read." }),
    leftOut: z.number().int().openapi({
      description: "Open ideas past the limit of one reading.",
    }),
  })
  .openapi("AiIdeaGroups");

export const questionDraftsSchema = z
  .object({
    questions: z.array(
      z.object({
        kind: z.enum(["single", "multiple", "true_false"]),
        prompt: z.string(),
        options: z.array(z.object({ id: z.string(), text: z.string() })),
        correct: z.array(z.string()),
        quote: z.string().nullable().openapi({
          description:
            "The words of the source that prove the answer; null when they were not found there.",
        }),
        sourceTitle: z.string().nullable(),
        sure,
      }),
    ),
    sources: z.array(z.string()),
    truncated: z.boolean().openapi({
      description: "Part of the text was too long to read.",
    }),
  })
  .openapi("AiQuestionDrafts");

const how = z.enum(["same", "code", "ai"]).nullable().openapi({
  description:
    "same: the import knows the name already. code: the same words in another spelling. ai: the model's suggestion.",
});

export const importMatchSchema = z
  .object({
    columns: z.array(
      z.object({
        index: z.number().int(),
        header: z.string(),
        target: z.string().nullable(),
        how,
        sure,
      }),
    ),
    values: z.array(
      z.object({
        target: z.string(),
        from: z.string(),
        to: z.string().nullable(),
        how,
        sure,
      }),
    ),
    targets: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        required: z.boolean(),
        options: z.array(z.string()).openapi({
          description: "The fixed choices of the column; empty: any text.",
        }),
      }),
    ),
    usedAi: z.boolean().openapi({
      description: "False when code alone matched everything.",
    }),
  })
  .openapi("AiImportMatch");
