import { z } from "../openapi";
import { MAX_PADDING, MAX_TEMPLATE_LENGTH, MIN_PADDING } from "./format";

export const numberingWorkspaceParam = z.object({ workspaceId: z.string() });

export const numberingSequenceParam = z.object({
  workspaceId: z.string(),
  key: z.string().max(64).openapi({
    description: "The sequence key, for example quality_issue.",
  }),
});

export const numberingPreviewQuery = z.object({
  siteCode: z.string().max(32).optional().openapi({
    description: "Fills {site} in the preview.",
  }),
});

const template = z.string().max(MAX_TEMPLATE_LENGTH).openapi({
  description:
    "Text before or after the counter. Tokens {yyyy}, {yy}, {mm}, {ww} (ISO week), {dd} and {site} are filled in the workspace time zone when a number is taken.",
});

export const updateSequenceBody = z
  .object({
    prefix: template.optional(),
    suffix: template.optional(),
    padding: z
      .number()
      .int()
      .min(MIN_PADDING)
      .max(MAX_PADDING)
      .optional()
      .openapi({
        description:
          "Minimum digits of the counter. A longer counter is printed whole, never cut.",
      }),
    next: z
      .number()
      .int()
      .min(1)
      .max(Number.MAX_SAFE_INTEGER)
      .optional()
      .openapi({
        description:
          "The next counter value. It can only move up; numbers are never given back.",
      }),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: "Send at least one field",
  });
