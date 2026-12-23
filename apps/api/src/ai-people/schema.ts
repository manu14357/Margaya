import { UI_LOCALES } from "../ai-writing/schema";
import { z } from "../openapi";
import { IMPORT_KINDS } from "./import-kinds";

const id = z.string().min(1).max(64);
const locale = z.enum(UI_LOCALES).optional().openapi({
  description: "Answer language; the caller's own language when left out.",
});

export const workspaceParam = z.object({ workspaceId: z.string() });
export const jobParam = workspaceParam.extend({ jobId: id });
export const suggestionParam = workspaceParam.extend({ suggestionId: id });
export const courseParam = workspaceParam.extend({ courseId: id });
export const importParam = workspaceParam.extend({
  kind: z.enum(IMPORT_KINDS).openapi({ description: "Which import." }),
});

export const jobSummaryBody = z
  .object({
    noteIds: z.array(id).min(1).max(60).openapi({
      description:
        "The notes the customer may know about, from the job's note list. Only these reach the model.",
    }),
    locale,
  })
  .openapi("AiJobSummaryRequest");

export const groupIdeasBody = z
  .object({ locale })
  .openapi("AiGroupIdeasRequest");

export const ideaAnswerBody = z
  .object({
    points: z.string().trim().max(1_000).optional().openapi({
      description: "What the answer should say, in a few words.",
    }),
    locale,
  })
  .openapi("AiIdeaAnswerRequest");

const page = z.object({ type: z.literal("page"), pageId: id });
const document = z.object({ type: z.literal("document"), documentId: id });

export const questionsDraftBody = z
  .object({
    source: z
      .discriminatedUnion("type", [
        z.object({ type: z.literal("course") }),
        page,
        document,
      ])
      .openapi({
        description:
          "What to ask about: the course's own pages, one page, or the approved text of a controlled document.",
      }),
    count: z.number().int().min(1).max(20).default(5),
    locale,
  })
  .openapi("AiQuestionsDraftRequest");

export const pageDraftBody = z
  .object({
    source: z.discriminatedUnion("type", [page, document]),
    focus: z.string().trim().max(500).optional().openapi({
      description: "What the page should stress or leave out.",
    }),
    locale,
  })
  .openapi("AiCoursePageRequest");

export const importMatchBody = z
  .object({
    columns: z
      .array(
        z.object({
          header: z.string().max(200),
          samples: z.array(z.string().max(200)).max(5).default([]).openapi({
            description:
              "A few cells. For money, pay and personal columns, and for every column of a people file, only the header name goes to the model.",
          }),
          values: z.array(z.string().max(100)).max(40).default([]).openapi({
            description:
              "Every different value, when the column has 40 or fewer. Used only for columns with fixed choices.",
          }),
        }),
      )
      .min(1)
      .max(100),
  })
  .openapi("AiImportMatchRequest");

export const pageHelpBody = z
  .object({
    question: z.string().trim().min(3).max(500),
    page: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,80}$/)
      .optional()
      .openapi({
        description:
          'The page the person is on, as a name like "sales.quotes" or "settings.printing".',
      }),
    locale,
  })
  .openapi("AiPageHelpRequest");
