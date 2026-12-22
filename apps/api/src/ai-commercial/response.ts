import { SALES_QUOTE_STATUSES } from "../database/schema";
import { responseTimestamp, z } from "../openapi";
import { QUOTE_CHECKS, REQUEST_TOPICS } from "./sales";

// What the sales, purchasing and planning helpers answer with, apart from
// streamed text.

const named = z.object({ id: z.string(), name: z.string() });
const amount = z.string().openapi({ example: "12.5" });
const method = z
  .enum(["moving_average", "exponential_smoothing", "seasonal_naive"])
  .openapi({
    description:
      "The average of the last weeks, an average in which recent weeks count more, or the same week of last year.",
  });

const tried = z.object({
  method,
  parameter: z.number().nullable().openapi({
    description: "The weeks averaged, or the smoothing factor.",
  }),
  error: amount.openapi({
    description: "How far off it was per week, on average, in past weeks.",
  }),
});

export const forecastSuggestionSchema = z
  .object({
    item: z.object({
      id: z.string(),
      number: z.string(),
      name: z.string(),
      unit: z.string(),
    }),
    siteId: z.string(),
    historyWeeks: z.number().int().openapi({
      description: "Full weeks since the first sale, 156 at most.",
    }),
    weeksWithDemand: z.number().int(),
    neededWeeks: z.number().int(),
    neededWeeksWithDemand: z.number().int(),
    history: z
      .array(
        z.object({
          week: z.string(),
          number: z.number().int(),
          quantity: amount,
        }),
      )
      .openapi({ description: "The last weeks, oldest first." }),
    suggestion: tried
      .extend({
        average: amount.openapi({
          description: "Sold per week over the weeks tested.",
        }),
        testedWeeks: z.number().int(),
        methods: z.array(tried).openapi({
          description: "The best of each method, the one used first.",
        }),
        weeks: z.array(
          z.object({
            week: z.string(),
            number: z.number().int(),
            quantity: amount,
            current: amount.nullable().openapi({
              description: "The expected demand entered now.",
            }),
          }),
        ),
      })
      .nullable()
      .openapi({ description: "Null with too little history." }),
  })
  .openapi("ForecastSuggestion");

export const similarQuotesSchema = z
  .object({
    quotes: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        revision: z.number().int(),
        status: z.enum(SALES_QUOTE_STATUSES),
        customer: named,
        sameCustomer: z.boolean(),
        currency: z.string(),
        createdAt: responseTimestamp,
        lostReason: z.string().nullable(),
        moreLines: z.number().int().openapi({
          description: "Matching lines beyond the ones listed.",
        }),
        lines: z.array(
          z.object({
            id: z.string(),
            by: z.enum(["item", "part_number", "words"]).openapi({
              description:
                "Why it matches: the same item, the same customer part number, or the same words.",
            }),
            item: named.extend({ number: z.string() }).nullable(),
            description: z.string(),
            unitCode: z.string().nullable(),
            breaks: z.array(
              z.object({
                quantity: amount,
                unitPrice: amount.nullable().openapi({
                  description: "Null without sales_price:read.",
                }),
                leadTimeDays: z.number().int().nullable(),
                accepted: z.boolean(),
              }),
            ),
          }),
        ),
      }),
    ),
  })
  .openapi("SimilarQuotes");

export const quoteChecklistSchema = z
  .object({
    checks: z.array(
      z.object({
        check: z.enum(QUOTE_CHECKS),
        ok: z.boolean(),
        count: z.number().int().openapi({
          description: "Lines it is missing on, or 1 for the quote itself.",
        }),
      }),
    ),
    requestTask: z
      .object({
        id: z.string(),
        key: z.string(),
        title: z.string(),
        projectId: z.string(),
      })
      .nullable()
      .openapi({
        description: "The request the quote came from, if the caller sees it.",
      }),
  })
  .openapi("QuoteChecklist");

export const requestTopicsSchema = z
  .object({
    topics: z.array(
      z.object({
        topic: z.enum(REQUEST_TOPICS),
        quote: z.string().nullable().openapi({
          description:
            "The words of the request that state it; null: the request doesn't say.",
        }),
      }),
    ),
  })
  .openapi("RequestTopics");
