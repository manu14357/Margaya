import { client, windowId } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/purchasing/suppliers";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// Sales orders and the sales dashboard. Amounts are decimal text and null
// when the reader may not see prices: show "Hidden", never an empty price.

const sales = () => client.sales[":workspaceId"];
const api = () => sales().orders;
const one = () => api()[":orderId"];
type Api = ReturnType<typeof api>;
type One = ReturnType<typeof one>;
type LineApi = One["lines"][":lineId"];

export type SalesOrderList = InferResponseType<Api["$get"], 200>;
export type SalesOrderSummary = SalesOrderList["orders"][number];
export type SalesOrderStatus = SalesOrderSummary["status"];
export type SalesOrderQuery = InferRequestType<Api["$get"]>["query"];
export type SalesOrderSort = NonNullable<SalesOrderQuery["sort"]>;
export type SalesOrder = InferResponseType<One["$get"], 200>;
export type SalesOrderLine = SalesOrder["lines"][number];
export type SalesOrderWork = SalesOrderLine["work"][number];
export type CreatedSalesOrder = InferResponseType<Api["$post"], 200>;
export type CreateSalesOrderInput = InferRequestType<Api["$post"]>["json"];
export type UpdateSalesOrderInput = InferRequestType<One["$patch"]>["json"];
export type AddSalesOrderLinesInput = InferRequestType<
  One["lines"]["$post"]
>["json"];
export type SalesOrderLineInput = AddSalesOrderLinesInput["lines"][number];
export type UpdateSalesOrderLineInput = InferRequestType<
  LineApi["$patch"]
>["json"];
export type SalesOrderLineDefaults = InferResponseType<
  One["line-defaults"]["$get"],
  200
>;
export type SalesOrderCheck = InferResponseType<One["confirm"]["$get"], 200>;
export type SalesOrderConfirmed = InferResponseType<
  One["confirm"]["$post"],
  200
>;
export type ShipSalesOrderInput = InferRequestType<
  One["ship"]["$post"]
>["json"];
export type SalesShipment = InferResponseType<One["ship"]["$post"], 200>;
export type MakeSalesOrderLineInput = InferRequestType<
  LineApi["make"]["$post"]
>["json"];
export type SalesOrderEmailDraft = InferResponseType<One["email"]["$get"], 200>;
export type SendSalesOrderInput = InferRequestType<
  One["email"]["$post"]
>["json"];
export type SalesDashboard = InferResponseType<
  ReturnType<typeof sales>["dashboard"]["$get"],
  200
>;
export type SalesItemDemand = InferResponseType<
  ReturnType<typeof sales>["items"][":itemId"]["demand"]["$get"],
  200
>;

export const SALES_ORDERS_PAGE = 50;

export type SalesOrderRef = { workspaceId: string; orderId: string };

export async function listSalesOrders(
  workspaceId: string,
  query: SalesOrderQuery,
) {
  return json<SalesOrderList>(
    await api().$get({ param: { workspaceId }, query }),
  );
}

export async function getSalesOrder(param: SalesOrderRef) {
  return json<SalesOrder>(await one().$get({ param }));
}

export async function getSalesDashboard(
  workspaceId: string,
  months: number,
  customerId?: string,
) {
  return json<SalesDashboard>(
    await sales().dashboard.$get({
      param: { workspaceId },
      query: { months: String(months), ...(customerId ? { customerId } : {}) },
    }),
  );
}

/** What open orders still have to send of one item. */
export async function getSalesItemDemand(workspaceId: string, itemId: string) {
  return json<SalesItemDemand>(
    await sales().items[":itemId"].demand.$get({
      param: { workspaceId, itemId },
    }),
  );
}

