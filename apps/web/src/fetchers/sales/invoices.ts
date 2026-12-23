import { client, windowId } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/purchasing/suppliers";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// Invoices. Amounts are decimal text and null when the reader may not see
// prices: show "Hidden", never an empty price. Totals come from the API.

const api = () => client.sales[":workspaceId"].invoices;
const one = () => api()[":invoiceId"];
type Api = ReturnType<typeof api>;
type One = ReturnType<typeof one>;
type LineApi = One["lines"][":lineId"];

export type InvoiceList = InferResponseType<Api["$get"], 200>;
export type InvoiceSummary = InvoiceList["invoices"][number];
export type InvoiceStatus = InvoiceSummary["status"];
export type InvoiceListQuery = InferRequestType<Api["$get"]>["query"];
export type InvoiceSort = NonNullable<InvoiceListQuery["sort"]>;
export type InvoicesOwed = InferResponseType<Api["summary"]["$get"], 200>;
export type Invoice = InferResponseType<One["$get"], 200>;
export type InvoiceLine = Invoice["lines"][number];
export type CreatedInvoice = InferResponseType<Api["$post"], 200>;
export type CreateInvoiceInput = InferRequestType<Api["$post"]>["json"];
export type UpdateInvoiceInput = InferRequestType<One["$patch"]>["json"];
export type InvoiceLineInput = InferRequestType<One["lines"]["$post"]>["json"];
export type UpdateInvoiceLineInput = InferRequestType<
  LineApi["$patch"]
>["json"];
export type InvoiceLineDefaults = InferResponseType<
  One["line-defaults"]["$get"],
  200
>;
export type OrdersToInvoice = InferResponseType<Api["orders"]["$get"], 200>;
export type OrderToInvoice = OrdersToInvoice["orders"][number];
export type OrderLinesToInvoice = InferResponseType<
  Api["order-lines"][":orderId"]["$get"],
  200
>;
export type InvoiceEmailDraft = InferResponseType<One["email"]["$get"], 200>;
export type SendInvoiceEmailInput = InferRequestType<
  One["email"]["$post"]
>["json"];
export type PayInvoiceInput = InferRequestType<One["pay"]["$post"]>["json"];

export const INVOICES_PAGE = 50;

type Ref = { workspaceId: string; invoiceId: string };

export async function listInvoices(
  workspaceId: string,
  query: InvoiceListQuery,
) {
  return json<InvoiceList>(await api().$get({ param: { workspaceId }, query }));
}

/** What customers owe per currency; of one customer, or of all. */
export async function getInvoicesOwed(
  workspaceId: string,
  customerId?: string,
) {
  return json<InvoicesOwed>(
    await api().summary.$get({ param: { workspaceId }, query: { customerId } }),
  );
}

export async function getInvoice(param: Ref) {
  return json<Invoice>(await one().$get({ param }));
}

export async function listOrdersToInvoice(
  workspaceId: string,
  query: { q?: string; customerId?: string },
) {
  return json<OrdersToInvoice>(
    await api().orders.$get({ param: { workspaceId }, query }),
  );
}

export async function getOrderLinesToInvoice(param: {
  workspaceId: string;
  orderId: string;
}) {
  return json<OrderLinesToInvoice>(
    await api()["order-lines"][":orderId"].$get({ param }),
  );
}

export async function createInvoice(
  workspaceId: string,
  input: CreateInvoiceInput,
) {
  return json<CreatedInvoice>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateInvoice(param: Ref, input: UpdateInvoiceInput) {
  return json<Invoice>(await one().$patch({ param, json: input }));
}

export async function deleteInvoice(param: Ref) {
  const response = await one().$delete({ param });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function copyInvoice(
  param: Ref,
  input: { acknowledgedWarnings?: string[]; idempotencyKey: string },
) {
  return json<CreatedInvoice>(await one().copy.$post({ param, json: input }));
}

export async function getInvoiceLineDefaults(
  param: Ref,
  query: { itemId: string; quantity?: string },
) {
  return json<InvoiceLineDefaults>(
    await one()["line-defaults"].$get({ param, query }),
  );
}

export async function addInvoiceLine(param: Ref, input: InvoiceLineInput) {
  return json<Invoice>(await one().lines.$post({ param, json: input }));
}

export async function updateInvoiceLine(
  param: Ref,
  lineId: string,
  input: UpdateInvoiceLineInput,
) {
  return json<Invoice>(
    await one().lines[":lineId"].$patch({
      param: { ...param, lineId },
      json: input,
    }),
  );
}

export async function removeInvoiceLine(param: Ref, lineId: string) {
  return json<Invoice>(
    await one().lines[":lineId"].$delete({ param: { ...param, lineId } }),
  );
}

export async function markInvoiceSent(
  param: Ref,
  acknowledgedWarnings: string[],
) {
  return json<Invoice>(
    await one().send.$post({ param, json: { acknowledgedWarnings } }),
  );
}

export async function markInvoicePaid(param: Ref, input: PayInvoiceInput) {
  return json<Invoice>(await one().pay.$post({ param, json: input }));
}

export async function markInvoiceUnpaid(param: Ref) {
  return json<Invoice>(await one().unpay.$post({ param }));
}

export async function voidInvoice(param: Ref, reason: string) {
  return json<Invoice>(await one().void.$post({ param, json: { reason } }));
}

export async function getInvoiceEmailDraft(param: Ref, locale: string) {
  return json<InvoiceEmailDraft>(
    await one().email.$get({ param, query: { locale } }),
  );
}

export async function sendInvoiceEmail(
  param: Ref,
  input: SendInvoiceEmailInput,
) {
  return json<InferResponseType<One["email"]["$post"], 200>>(
    await one().email.$post({ param, json: input }),
  );
}

// Files are binary: read with fetch, as every other download is.
async function download(url: URL, fallback: string) {
  const response = await fetch(url, {
    credentials: "include",
    headers: { "X-Margaya-Window-Id": windowId },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return {
    blob: await response.blob(),
    fileName: fileNameFromDisposition(
      response.headers.get("Content-Disposition"),
      fallback,
    ),
    truncated: response.headers.get("X-Margaya-Truncated") === "true",
  };
}

export async function downloadInvoicePdf(param: Ref, locale: string) {
  const url = one().pdf.$url({ param, query: {} });
  url.searchParams.set("locale", locale);
  return download(url, "invoice.pdf");
}

/** The list as CSV, one row per line; `query` holds the list's own filters. */
export async function exportInvoices(
  workspaceId: string,
  query: Record<string, string | undefined>,
) {
  const url = api().export.$url({ param: { workspaceId }, query: {} });
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value);
  }
  return download(url, "invoices.csv");
}
