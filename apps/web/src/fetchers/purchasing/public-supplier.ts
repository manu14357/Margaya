import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// What a supplier reads and sends from a link, without signing in. The token
// goes in a header, so no request address ever carries it.

const api = () => client["public-supplier"];
type Api = ReturnType<typeof api>;

export type PublicQuote = InferResponseType<Api["quote"]["$get"], 200>;
export type PublicQuoteLine = PublicQuote["lines"][number];
export type QuoteAnswer = InferRequestType<Api["quote"]["$post"]>["json"];
export type PublicOrder = InferResponseType<Api["order"]["$get"], 200>;
export type PublicCompany = PublicQuote["company"];
export type OrderConfirmation = InferRequestType<
  Api["order"]["confirm"]["$post"]
>["json"];

// Through `init`, as plain headers: the shared client drops what is passed as
// the typed `header` argument.
const as = (token: string) => ({
  init: { headers: { "x-share-token": token } },
});

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export const getPublicQuote = async (token: string) =>
  json<PublicQuote>(await api().quote.$get({ header: {} }, as(token)));

export const submitPublicQuote = async (token: string, answer: QuoteAnswer) =>
  json<PublicQuote>(
    await api().quote.$post({ header: {}, json: answer }, as(token)),
  );

export const declinePublicQuote = async (
  token: string,
  input: { name: string; reason: string | null },
) =>
  json<PublicQuote>(
    await api().quote.decline.$post({ header: {}, json: input }, as(token)),
  );

export const getPublicOrder = async (token: string) =>
  json<PublicOrder>(await api().order.$get({ header: {} }, as(token)));

export const confirmPublicOrder = async (
  token: string,
  confirmation: OrderConfirmation,
) =>
  json<PublicOrder>(
    await api().order.confirm.$post(
      { header: {}, json: confirmation },
      as(token),
    ),
  );
