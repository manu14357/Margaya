import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// What a customer reads from a portal link, without signing in. The token
// goes in a header, so no request address ever carries it.

const api = () => client["public-customer"].portal;
type Api = ReturnType<typeof api>;

export type CustomerPortal = InferResponseType<Api["$get"], 200>;
export type PortalOrder = CustomerPortal["orders"][number];
export type PortalQuote = CustomerPortal["quotes"][number];
export type PortalJob = CustomerPortal["jobs"][number];
export type PortalInvoice = CustomerPortal["invoices"][number];
export type PortalFile = CustomerPortal["files"][number];

// Through `init`, as plain headers: the shared client drops what is passed as
// the typed `header` argument.
const as = (token: string) => ({
  init: { headers: { "x-share-token": token } },
});

export async function getCustomerPortal(
  token: string,
): Promise<CustomerPortal> {
  const response = await api().$get({ header: {} }, as(token));
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as CustomerPortal;
}

export async function getPortalFile(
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
