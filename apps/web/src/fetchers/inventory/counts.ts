import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// Stock counts and the floor Scan page (apps/api/src/inventory-count), and
// the one-step move they share with the documents.

const api = () => client.inventory[":workspaceId"];
type Api = ReturnType<typeof api>;
type Counts = Api["counts"];
type Count = Counts[":countId"];
type Scan = Api["scan"];

export type StockCountList = InferResponseType<Counts["$get"], 200>;
export type StockCountSummary = StockCountList["counts"][number];
export type StockCountStatus = StockCountSummary["status"];
export type StockCount = InferResponseType<Count["$get"], 200>;
export type StockCountLines = InferResponseType<Count["lines"]["$get"], 200>;
export type StockCountLine = StockCountLines["lines"][number];
export type StockCountImportReport = InferResponseType<
  Count["import"]["$post"],
  200
>;

export type CountListQuery = InferRequestType<Counts["$get"]>["query"];
export type CountLinesQuery = InferRequestType<Count["lines"]["$get"]>["query"];
export type CreateCountInput = InferRequestType<Counts["$post"]>["json"];
export type UpdateCountInput = InferRequestType<Count["$patch"]>["json"];
export type CountEntryInput = InferRequestType<
  Count["entries"]["$post"]
>["json"];
export type CountEntryResult = InferResponseType<
  Count["entries"]["$post"],
  200
>;
export type UpdateCountLineInput = InferRequestType<
  Count["lines"][":lineId"]["$patch"]
>["json"];
export type PostCountInput = InferRequestType<Count["post"]["$post"]>["json"];
export type ImportCountInput = InferRequestType<
  Count["import"]["$post"]
>["json"];

export type FloorScan = InferResponseType<Scan["$get"], 200>;
export type FloorBin = FloorScan["bins"][number];
export type FloorItem = FloorScan["items"][number];
export type FloorBinStock = InferResponseType<
  Scan["bins"][":binId"]["$get"],
  200
>;
export type FloorItemStock = InferResponseType<
  Scan["items"][":itemId"]["$get"],
  200
>;
export type MoveStockInput = InferRequestType<Api["moves"]["$post"]>["json"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

const inCount = (workspaceId: string, countId: string) => ({
  param: { workspaceId, countId },
});

// --- counts -------------------------------------------------------------------

export async function listCounts(workspaceId: string, query: CountListQuery) {
  return json<StockCountList>(
    await api().counts.$get({ param: { workspaceId }, query }),
  );
}

export async function createCount(
  workspaceId: string,
  input: CreateCountInput,
) {
  return json<StockCount>(
    await api().counts.$post({ param: { workspaceId }, json: input }),
  );
}

export async function getCount(workspaceId: string, countId: string) {
  return json<StockCount>(
    await api().counts[":countId"].$get(inCount(workspaceId, countId)),
  );
}

export async function updateCount(
  workspaceId: string,
  countId: string,
  input: UpdateCountInput,
) {
  return json<StockCount>(
    await api().counts[":countId"].$patch({
      ...inCount(workspaceId, countId),
      json: input,
    }),
  );
}

export async function deleteCount(workspaceId: string, countId: string) {
  return json<{ id: string }>(
    await api().counts[":countId"].$delete(inCount(workspaceId, countId)),
  );
}

export async function startCount(workspaceId: string, countId: string) {
  return json<StockCount>(
    await api().counts[":countId"].start.$post(inCount(workspaceId, countId)),
  );
}

export async function confirmCount(
  workspaceId: string,
  countId: string,
  acknowledgedWarnings: string[],
) {
  return json<StockCount>(
    await api().counts[":countId"].confirm.$post({
      ...inCount(workspaceId, countId),
      json: { acknowledgedWarnings },
    }),
  );
}

export async function reopenCount(
  workspaceId: string,
  countId: string,
  recountLineIds: string[],
) {
  return json<StockCount>(
    await api().counts[":countId"].reopen.$post({
      ...inCount(workspaceId, countId),
      json: { recountLineIds },
    }),
  );
}

export async function postCount(
  workspaceId: string,
  countId: string,
  input: PostCountInput,
) {
  return json<StockCount>(
    await api().counts[":countId"].post.$post({
      ...inCount(workspaceId, countId),
      json: input,
    }),
  );
}

export async function cancelCount(workspaceId: string, countId: string) {
  return json<StockCount>(
    await api().counts[":countId"].cancel.$post(inCount(workspaceId, countId)),
  );
}

// --- results ------------------------------------------------------------------

export async function listCountLines(
  workspaceId: string,
  countId: string,
  query: CountLinesQuery,
) {
  return json<StockCountLines>(
    await api().counts[":countId"].lines.$get({
      ...inCount(workspaceId, countId),
      query,
    }),
  );
}

export async function recordCountEntry(
  workspaceId: string,
  countId: string,
  input: CountEntryInput,
) {
  return json<CountEntryResult>(
    await api().counts[":countId"].entries.$post({
      ...inCount(workspaceId, countId),
      json: input,
    }),
  );
}

export async function updateCountLine(
  workspaceId: string,
  countId: string,
  lineId: string,
  input: UpdateCountLineInput,
) {
  return json<StockCountLine>(
    await api().counts[":countId"].lines[":lineId"].$patch({
      param: { workspaceId, countId, lineId },
      json: input,
    }),
  );
}

export async function removeCountLine(
  workspaceId: string,
  countId: string,
  lineId: string,
) {
  return json<{ id: string }>(
    await api().counts[":countId"].lines[":lineId"].$delete({
      param: { workspaceId, countId, lineId },
    }),
  );
}

export async function exportCount(workspaceId: string, countId: string) {
  const response = await api().counts[":countId"].export.$get(
    inCount(workspaceId, countId),
  );
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return {
    blob: await response.blob(),
    fileName: fileNameFromDisposition(
      response.headers.get("Content-Disposition"),
      "stock-count.csv",
    ),
  };
}

export async function importCount(
  workspaceId: string,
  countId: string,
  input: ImportCountInput,
) {
  return json<StockCountImportReport>(
    await api().counts[":countId"].import.$post({
      ...inCount(workspaceId, countId),
      json: input,
    }),
  );
}

// --- the floor Scan page ------------------------------------------------------

export async function scanFloorCode(workspaceId: string, code: string) {
  return json<FloorScan>(
    await api().scan.$get({ param: { workspaceId }, query: { code } }),
  );
}

export async function getFloorBin(workspaceId: string, binId: string) {
  return json<FloorBinStock>(
    await api().scan.bins[":binId"].$get({ param: { workspaceId, binId } }),
  );
}

export async function getFloorItem(workspaceId: string, itemId: string) {
  return json<FloorItemStock>(
    await api().scan.items[":itemId"].$get({ param: { workspaceId, itemId } }),
  );
}

export async function moveStock(workspaceId: string, input: MoveStockInput) {
  return json<{ id: string; number: string }>(
    await api().moves.$post({ param: { workspaceId }, json: input }),
  );
}
