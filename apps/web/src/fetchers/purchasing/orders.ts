import { client, windowId } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";
import type { SupplierPriceChanges } from "./rfqs";
import { json } from "./suppliers";

// Purchase orders and the purchasing dashboard. Amounts are decimal text and
// null when the reader may not see prices: show "Hidden", never an empty
// price. Totals come from the API; nothing here adds money up.

const purchasing = () => client.purchasing[":workspaceId"];
const api = () => purchasing().orders;
const one = () => api()[":orderId"];
type Api = ReturnType<typeof api>;
type One = ReturnType<typeof one>;
type LineApi = One["lines"][":lineId"];

export type OrderList = InferResponseType<Api["$get"], 200>;
export type OrderSummary = OrderList["orders"][number];
export type OrderStatus = OrderSummary["status"];
export type OrderListQuery = InferRequestType<Api["$get"]>["query"];
export type OrderSort = NonNullable<OrderListQuery["sort"]>;
export type Order = InferResponseType<One["$get"], 200>;
export type OrderLine = Order["lines"][number];
export type OrderReceipt = Order["receipts"][number];
export type CreatedOrder = InferResponseType<Api["$post"], 200>;
export type CreateOrderInput = InferRequestType<Api["$post"]>["json"];
export type UpdateOrderInput = InferRequestType<One["$patch"]>["json"];
export type OrderLineInput = InferRequestType<
  One["lines"]["$post"]
>["json"]["lines"][number];
export type UpdateLineInput = InferRequestType<LineApi["$patch"]>["json"];
export type LineDefaults = InferResponseType<One["line-defaults"]["$get"], 200>;
export type ReleaseCheck = InferResponseType<One["release"]["$get"], 200>;
export type ReleaseInput = InferRequestType<One["release"]["$post"]>["json"];
export type ReleaseResult = InferResponseType<One["release"]["$post"], 200>;
export type CloseInput = InferRequestType<One["close"]["$post"]>["json"];
export type ConfirmInput = InferRequestType<One["confirm"]["$post"]>["json"];
export type ReceiveInput = InferRequestType<One["receive"]["$post"]>["json"];
export type Receipt = InferResponseType<One["receive"]["$post"], 200>;
export type EmailDraft = InferResponseType<One["email"]["$get"], 200>;
export type SendEmailInput = InferRequestType<One["email"]["$post"]>["json"];
export type OrderRevisions = InferResponseType<One["revisions"]["$get"], 200>;
export type OrderRevision = OrderRevisions["revisions"][number];
export type PurchasingDashboard = InferResponseType<
  ReturnType<typeof purchasing>["dashboard"]["$get"],
  200
>;

export const ORDERS_PAGE = 50;

type Ref = { workspaceId: string; orderId: string };

export async function listOrders(workspaceId: string, query: OrderListQuery) {
  return json<OrderList>(await api().$get({ param: { workspaceId }, query }));
}

export async function getOrder(param: Ref) {
  return json<Order>(await one().$get({ param }));
}

