import { z } from "../openapi";
import { isValidDateString } from "../utils/calendar-date";

const idempotencyKey = z.string().min(8).max(200).openapi({
  description:
    "A key of your own per submission: sending the same one again does nothing new and answers with the first result.",
});

export const workspaceParam = z.object({ workspaceId: z.string() });
export const orderParam = workspaceParam.extend({ orderId: z.string() });
export const costParam = orderParam.extend({ costId: z.string() });
export const versionParam = orderParam.extend({
  version: z.coerce.number().int().min(1).max(100_000),
});

export const addCostBody = z.object({
  amount: z
    .string()
    .regex(/^-?\d{1,12}(\.\d{1,4})?$/, { message: "A decimal number as text" })
    .refine((value) => Number(value) !== 0, { message: "Can't be zero" })
    .openapi({
      description:
        "In the order's currency, as text, at most 4 decimals. Below zero takes cost off, for example scrap that was sold.",
    }),
  entryDate: z
    .string()
    .refine(isValidDateString, {
      message: "Not a calendar date (YYYY-MM-DD)",
    })
    .optional()
    .openapi({
      description: "A calendar date, YYYY-MM-DD. Today when left out.",
    }),
  note: z.string().trim().min(1).max(500).openapi({
    description: "What the cost is for.",
  }),
  idempotencyKey: idempotencyKey.optional(),
});

export const saveRecordBody = z.object({
  correctionReason: z.string().trim().max(500).optional().openapi({
    description:
      "Why the record is corrected. Needed when the newest version is confirmed.",
  }),
  idempotencyKey: idempotencyKey.optional(),
});

export const recordPdfQuery = z.object({
  locale: z.string().max(35).optional().openapi({
    description:
      "Language to write in, for example de-DE. Your saved language when left out.",
  }),
  paper: z.enum(["a4", "letter"]).optional(),
});

export const dashboardQuery = z.object({
  days: z.coerce.number().int().min(1).max(366).default(30).openapi({
    description:
      "How many days back from today, today included. Charts go by day up to 31 days, else by week.",
  }),
});

export const inProgressQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