export async function createSalesOrder(
  workspaceId: string,
  input: CreateSalesOrderInput,
) {
  return json<CreatedSalesOrder>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateSalesOrder(
  param: SalesOrderRef,
  input: UpdateSalesOrderInput,
) {
  return json<SalesOrder>(await one().$patch({ param, json: input }));
}

export async function deleteSalesOrder(param: SalesOrderRef) {
  const response = await one().$delete({ param });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function duplicateSalesOrder(
  param: SalesOrderRef,
  idempotencyKey: string,
) {
  return json<CreatedSalesOrder>(
    await one().duplicate.$post({ param, json: { idempotencyKey } }),
  );
}

export async function getSalesOrderLineDefaults(
  param: SalesOrderRef,
  query: { itemId: string; quantity?: string },
) {
  return json<SalesOrderLineDefaults>(
    await one()["line-defaults"].$get({ param, query }),
  );
}

export async function addSalesOrderLines(
  param: SalesOrderRef,
  input: AddSalesOrderLinesInput,
) {
  return json<SalesOrder>(await one().lines.$post({ param, json: input }));
}

export async function sortSalesOrderLines(
  param: SalesOrderRef,
  lineIds: string[],
) {
  return json<SalesOrder>(
    await one().lines.order.$put({ param, json: { lineIds } }),
  );
}

export async function updateSalesOrderLine(
  param: SalesOrderRef,
  lineId: string,
  input: UpdateSalesOrderLineInput,
) {
  return json<SalesOrder>(
    await one().lines[":lineId"].$patch({
      param: { ...param, lineId },
      json: input,
    }),
  );
}

export async function removeSalesOrderLine(
  param: SalesOrderRef,
  lineId: string,
) {
  return json<SalesOrder>(
    await one().lines[":lineId"].$delete({ param: { ...param, lineId } }),
  );
}

export async function closeSalesOrderLineShort(
  param: SalesOrderRef,
  lineId: string,
  input: { closedShort: boolean; reason?: string | null },
) {
  return json<SalesOrder>(
    await one().lines[":lineId"]["close-short"].$post({
      param: { ...param, lineId },
      json: input,
    }),
  );
}

export async function makeSalesOrderLine(
  param: SalesOrderRef,
  lineId: string,
  input: MakeSalesOrderLineInput,
) {
  return json<InferResponseType<LineApi["make"]["$post"], 200>>(
    await one().lines[":lineId"].make.$post({
      param: { ...param, lineId },
      json: input,
    }),
  );
}

/** What confirming would meet, and whether somebody must approve it. */
export async function checkSalesOrder(param: SalesOrderRef) {
  return json<SalesOrderCheck>(await one().confirm.$get({ param }));
}

export async function confirmSalesOrder(
  param: SalesOrderRef,
  acknowledgedWarnings: string[],
) {
  return json<SalesOrderConfirmed>(
    await one().confirm.$post({ param, json: { acknowledgedWarnings } }),
  );
}

export async function withdrawSalesOrder(param: SalesOrderRef) {
  return json<SalesOrder>(await one().withdraw.$post({ param }));
}

export async function closeSalesOrder(
  param: SalesOrderRef,
  acknowledgedWarnings: string[],
) {
  return json<SalesOrder>(
    await one().close.$post({ param, json: { acknowledgedWarnings } }),
  );
}

export async function cancelSalesOrder(
  param: SalesOrderRef,
  input: {
    reason: string | null;
    acknowledgedWarnings: string[];
    /** Linked work (`work[].id`) to cancel with the order. */
    cancelWork?: string[];
  },
) {
  return json<SalesOrder>(await one().cancel.$post({ param, json: input }));
}

export async function reopenSalesOrder(param: SalesOrderRef) {
  return json<SalesOrder>(await one().reopen.$post({ param }));
}

export async function shipSalesOrder(
  param: SalesOrderRef,
  input: ShipSalesOrderInput,
) {
  return json<SalesShipment>(await one().ship.$post({ param, json: input }));
}

export async function getSalesOrderEmailDraft(
  param: SalesOrderRef,
  locale: string,
) {
  return json<SalesOrderEmailDraft>(
    await one().email.$get({ param, query: { locale } }),
  );
}

export async function sendSalesOrderEmail(
  param: SalesOrderRef,
  input: SendSalesOrderInput,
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

export async function downloadSalesOrderPdf(
  param: SalesOrderRef,
  locale: string,
) {
  const url = one().pdf.$url({ param, query: {} });
  url.searchParams.set("locale", locale);
  return download(url, "sales-order.pdf");
}

/** The paper that goes in the box of one shipment. */
export async function downloadPackingSlip(
  param: SalesOrderRef,
  documentId: string,
  locale: string,
) {
  const url = one().shipments[":documentId"]["packing-slip"].$url({
    param: { ...param, documentId },
    query: {},
  });
  url.searchParams.set("locale", locale);
  return download(url, "packing-slip.pdf");
}

/** The list as CSV, one row per line; `query` holds the list's own filters. */
export async function exportSalesOrders(
  workspaceId: string,
  query: Record<string, string | undefined>,
) {
  const url = api().export.$url({ param: { workspaceId }, query: {} });
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value);
  }
  return download(url, "sales-orders.csv");
}
