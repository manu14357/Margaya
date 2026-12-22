import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Batches and serial numbers of the Lots app. Quantities and places are null
// for a reader without stock:read. Every route answers 403 APP_DISABLED while
// the app is off.

const api = () => client.lots[":workspaceId"].lots;
type Api = ReturnType<typeof api>;
const one = () => api()[":lotId"];
type One = ReturnType<typeof one>;

export type LotList = InferResponseType<Api["$get"], 200>;
export type LotSummary = LotList["lots"][number];
export type LotKind = LotSummary["kind"];
export type LotListQuery = Omit<
  InferRequestType<Api["$get"]>["query"],
  "limit" | "cursor"
>;
export type LotView = NonNullable<LotListQuery["view"]>;
export type LotDetail = InferResponseType<One["$get"], 200>;
export type LotHold = LotDetail["holds"][number];
export type LotAction = LotDetail["allowedActions"][number];
export type UpdateLotInput = InferRequestType<One["$patch"]>["json"];
export type LotReasonInput = InferRequestType<One["hold"]["$post"]>["json"];
export type SplitLotInput = InferRequestType<One["split"]["$post"]>["json"];
export type MergeLotsInput = InferRequestType<One["merge"]["$post"]>["json"];

export async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

/** A CSV answer: the file, and whether rows were left out. */
export async function csv(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return {
    blob: await response.blob(),
    truncated: response.headers.get("X-Margaya-Truncated") === "true",
  };
}

export async function listLots(
  workspaceId: string,
  query: LotListQuery,
  cursor?: string,
) {
  return json<LotList>(
    await api().$get({
      param: { workspaceId },
      query: { ...query, ...(cursor ? { cursor } : {}) },
    }),
  );
}

export async function exportLots(workspaceId: string, query: LotListQuery) {
  return csv(
    await client.lots[":workspaceId"]["lots.csv"].$get({
      param: { workspaceId },
      query,
    }),
  );
}

export type LotRef = { workspaceId: string; lotId: string };

export async function getLot(param: LotRef) {
  return json<LotDetail>(await one().$get({ param }));
}

export async function updateLot(param: LotRef, input: UpdateLotInput) {
  return json<LotDetail>(await one().$patch({ param, json: input }));
}

export async function holdLot(param: LotRef, input: LotReasonInput) {
  return json<LotDetail>(await one().hold.$post({ param, json: input }));
}

export async function releaseLotHold(
  param: LotRef,
  holdId: string,
  note: string | null,
) {
  return json<LotDetail>(
    await one().holds[":holdId"].release.$post({
      param: { ...param, holdId },
      json: { note },
    }),
  );
}

export async function rejectLot(param: LotRef, input: LotReasonInput) {
  return json<LotDetail>(await one().reject.$post({ param, json: input }));
}

export async function acceptLot(param: LotRef, input: LotReasonInput) {
  return json<LotDetail>(await one().accept.$post({ param, json: input }));
}

export async function splitLot(param: LotRef, input: SplitLotInput) {
  return json<{ lotId: string; number: string }>(
    await one().split.$post({ param, json: input }),
  );
}

export async function mergeLots(param: LotRef, input: MergeLotsInput) {
  return json<LotDetail>(await one().merge.$post({ param, json: input }));
}

// --- scraps -------------------------------------------------------------------

type Scraps = One["scraps"];
export type LotScrapList = InferResponseType<Scraps["$get"], 200>;
export type LotScrap = LotScrapList["scraps"][number];

export async function listLotScraps(workspaceId: string, lotId: string) {
  return json<LotScrapList>(
    await one().scraps.$get({ param: { workspaceId, lotId } }),
  );
}

/** Takes one scrap of the lot back: its pieces return where they were. */
export async function undoLotScrap(
  workspaceId: string,
  lotId: string,
  lineId: string,
  note: string,
) {
  return json<LotScrapList>(
    await one().scraps[":lineId"].undo.$post({
      param: { workspaceId, lotId, lineId },
      json: { note },
    }),
  );
}
