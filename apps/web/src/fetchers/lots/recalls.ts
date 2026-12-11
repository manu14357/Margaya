import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { csv, json, type LotRef } from "./lots";

// Tracing lots and recalls: what a lot was made from, what it went into,
// and who received it. Partners and documents are null without stock:read.

const trace = () => client.lots[":workspaceId"].trace[":lotId"];
const api = () => client.lots[":workspaceId"].recalls;
type Api = ReturnType<typeof api>;
const one = () => api()[":recallId"];
type One = ReturnType<typeof one>;

export type LotTrace = InferResponseType<ReturnType<typeof trace>["$get"], 200>;
export type TraceDirection = "up" | "down";
export type TracedLots = NonNullable<LotTrace[TraceDirection]>;
export type TracedLot = TracedLots["lots"][number];
export type TracedOrder = TracedLots["orders"][number];
export type TraceDocument = NonNullable<TracedLots["documents"]>[number];

export type RecallList = InferResponseType<Api["$get"], 200>;
export type RecallSummary = RecallList["recalls"][number];
export type RecallStatus = RecallSummary["status"];
export type RecallListQuery = Omit<
  InferRequestType<Api["$get"]>["query"],
  "limit" | "cursor"
>;
export type RecallPreview = InferResponseType<Api["preview"]["$post"], 200>;
export type Recall = InferResponseType<One["$get"], 200>;
export type RecallLot = Recall["lots"][number];
export type OpenRecallInput = InferRequestType<Api["$post"]>["json"];
export type UpdateRecallInput = InferRequestType<One["$patch"]>["json"];
export type CloseRecallInput = InferRequestType<One["close"]["$post"]>["json"];

export async function traceLot(param: LotRef) {
  return json<LotTrace>(await trace().$get({ param, query: {} }));
}

export async function exportTrace(param: LotRef, direction: TraceDirection) {
  return csv(await trace().csv.$get({ param, query: { direction } }));
}

export async function previewRecall(workspaceId: string, lotIds: string[]) {
  return json<RecallPreview>(
    await api().preview.$post({ param: { workspaceId }, json: { lotIds } }),
  );
}

export async function openRecall(workspaceId: string, input: OpenRecallInput) {
  return json<{ id: string; number: string; taskCreated: boolean }>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function listRecalls(
  workspaceId: string,
  query: RecallListQuery,
  cursor?: string,
) {
  return json<RecallList>(
    await api().$get({
      param: { workspaceId },
      query: { ...query, ...(cursor ? { cursor } : {}) },
    }),
  );
}

export type RecallRef = { workspaceId: string; recallId: string };

export async function getRecall(param: RecallRef) {
  return json<Recall>(await one().$get({ param }));
}

export async function exportRecall(param: RecallRef) {
  return csv(await one().csv.$get({ param }));
}

export async function updateRecall(param: RecallRef, input: UpdateRecallInput) {
  return json<Recall>(await one().$patch({ param, json: input }));
}

export async function lookAgain(param: RecallRef) {
  return json<{ lots: number }>(await one()["look-again"].$post({ param }));
}

export async function holdRecallLots(param: RecallRef) {
  return json<{ lots: number }>(await one().hold.$post({ param }));
}

export async function closeRecall(param: RecallRef, input: CloseRecallInput) {
  return json<Recall>(await one().close.$post({ param, json: input }));
}

export async function reopenRecall(param: RecallRef) {
  return json<Recall>(await one().reopen.$post({ param }));
}
