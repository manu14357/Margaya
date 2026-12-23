import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Requests for quote and supplier quotes. A price is null when the reader
// may not see prices: show "Hidden", never an empty price.

const rfqsApi = () => client.purchasing[":workspaceId"].rfqs;
const quotesApi = () => client.purchasing[":workspaceId"].quotes;
type Rfqs = ReturnType<typeof rfqsApi>;
type Quotes = ReturnType<typeof quotesApi>;
type OneRfq = Rfqs[":rfqId"];
type OneQuote = Quotes[":quoteId"];

export type RfqList = InferResponseType<Rfqs["$get"], 200>;
export type RfqSummary = RfqList["rfqs"][number];
export type RfqStatus = RfqSummary["status"];
export type RfqListQuery = InferRequestType<Rfqs["$get"]>["query"];
export type Rfq = InferResponseType<OneRfq["$get"], 200>;
export type RfqLine = Rfq["lines"][number];
export type RfqSupplier = Rfq["suppliers"][number];
export type CreateRfqInput = InferRequestType<Rfqs["$post"]>["json"];
export type UpdateRfqInput = InferRequestType<OneRfq["$patch"]>["json"];
export type RfqLineInput = InferRequestType<OneRfq["lines"]["$post"]>["json"];
export type RfqAction = InferRequestType<
  OneRfq["action"]["$post"]
>["json"]["action"];
export type Comparison = InferResponseType<OneRfq["compare"]["$get"], 200>;
export type ComparedLine = Comparison["lines"][number];
export type ComparedCell = ComparedLine["cells"][number];
export type ComparedQuote = Comparison["quotes"][number];
export type WinnerPick = InferRequestType<
  OneRfq["winners"]["$put"]
>["json"]["picks"][number];
export type OrderInput = InferRequestType<OneRfq["orders"]["$post"]>["json"];
export type CreatedOrders = InferResponseType<OneRfq["orders"]["$post"], 200>;
export type SentQuotes = InferResponseType<OneRfq["send"]["$post"], 200>;
export type SentQuote = SentQuotes["sent"][number];

export type QuoteList = InferResponseType<Quotes["$get"], 200>;
export type QuoteSummary = QuoteList["quotes"][number];
export type QuoteStatus = QuoteSummary["status"];
export type QuoteListQuery = InferRequestType<Quotes["$get"]>["query"];
export type Quote = InferResponseType<OneQuote["$get"], 200>;
export type QuoteLine = Quote["lines"][number];
export type QuotePrice = QuoteLine["prices"][number];
export type CreateQuoteInput = InferRequestType<Quotes["$post"]>["json"];
export type UpdateQuoteInput = InferRequestType<OneQuote["$patch"]>["json"];
export type QuoteLineInput = InferRequestType<
  OneQuote["lines"]["$post"]
>["json"];
export type QuoteActionInput = InferRequestType<
  OneQuote["action"]["$post"]
>["json"];
export type OrderQuoteInput = InferRequestType<
  OneQuote["orders"]["$post"]
