import { apiRouter, type BaseVariables } from "../openapi";
import { quoteReader } from "../sales-quote";
import { askInWords } from "./ask";
import { demandFacts, demandSuggestion } from "./demand";
import {
  ACTION_INSTRUCTIONS,
  actionFacts,
  DELIVERY_INSTRUCTIONS,
  DEMAND_INSTRUCTIONS,
  deliveryFacts,
} from "./planning";
import {
  COMPARE_INSTRUCTIONS,
  comparisonFacts,
  LATE_INSTRUCTIONS,
  lateOrderFacts,
  REVIEW_INSTRUCTIONS,
  supplierFacts,
} from "./purchasing";
import {
  checkRequestRoute,
  compareQuotesRoute,
  draftCoverRoute,
  draftScopeRoute,
  explainActionRoute,
  explainChangeRoute,
  explainDeliveryRoute,
  explainForecastRoute,
  explainOperationRoute,
  forecastSuggestionRoute,
  lateMessageRoute,
  quoteChecklistRoute,
  similarQuotesRoute,
  supplierReviewRoute,
} from "./routes";
import {
  COVER_INSTRUCTIONS,
  checkRequest,
  draftFacts,
  quoteChecklist,
  SCOPE_INSTRUCTIONS,
} from "./sales";
import {
  CHANGE_INSTRUCTIONS,
  changeFacts,
  OPERATION_INSTRUCTIONS,
  operationFacts,
} from "./scheduling";
import { similarQuotes } from "./similar-quotes";

// AI help in Sales, Purchasing, Planning and Scheduling: what each route
// (routes.ts) does. The facts come from those apps' own reads.

type Variables = BaseVariables & { workspaceId: string };

const aiCommercial = apiRouter<Variables>()
  .openapi(explainActionRoute, async (c) =>
    askInWords(c, {
      feature: "planning_assist",
      app: "planning",
      instructions: ACTION_INSTRUCTIONS,
      request: "Explain the suggestion.",
      facts: await actionFacts(c, c.req.valid("param").actionId),
      locale: c.req.valid("json").locale,
    }),
  )
  .openapi(explainDeliveryRoute, async (c) => {
    const { locale, ...input } = c.req.valid("json");
    return askInWords(c, {
      feature: "planning_assist",
      app: "planning",
      instructions: DELIVERY_INSTRUCTIONS,
      request: "Explain the date.",
      facts: await deliveryFacts(c.get("workspaceId"), input),
      locale,
    });
  })
  .openapi(forecastSuggestionRoute, async (c) =>
    c.json(
      await demandSuggestion(c.get("workspaceId"), c.req.valid("query")),
      200,
    ),
  )
  .openapi(explainForecastRoute, async (c) => {
    const { locale, ...input } = c.req.valid("json");
    return askInWords(c, {
      feature: "planning_assist",
      app: "planning",
      instructions: DEMAND_INSTRUCTIONS,
      request: "Explain the suggested demand.",
      facts: demandFacts(await demandSuggestion(c.get("workspaceId"), input)),
      locale,
    });
  })
  .openapi(explainOperationRoute, async (c) =>
    askInWords(c, {
      feature: "planning_assist",
      app: "scheduling",
      instructions: OPERATION_INSTRUCTIONS,
      request: "Explain why the operation is planned then.",
      ...(await operationFacts(c, c.req.valid("param").operationId)),
      locale: c.req.valid("json").locale,
    }),
  )
  .openapi(explainChangeRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    return askInWords(c, {
      feature: "planning_assist",
      app: "scheduling",
      instructions: CHANGE_INSTRUCTIONS,
      request: "Explain what would change.",
      ...(await changeFacts(c, orderId)),
      locale: c.req.valid("json").locale,
    });
  })
  .openapi(similarQuotesRoute, async (c) =>
    c.json(
      await similarQuotes(await quoteReader(c), c.req.valid("param").quoteId),
      200,
    ),
  )
  .openapi(quoteChecklistRoute, async (c) =>
    c.json(await quoteChecklist(c, c.req.valid("param").quoteId), 200),
  )
  .openapi(checkRequestRoute, async (c) =>
    c.json(
      await checkRequest(c, c.req.valid("param").quoteId, c.req.valid("json")),
      200,
    ),
  )
  .openapi(draftCoverRoute, async (c) =>
    askInWords(c, {
      feature: "sales_assist",
      app: "sales",
      tier: "balanced",
      instructions: COVER_INSTRUCTIONS,
      request: "Write the message.",
      ...(await draftFacts(c, c.req.valid("param").quoteId, "cover")),
      locale: c.req.valid("json").locale,
    }),
  )
  .openapi(draftScopeRoute, async (c) =>
    askInWords(c, {
      feature: "sales_assist",
      app: "sales",
      tier: "balanced",
      instructions: SCOPE_INSTRUCTIONS,
      request: "Write the scope.",
      ...(await draftFacts(c, c.req.valid("param").quoteId, "scope")),
      locale: c.req.valid("json").locale,
    }),
  )
  .openapi(compareQuotesRoute, async (c) =>
    askInWords(c, {
      feature: "purchasing_assist",
      app: "purchasing",
      tier: "balanced",
      instructions: COMPARE_INSTRUCTIONS,
      request: "Compare the offers.",
      facts: await comparisonFacts(c, c.req.valid("param").rfqId),
      locale: c.req.valid("json").locale,
      maxTokens: 2_500,
    }),
  )
  .openapi(lateMessageRoute, async (c) =>
    askInWords(c, {
      feature: "purchasing_assist",
      app: "purchasing",
      tier: "balanced",
      instructions: LATE_INSTRUCTIONS,
      request: "Write the message.",
      ...(await lateOrderFacts(c, c.req.valid("param").orderId)),
      locale: c.req.valid("json").locale,
    }),
  )
  .openapi(supplierReviewRoute, async (c) =>
    askInWords(c, {
      feature: "purchasing_assist",
      app: "purchasing",
      tier: "balanced",
      instructions: REVIEW_INSTRUCTIONS,
      request: "Summarise the record.",
      facts: await supplierFacts(c, c.req.valid("param").supplierId),
      locale: c.req.valid("json").locale,
      maxTokens: 2_500,
    }),
  );

export default aiCommercial;
