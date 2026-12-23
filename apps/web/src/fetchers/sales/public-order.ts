import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// What a customer reads from an order's link, without signing in. The token
// goes in a header, so no request address ever carries it.

const api = () => client["public-customer"].order;
type Api = ReturnType<typeof api>;

export type PublicSalesOrder = InferResponseType<Api["$get"], 200>;
export type PublicOrderFile = PublicSalesOrder["files"][number];

// Through `init`, as plain headers: the shared client drops what is passed as
// the typed `header` argument.
const as = (token: string) => ({
  init: { headers: { "x-share-token": token } },
});

export async function getPublicSalesOrder(
  token: string,
): Promise<PublicSalesOrder> {
  const response = await api().$get({ header: {} }, as(token));
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as PublicSalesOrder;
}

export async function getPublicOrderFile(
  token: string,
  fileId: string,
): Promise<Blob> {
  const response = await api().files[":fileId"].$get(
    { header: {}, param: { fileId } },
    as(token),
  );
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.blob();
}
