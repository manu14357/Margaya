import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { readPdf } from "./quotes";

// What a customer reads and answers from a quote's link, without signing in.
// The token goes in a header, so no request address ever carries it.

const api = () => client["public-customer"].quote;
type Api = ReturnType<typeof api>;

export type PublicQuote = InferResponseType<Api["$get"], 200>;
export type PublicQuoteLine = PublicQuote["lines"][number];
export type QuoteAcceptance = InferRequestType<Api["accept"]["$post"]>["json"];
export type QuoteRefusal = InferRequestType<Api["decline"]["$post"]>["json"];

// Through `init`, as plain headers: the shared client drops what is passed as
// the typed `header` argument.
const as = (token: string) => ({
  init: { headers: { "x-share-token": token } },
});

async function json(response: Response): Promise<PublicQuote> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as PublicQuote;
}

export const getPublicQuote = async (token: string) =>
  json(await api().$get({ header: {} }, as(token)));

export const acceptPublicQuote = async (
  token: string,
  input: QuoteAcceptance,
) => json(await api().accept.$post({ header: {}, json: input }, as(token)));

export const declinePublicQuote = async (token: string, input: QuoteRefusal) =>
  json(await api().decline.$post({ header: {}, json: input }, as(token)));

/** The quote as it was sent, as a PDF in the reader's language. */
export async function downloadPublicQuotePdf(token: string, locale: string) {
  const url = api().pdf.$url({ query: {} });
  url.searchParams.set("locale", locale);
  return readPdf(
    await fetch(url, { headers: { "x-share-token": token } }),
    "quote.pdf",
  );
}
