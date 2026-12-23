import { client, windowId } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// Sales quotes. Amounts are decimal text and null when the reader may not see
// them: show "Hidden", never an empty price. Totals come from the API.

const sales = () => client.sales[":workspaceId"];
const api = () => sales().quotes;
const one = () => api()[":quoteId"];
type Api = ReturnType<typeof api>;
type One = ReturnType<typeof one>;

export type QuoteList = InferResponseType<Api["$get"], 200>;
export type QuoteSummary = QuoteList["quotes"][number];
export type QuoteStatus = QuoteSummary["status"];
export type QuoteListQuery = InferRequestType<Api["$get"]>["query"];
export type QuoteSort = NonNullable<QuoteListQuery["sort"]>;
export type Quote = InferResponseType<One["$get"], 200>;
export type QuoteLine = Quote["lines"][number];
export type QuoteBreak = QuoteLine["breaks"][number];
export type CreatedQuote = InferResponseType<Api["$post"], 200>;
export type CreateQuoteInput = InferRequestType<Api["$post"]>["json"];
export type UpdateQuoteInput = InferRequestType<One["$patch"]>["json"];
export type AddLinesInput = InferRequestType<One["lines"]["$post"]>["json"];
export type QuoteLineInput = AddLinesInput["lines"][number];
export type UpdateLineInput = InferRequestType<
  One["lines"][":lineId"]["$patch"]
>["json"];
export type SendInput = InferRequestType<One["send"]["$post"]>["json"];
export type SentQuote = InferResponseType<One["send"]["$post"], 200>;
export type EmailInput = InferRequestType<One["email"]["$post"]>["json"];
export type AcceptInput = InferRequestType<One["accept"]["$post"]>["json"];
export type LoseInput = InferRequestType<One["lose"]["$post"]>["json"];
export type CopyInput = InferRequestType<One["copy"]["$post"]>["json"];
export type QuoteEmailDraft = InferResponseType<
  One["email-draft"]["$get"],
  200
>;
export type QuoteComparison = InferResponseType<One["compare"]["$get"], 200>;
export type SalesReason = InferResponseType<
  ReturnType<typeof sales>["reasons"]["$get"],
  200
>["reasons"][number];

export const QUOTES_PAGE = 50;

export type QuoteRef = { workspaceId: string; quoteId: string };

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function listQuotes(workspaceId: string, query: QuoteListQuery) {
  return json<QuoteList>(await api().$get({ param: { workspaceId }, query }));
}

export async function getQuote(param: QuoteRef) {
  return json<Quote>(await one().$get({ param }));
}

export async function createQuote(
  workspaceId: string,
  input: CreateQuoteInput,
) {
  return json<CreatedQuote>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateQuote(param: QuoteRef, input: UpdateQuoteInput) {
  return json<Quote>(await one().$patch({ param, json: input }));
}

/** `restoredId`: the revision that stands again without this draft. */
export async function deleteQuote(param: QuoteRef) {
  return json<{ restoredId: string | null }>(await one().$delete({ param }));
}

export async function addQuoteLines(param: QuoteRef, input: AddLinesInput) {
  return json<Quote>(await one().lines.$post({ param, json: input }));
}

export async function updateQuoteLine(
  param: QuoteRef,
  lineId: string,
  input: UpdateLineInput,
) {
  return json<Quote>(
    await one().lines[":lineId"].$patch({
      param: { ...param, lineId },
      json: input,
    }),
  );
}

export async function removeQuoteLine(param: QuoteRef, lineId: string) {
  return json<Quote>(
    await one().lines[":lineId"].$delete({ param: { ...param, lineId } }),
  );
}

export async function sortQuoteLines(param: QuoteRef, lineIds: string[]) {
  return json<Quote>(
    await one().lines.order.$put({ param, json: { lineIds } }),
  );
}

export async function repriceQuote(param: QuoteRef) {
  return json<{ changed: number; quote: Quote }>(
    await one().reprice.$post({ param }),
  );
}

export async function sendQuote(param: QuoteRef, input: SendInput) {
  return json<SentQuote>(await one().send.$post({ param, json: input }));
}

export async function emailQuote(param: QuoteRef, input: EmailInput) {
  return json<{ replayed: boolean }>(
    await one().email.$post({ param, json: input }),
  );
}

export async function getQuoteEmailDraft(param: QuoteRef, locale: string) {
  return json<QuoteEmailDraft>(
    await one()["email-draft"].$get({ param, query: { locale } }),
  );
}

export async function acceptQuote(param: QuoteRef, input: AcceptInput) {
  return json<Quote>(await one().accept.$post({ param, json: input }));
}

export async function loseQuote(param: QuoteRef, input: LoseInput) {
  return json<Quote>(await one().lose.$post({ param, json: input }));
}

export async function reviseQuote(param: QuoteRef) {
  return json<CreatedQuote>(await one().revise.$post({ param }));
}

export async function copyQuote(param: QuoteRef, input: CopyInput) {
  return json<CreatedQuote>(await one().copy.$post({ param, json: input }));
}

export async function cancelQuote(param: QuoteRef) {
  return json<Quote>(await one().cancel.$post({ param }));
}

/** Makes the order from what the customer took. */
export async function convertQuote(param: QuoteRef, idempotencyKey: string) {
  return json<{ id: string; number: string }>(
    await one().convert.$post({ param, json: { idempotencyKey } }),
  );
}

export async function compareQuotes(param: QuoteRef, otherId: string) {
  return json<QuoteComparison>(
    await one().compare.$get({ param, query: { with: otherId } }),
  );
}

/** Why a line wasn't quoted, and why a quote was lost. */
export async function listSalesReasons(workspaceId: string) {
  return json<{ reasons: SalesReason[] }>(
    await sales().reasons.$get({ param: { workspaceId } }),
  );
}

export async function readPdf(response: Response, fallback: string) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return {
    blob: await response.blob(),
    fileName: fileNameFromDisposition(
      response.headers.get("Content-Disposition"),
      fallback,
    ),
  };
}

/** The quote as the customer got it; a draft says that it is one. */
export async function downloadQuotePdf(param: QuoteRef, locale: string) {
  // Binary: read with fetch, as every other file download is.
  const url = one().pdf.$url({ param, query: {} });
  url.searchParams.set("locale", locale);
  return readPdf(
    await fetch(url, {
      credentials: "include",
      headers: { "X-Margaya-Window-Id": windowId },
    }),
    "quote.pdf",
  );
}

/** The list as CSV, one row per quantity; `query` holds the list's filters. */
export async function exportQuotes(
  workspaceId: string,
  query: Record<string, string | undefined>,
) {
  const url = api().export.$url({ param: { workspaceId }, query: {} });
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value);
  }
  const response = await fetch(url, {
    credentials: "include",
    headers: { "X-Margaya-Window-Id": windowId },
  });
  return {
    ...(await readPdf(response, "sales-quotes.csv")),
    truncated: response.headers.get("X-Margaya-Truncated") === "true",
  };
}
