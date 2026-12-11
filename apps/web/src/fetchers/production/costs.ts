import { client, windowId } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// What an order costs, its production record and the dashboard. Only the
// cost calls and the dashboard's `costs` carry amounts; they need cost:read.

const api = () => client.production[":workspaceId"];
const order = () => api().orders[":orderId"];
type Order = ReturnType<typeof order>;
type Board = ReturnType<typeof api>["dashboard"];
type Entries = Order["cost"]["entries"];

export type OrderCost = InferResponseType<Order["cost"]["$get"], 200>;
export type AddCostInput = InferRequestType<Entries["$post"]>["json"];
export type OrderRecords = InferResponseType<Order["records"]["$get"], 200>;
export type RecordVersion = InferResponseType<
  Order["records"][":version"]["$get"],
  200
>;
export type RecordFacts = OrderRecords["facts"];
export type RecordChange = OrderRecords["changes"][number];
export type ProductionDashboard = InferResponseType<Board["$get"], 200>;
export type WorkInProgress = InferResponseType<
  Board["work-in-progress"]["$get"],
  200
>;

export type OrderRef = { workspaceId: string; orderId: string };

async function checked(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response;
}

const json = async <Result>(response: Response) =>
  (await (await checked(response)).json()) as Result;

async function file(url: URL, fallback: string) {
  // Binary: read with fetch, as every other file download is.
  const response = await checked(
    await fetch(url, {
      credentials: "include",
      headers: { "X-Margaya-Window-Id": windowId },
    }),
  );
  return {
    blob: await response.blob(),
    fileName: fileNameFromDisposition(
      response.headers.get("Content-Disposition"),
      fallback,
    ),
    truncated: response.headers.get("X-Margaya-Truncated") === "true",
  };
}

export const getOrderCost = async (param: OrderRef) =>
  json<OrderCost>(await order().cost.$get({ param }));

export const addOrderCost = async (param: OrderRef, input: AddCostInput) =>
  json<{ id: string }>(
    await order().cost.entries.$post({ param, json: input }),
  );

export async function removeOrderCost(param: OrderRef, costId: string) {
  await checked(
    await order().cost.entries[":costId"].$delete({
      param: { ...param, costId },
    }),
  );
}

export const priceOrder = async (param: OrderRef) =>
  json<OrderCost>(await order().cost.price.$post({ param }));

export const listRecords = async (param: OrderRef) =>
  json<OrderRecords>(await order().records.$get({ param }));

export const getRecord = async (param: OrderRef, version: number) =>
  json<RecordVersion>(
    await order().records[":version"].$get({
      param: { ...param, version: String(version) },
    }),
  );

export const saveRecord = async (
  param: OrderRef,
  input: { correctionReason?: string; idempotencyKey?: string },
) =>
  json<{ version: number }>(
    await order().records.$post({ param, json: input }),
  );

export async function signRecord(
  param: OrderRef,
  version: number,
  step: "review" | "confirm",
) {
  const one = order().records[":version"];
  const target = { param: { ...param, version: String(version) } };
  await checked(
    step === "review"
      ? await one.review.$post(target)
      : await one.confirm.$post(target),
  );
}

export function downloadRecordPdf(
  param: OrderRef,
  version: number,
  locale: string,
) {
  const url = order().records[":version"].pdf.$url({
    param: { ...param, version: String(version) },
    query: {},
  });
  url.searchParams.set("locale", locale);
  return file(url, "production-record.pdf");
}

export const getDashboard = async (workspaceId: string, days: number) =>
  json<ProductionDashboard>(
    await api().dashboard.$get({
      param: { workspaceId },
      query: { days: String(days) },
    }),
  );

export const listWorkInProgress = async (workspaceId: string, offset: number) =>
  json<WorkInProgress>(
    await api().dashboard["work-in-progress"].$get({
      param: { workspaceId },
      query: { limit: "25", offset: String(offset) },
    }),
  );

export const exportWorkInProgress = (workspaceId: string) =>
  file(
    api().dashboard["work-in-progress"].export.$url({ param: { workspaceId } }),
    "work-in-progress.csv",
  );
