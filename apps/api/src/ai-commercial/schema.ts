import { answerLocale } from "../ai-translate/schema";
import { z } from "../openapi";
import { MAX_GRID_WEEKS } from "../planning/types";

// What the sales, purchasing and planning helpers accept.

const id = z.string().min(1).max(64);
const day = z.iso.date();
const quantity = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, "a number like 12 or 12.5")
  .openapi({ example: "40" });

const workspaceParam = z.object({ workspaceId: z.string() });
export const actionParam = workspaceParam.extend({ actionId: z.string() });
export const operationParam = workspaceParam.extend({
  operationId: z.string(),
});
export const workOrderParam = workspaceParam.extend({ orderId: z.string() });
export const quoteParam = workspaceParam.extend({ quoteId: z.string() });
export const rfqParam = workspaceParam.extend({ rfqId: z.string() });
export const purchaseOrderParam = workspaceParam.extend({
  orderId: z.string(),
});
export const supplierParam = workspaceParam.extend({ supplierId: z.string() });
export { workspaceParam };

export const wordsBody = z
  .strictObject({ locale: answerLocale })
  .openapi("AiInWordsInput");

export const deliveryBody = z
  .strictObject({
    itemId: id,
    siteId: id.optional().openapi({ description: "Left out: the usual site." }),
    quantity,
    date: day
      .optional()
      .openapi({ description: "The day the customer asks for." }),
    salesOrderId: id.optional().openapi({
      description: "The order being checked: its own lines don't count twice.",
    }),
    locale: answerLocale,
  })
  .openapi("AiDeliveryExplainInput");

const suggestion = {
  itemId: id,
  siteId: id,
  from: day.optional().openapi({
    description:
      "Any day of the first week. Weeks already over are left out; this week by default.",
  }),
};

export const suggestionQuery = z.object({
  ...suggestion,
  weeks: z.coerce.number().int().min(1).max(MAX_GRID_WEEKS).default(12),
});

export const suggestionBody = z
  .strictObject({
    ...suggestion,
    weeks: z.number().int().min(1).max(MAX_GRID_WEEKS).default(12),
    locale: answerLocale,
  })
  .openapi("AiForecastExplainInput");

export const requestCheckBody = z
  .strictObject({
    text: z.string().trim().min(1).max(12_000).optional().openapi({
      description:
        "The customer's request, pasted. Left out: the description of the quote's request task.",
    }),
    locale: answerLocale,
  })
  .openapi("AiRequestCheckInput");