>["json"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export const listRfqs = async (workspaceId: string, query: RfqListQuery) =>
  json<RfqList>(await rfqsApi().$get({ param: { workspaceId }, query }));

export const getRfq = async (workspaceId: string, rfqId: string) =>
  json<Rfq>(await rfqsApi()[":rfqId"].$get({ param: { workspaceId, rfqId } }));

export const createRfq = async (workspaceId: string, input: CreateRfqInput) =>
  json<Rfq>(await rfqsApi().$post({ param: { workspaceId }, json: input }));

export const updateRfq = async (
  workspaceId: string,
  rfqId: string,
  input: UpdateRfqInput,
) =>
  json<Rfq>(
    await rfqsApi()[":rfqId"].$patch({
      param: { workspaceId, rfqId },
      json: input,
    }),
  );

export const deleteRfq = async (workspaceId: string, rfqId: string) =>
  json<{ deleted: true }>(
    await rfqsApi()[":rfqId"].$delete({ param: { workspaceId, rfqId } }),
  );

export const addRfqLine = async (
  workspaceId: string,
  rfqId: string,
  line: RfqLineInput,
) =>
  json<Rfq>(
    await rfqsApi()[":rfqId"].lines.$post({
      param: { workspaceId, rfqId },
      json: line,
    }),
  );

export const updateRfqLine = async (
  workspaceId: string,
  rfqId: string,
  lineId: string,
  line: RfqLineInput,
) =>
  json<Rfq>(
    await rfqsApi()[":rfqId"].lines[":lineId"].$put({
      param: { workspaceId, rfqId, lineId },
      json: line,
    }),
  );

export const deleteRfqLine = async (
  workspaceId: string,
  rfqId: string,
  lineId: string,
) =>
  json<Rfq>(
    await rfqsApi()[":rfqId"].lines[":lineId"].$delete({
      param: { workspaceId, rfqId, lineId },
    }),
  );

export const addRfqSupplier = async (
  workspaceId: string,
  rfqId: string,
  supplierId: string,
) =>
  json<Rfq>(
    await rfqsApi()[":rfqId"].suppliers.$post({
      param: { workspaceId, rfqId },
      json: { supplierId },
    }),
  );

export const removeRfqSupplier = async (
  workspaceId: string,
  rfqId: string,
  supplierId: string,
) =>
  json<Rfq>(
    await rfqsApi()[":rfqId"].suppliers[":supplierId"].$delete({
      param: { workspaceId, rfqId, supplierId },
    }),
  );

export const sendRfq = async (
  workspaceId: string,
  rfqId: string,
  email: boolean,
) =>
  json<SentQuotes>(
    await rfqsApi()[":rfqId"].send.$post({
      param: { workspaceId, rfqId },
      json: { email },
    }),
  );

export const changeRfqStatus = async (
  workspaceId: string,
  rfqId: string,
  action: RfqAction,
) =>
  json<Rfq>(
    await rfqsApi()[":rfqId"].action.$post({
      param: { workspaceId, rfqId },
      json: { action },
    }),
  );

export const duplicateRfq = async (workspaceId: string, rfqId: string) =>
  json<Rfq>(
    await rfqsApi()[":rfqId"].duplicate.$post({
      param: { workspaceId, rfqId },
    }),
  );

export const compareRfq = async (workspaceId: string, rfqId: string) =>
  json<Comparison>(
    await rfqsApi()[":rfqId"].compare.$get({ param: { workspaceId, rfqId } }),
  );

export const chooseWinners = async (
  workspaceId: string,
  rfqId: string,
  picks: WinnerPick[],
) =>
  json<Comparison>(
    await rfqsApi()[":rfqId"].winners.$put({
      param: { workspaceId, rfqId },
      json: { picks },
    }),
  );

export const orderRfq = async (
  workspaceId: string,
  rfqId: string,
  input: OrderInput,
) =>
  json<CreatedOrders>(
    await rfqsApi()[":rfqId"].orders.$post({
      param: { workspaceId, rfqId },
      json: input,
    }),
  );

export const listQuotes = async (workspaceId: string, query: QuoteListQuery) =>
  json<QuoteList>(await quotesApi().$get({ param: { workspaceId }, query }));

export const getQuote = async (workspaceId: string, quoteId: string) =>
  json<Quote>(
    await quotesApi()[":quoteId"].$get({ param: { workspaceId, quoteId } }),
  );

export const createQuote = async (
  workspaceId: string,
  input: CreateQuoteInput,
) =>
  json<Quote>(await quotesApi().$post({ param: { workspaceId }, json: input }));

export const updateQuote = async (
  workspaceId: string,
  quoteId: string,
  input: UpdateQuoteInput,
) =>
  json<Quote>(
    await quotesApi()[":quoteId"].$patch({
      param: { workspaceId, quoteId },
      json: input,
    }),
  );

export const deleteQuote = async (workspaceId: string, quoteId: string) =>
  json<{ deleted: true }>(
    await quotesApi()[":quoteId"].$delete({ param: { workspaceId, quoteId } }),
  );

export const addQuoteLine = async (
  workspaceId: string,
  quoteId: string,
  line: QuoteLineInput,
) =>
  json<Quote>(
    await quotesApi()[":quoteId"].lines.$post({
      param: { workspaceId, quoteId },
      json: line,
    }),
  );

export const updateQuoteLine = async (
  workspaceId: string,
  quoteId: string,
  lineId: string,
  line: QuoteLineInput,
) =>
  json<Quote>(
    await quotesApi()[":quoteId"].lines[":lineId"].$put({
      param: { workspaceId, quoteId, lineId },
      json: line,
    }),
  );

export const deleteQuoteLine = async (
  workspaceId: string,
  quoteId: string,
  lineId: string,
) =>
  json<Quote>(
    await quotesApi()[":quoteId"].lines[":lineId"].$delete({
      param: { workspaceId, quoteId, lineId },
    }),
  );

export const sendQuote = async (
  workspaceId: string,
  quoteId: string,
  email: boolean,
) =>
  json<SentQuotes>(
    await quotesApi()[":quoteId"].send.$post({
      param: { workspaceId, quoteId },
      json: { email },
    }),
  );

export const changeQuoteStatus = async (
  workspaceId: string,
  quoteId: string,
  input: QuoteActionInput,
) =>
  json<Quote>(
    await quotesApi()[":quoteId"].action.$post({
      param: { workspaceId, quoteId },
      json: input,
    }),
  );

export const orderQuote = async (
  workspaceId: string,
  quoteId: string,
  input: OrderQuoteInput,
) =>
  json<CreatedOrders>(
    await quotesApi()[":quoteId"].orders.$post({
      param: { workspaceId, quoteId },
      json: input,
    }),
  );

/** What saving a quote's prices would change, old and new; writes nothing. */
export const previewQuotePrices = async (
  workspaceId: string,
  quoteId: string,
) =>
  json<SupplierPriceChanges>(
    await quotesApi()[":quoteId"].prices.$get({
      param: { workspaceId, quoteId },
    }),
  );
export type SupplierPriceChanges = {
  changes: {
    itemId: string;
    itemNumber: string;
    itemName: string;
    minQuantity: string;
    currency: string;
    currentPrice: string | null;
    newPrice: string;
    currentLeadTimeDays: number | null;
    newLeadTimeDays: number | null;
    newItem: boolean;
  }[];
};

export const saveQuotePrices = async (workspaceId: string, quoteId: string) =>
  json<{ saved: number }>(
    await quotesApi()[":quoteId"].prices.$post({
      param: { workspaceId, quoteId },
    }),
  );
