import { type AiStreamHandlers, client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { ok, streamAiRoute } from "./ai";

// AI help in Sales, Purchasing, Planning and Scheduling. The streamed texts
// are for a person to read or edit; nothing here saves or sends. The
// suggested demand, similar quotes and the checklist are found by code and
// work with AI off.

const helper = () => client["ai-commercial"][":workspaceId"];
type Helper = ReturnType<typeof helper>;
const quote = () => helper().quotes[":quoteId"];

type StreamOptions = AiStreamHandlers & { signal?: AbortSignal };

export type AiHelpLocale = InferRequestType<
  ReturnType<typeof quote>["cover"]["$post"]
>["json"]["locale"];

/** What to put into words. */
export type AiHelpTopic =
  | { kind: "planning_action"; actionId: string }
  | {
      kind: "delivery";
      input: Omit<
        InferRequestType<
          Helper["planning"]["delivery"]["explain"]["$post"]
        >["json"],
        "locale"
      >;
    }
  | {
      kind: "forecast";
      input: { itemId: string; siteId: string; from?: string; weeks: number };
    }
  | { kind: "operation"; operationId: string }
  | { kind: "schedule_change"; orderId: string }
  | { kind: "quote_cover"; quoteId: string }
  | { kind: "quote_scope"; quoteId: string }
  | { kind: "rfq_compare"; rfqId: string }
  | { kind: "late_order"; orderId: string }
  | { kind: "supplier_review"; supplierId: string };

export function aiHelpPath(topic: AiHelpTopic): string {
  const id = encodeURIComponent;
  switch (topic.kind) {
    case "planning_action":
      return `planning/actions/${id(topic.actionId)}/explain`;
    case "delivery":
      return "planning/delivery/explain";
    case "forecast":
      return "planning/forecast-suggestion/explain";
    case "operation":
      return `scheduling/operations/${id(topic.operationId)}/explain`;
    case "schedule_change":
      return `scheduling/orders/${id(topic.orderId)}/what-if/explain`;
    case "quote_cover":
      return `quotes/${id(topic.quoteId)}/cover`;
    case "quote_scope":
      return `quotes/${id(topic.quoteId)}/scope`;
    case "rfq_compare":
      return `rfqs/${id(topic.rfqId)}/compare`;
    case "late_order":
      return `purchase-orders/${id(topic.orderId)}/late-message`;
    case "supplier_review":
      return `suppliers/${id(topic.supplierId)}/review`;
  }
}

export function streamAiHelp(
  workspaceId: string,
  topic: AiHelpTopic,
  locale: AiHelpLocale,
  options: StreamOptions,
) {
  return streamAiRoute(
    `/ai-commercial/${encodeURIComponent(workspaceId)}/${aiHelpPath(topic)}`,
    { ...("input" in topic ? topic.input : {}), ...(locale ? { locale } : {}) },
    options,
  );
}

export type ForecastSuggestion = InferResponseType<
  Helper["planning"]["forecast-suggestion"]["$get"],
  200
>;

export async function getForecastSuggestion(
  workspaceId: string,
  input: { itemId: string; siteId: string; from?: string; weeks: number },
): Promise<ForecastSuggestion> {
  return ok(
    await helper().planning["forecast-suggestion"].$get({
      param: { workspaceId },
      query: { ...input, weeks: String(input.weeks) },
    }),
  ) as Promise<ForecastSuggestion>;
}

export type SimilarQuotes = InferResponseType<
  ReturnType<typeof quote>["similar"]["$get"],
  200
>;

export async function getSimilarQuotes(workspaceId: string, quoteId: string) {
  return ok(
    await quote().similar.$get({ param: { workspaceId, quoteId } }),
  ) as Promise<SimilarQuotes>;
}

export type QuoteChecklist = InferResponseType<
  ReturnType<typeof quote>["checklist"]["$get"],
  200
>;

export async function getQuoteChecklist(workspaceId: string, quoteId: string) {
  return ok(
    await quote().checklist.$get({ param: { workspaceId, quoteId } }),
  ) as Promise<QuoteChecklist>;
}

export type RequestTopics = InferResponseType<
  ReturnType<typeof quote>["request-check"]["$post"],
  200
>;

export async function checkQuoteRequest(
  workspaceId: string,
  quoteId: string,
  json: InferRequestType<
    ReturnType<typeof quote>["request-check"]["$post"]
  >["json"],
) {
  return ok(
    await quote()["request-check"].$post({
      param: { workspaceId, quoteId },
      json,
    }),
  ) as Promise<RequestTopics>;
}
