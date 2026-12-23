import { z } from "../openapi";

// An idea as a caller sees it. `author` is null on an anonymous idea for
// everyone but its author; `mine` says it is the caller's own.

const personRef = z.object({
  id: z.string(),
  name: z.string(),
  image: z.string().nullable(),
});

export const suggestionSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    body: z.string().nullable(),
    anonymous: z.boolean(),
    mine: z.boolean(),
    author: personRef.nullable(),
    status: z.enum(["open", "closed"]),
    answer: z.string().nullable(),
    answeredBy: personRef.nullable(),
    answeredAt: z.string().nullable(),
    closedAt: z.string().nullable(),
    task: z
      .object({
        id: z.string(),
        title: z.string(),
        key: z.string(),
        projectId: z.string(),
      })
      .nullable()
      .openapi({
        description:
          "The task it became, when the caller may see the task's project.",
      }),
    createdAt: z.string(),
  })
  .openapi("Suggestion");

export const suggestionListSchema = z
  .object({
    suggestions: z.array(suggestionSchema),
    counts: z.object({ open: z.number(), closed: z.number() }),
  })
  .openapi("SuggestionList");

export const suggestionCreatedSchema = z
  .object({ id: z.string() })
  .openapi("SuggestionCreated");

export const suggestionOkSchema = z
  .object({ success: z.literal(true) })
  .openapi("SuggestionOk");