export async function createOrder(
  workspaceId: string,
  input: CreateOrderInput,
) {
  return json<CreatedOrder>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateOrder(param: Ref, input: UpdateOrderInput) {
  return json<Order>(await one().$patch({ param, json: input }));
}

export async function deleteOrder(param: Ref) {
  const response = await one().$delete({ param });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function duplicateOrder(param: Ref, idempotencyKey: string) {
  return json<CreatedOrder>(
    await one().duplicate.$post({ param, json: { idempotencyKey } }),
  );
}

export async function getLineDefaults(
  param: Ref,
  query: { itemId: string; quantity?: string; unitId?: string },
) {
  return json<LineDefaults>(
    await one()["line-defaults"].$get({ param, query }),
  );
}

export async function addOrderLines(param: Ref, lines: OrderLineInput[]) {
  return json<Order>(await one().lines.$post({ param, json: { lines } }));
}

export async function updateOrderLine(
  param: Ref,
  lineId: string,
  input: UpdateLineInput,
) {
  return json<Order>(
    await one().lines[":lineId"].$patch({
      param: { ...param, lineId },
      json: input,
    }),
  );
}

export async function removeOrderLine(param: Ref, lineId: string) {
  return json<Order>(
    await one().lines[":lineId"].$delete({ param: { ...param, lineId } }),
  );
}

export async function sortOrderLines(param: Ref, lineIds: string[]) {
  return json<Order>(
    await one().lines.order.$put({ param, json: { lineIds } }),
  );
}

export async function shortCloseLine(
  param: Ref,
  lineId: string,
  input: { shortClosed: boolean; reason?: string | null },
) {
  return json<Order>(
    await one().lines[":lineId"]["short-close"].$post({
      param: { ...param, lineId },
      json: input,
    }),
  );
}

export async function checkRelease(param: Ref) {
  return json<ReleaseCheck>(await one().release.$get({ param }));
}

export async function releaseOrder(param: Ref, input: ReleaseInput) {
  return json<ReleaseResult>(await one().release.$post({ param, json: input }));
}

export async function withdrawOrder(param: Ref) {
  return json<Order>(await one().withdraw.$post({ param }));
}

export async function amendOrder(param: Ref, reason: string) {
  return json<Order>(await one().amend.$post({ param, json: { reason } }));
}

export async function discardOrderChange(param: Ref) {
  return json<Order>(await one()["discard-change"].$post({ param }));
}

export async function closeOrder(param: Ref, input: CloseInput) {
  return json<Order>(await one().close.$post({ param, json: input }));
}

export async function cancelOrder(param: Ref, reason: string | null) {
  return json<Order>(await one().cancel.$post({ param, json: { reason } }));
}

export async function reopenOrder(param: Ref) {
  return json<Order>(await one().reopen.$post({ param }));
}

export async function confirmOrder(param: Ref, input: ConfirmInput) {
  return json<Order>(await one().confirm.$post({ param, json: input }));
}

/** What saving the order's prices would change, old and new. */
export async function previewOrderPrices(param: Ref) {
  return json<SupplierPriceChanges>(await one()["save-prices"].$get({ param }));
}

export async function saveOrderPrices(param: Ref) {
  return json<{ saved: number }>(await one()["save-prices"].$post({ param }));
}

export async function receiveOrder(param: Ref, input: ReceiveInput) {
  return json<Receipt>(await one().receive.$post({ param, json: input }));
}

export async function getEmailDraft(param: Ref, locale: string) {
  return json<EmailDraft>(await one().email.$get({ param, query: { locale } }));
}

export async function sendOrderEmail(param: Ref, input: SendEmailInput) {
  return json<InferResponseType<One["email"]["$post"], 200>>(
    await one().email.$post({ param, json: input }),
  );
}

export async function listOrderRevisions(param: Ref) {
  return json<OrderRevisions>(await one().revisions.$get({ param }));
}

export async function getPurchasingDashboard(
  workspaceId: string,
  months: number,
) {
  return json<PurchasingDashboard>(
    await purchasing().dashboard.$get({
      param: { workspaceId },
      query: { months: String(months) },
    }),
  );
}

async function file(response: Response, fallback: string) {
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

/** The order as the supplier gets it; `revision: "current"` is a draft copy. */
export async function downloadOrderPdf(
  param: Ref,
  query: { revision?: "current" | number; locale: string },
) {
  // Binary: read with fetch, as every other file download is.
  const url = one().pdf.$url({ param, query: {} });
  url.searchParams.set("locale", query.locale);
  if (query.revision !== undefined) {
    url.searchParams.set("revision", String(query.revision));
  }
  return file(
    await fetch(url, {
      credentials: "include",
      headers: { "X-Margaya-Window-Id": windowId },
    }),
    "purchase-order.pdf",
  );
}

/** The list as CSV, one row per line; `query` holds the list's own filters. */
export async function exportOrders(
  workspaceId: string,
  query: Record<string, string | undefined>,
) {
  const url = api().export.$url({ param: { workspaceId }, query: {} });
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value);
  }
  return file(
    await fetch(url, {
      credentials: "include",
      headers: { "X-Margaya-Window-Id": windowId },
    }),
    "purchase-orders.csv",
  );
}
