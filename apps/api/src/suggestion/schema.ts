import { z } from "../openapi";
import { id, workspaceParam } from "../people/schema";
import { MAX_ANSWER, MAX_BODY, MAX_TITLE } from "./types";

export const suggestionParam = workspaceParam.extend({
  suggestionId: z.string(),
});

export const listSuggestionsQuery = z.object({
  scope: z.enum(["mine", "all"]).default("mine").openapi({
    description:
      "mine: the caller's own ideas (suggestion:read); all: every idea (suggestion:manage).",
  }),
  status: z.enum(["open", "closed"]).optional(),
});

export const createSuggestionBody = z
  .object({
    title: z.string().trim().min(1).max(MAX_TITLE),
    body: z.string().max(MAX_BODY).nullable().optional(),
    anonymous: z.boolean().optional().openapi({
      description: "Reviewers never learn who sent it.",
    }),
  })
  .openapi("SuggestionCreate");

export const answerSuggestionBody = z
  .object({
    answer: z.string().trim().min(1).max(MAX_ANSWER),
    close: z.boolean().optional().openapi({
      description: "Close the idea with this answer.",
    }),
  })
  .openapi("SuggestionAnswer");

export const convertSuggestionBody = z
  .object({
    projectId: id,
    title: z.string().trim().min(1).max(MAX_TITLE).nullable().optional(),
  })
  .openapi("SuggestionConvert");
