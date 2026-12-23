import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/lots/lots";

// What customers send back. Holds no prices. A line's unit, its repair job,
// the order and the stock documents are empty for a reader who may not see
// those records. Every route answers 403 APP_DISABLED while the Service app
// is off.

const api = () => client.service[":workspaceId"].returns;
type Api = ReturnType<typeof api>;
const one = () => api()[":returnId"];
type One = ReturnType<typeof one>;
const line = () => one().lines[":lineId"];
type Line = ReturnType<typeof line>;

export type ReturnList = InferResponseType<Api["$get"], 200>;
export type ReturnSummary = ReturnList["returns"][number];
export type ReturnStatus = ReturnSummary["status"];
export type ReturnListQuery = Omit<
  InferRequestType<Api["$get"]>["query"],
  "limit" | "cursor"
>;
export type ReturnDetail = InferResponseType<One["$get"], 200>;
export type ReturnLine = ReturnDetail["lines"][number];
export type ReturnDocument = ReturnDetail["documents"][number];
export type ReturnAction = ReturnDetail["allowedActions"][number];
export type Disposition = NonNullable<ReturnLine["disposition"]>;
export type GoodsTo = ReturnLine["goodsChoices"][number];
export type CreateReturnInput = InferRequestType<Api["$post"]>["json"];
export type UpdateReturnInput = InferRequestType<One["$patch"]>["json"];
export type ReceiveReturnInput = InferRequestType<
  One["receive"]["$post"]
>["json"];
export type DecideLineInput = InferRequestType<Line["decide"]["$post"]>["json"];
export type SendBackInput = InferRequestType<
  Line["send-back"]["$post"]
>["json"];

export type ReturnRef = { workspaceId: string; returnId: string };
export type ReturnLineRef = ReturnRef & { lineId: string };
export type Acknowledged = { acknowledgedWarnings?: string[] };

export async function listReturns(
  workspaceId: string,
  query: ReturnListQuery,
  cursor?: string,
) {
  return json<ReturnList>(
    await api().$get({
      param: { workspaceId },
      query: { ...query, ...(cursor ? { cursor } : {}) },
    }),
  );
}

export async function getReturn(param: ReturnRef) {
  return json<ReturnDetail>(await one().$get({ param }));
}

export async function createReturn(
  workspaceId: string,
  input: CreateReturnInput,
) {
  return json<ReturnDetail>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateReturn(param: ReturnRef, input: UpdateReturnInput) {
  return json<ReturnDetail>(await one().$patch({ param, json: input }));
}

export async function deleteReturn(param: ReturnRef) {
  return json<{ id: string }>(await one().$delete({ param }));
}

export async function authorizeReturn(param: ReturnRef, input: Acknowledged) {
  return json<ReturnDetail>(
    await one().authorize.$post({ param, json: input }),
  );
}

/** Steps that need nothing but a click. */
export async function stepReturn(
  param: ReturnRef,
  step: "revise" | "close" | "reopen",
) {
  return json<ReturnDetail>(await one()[step].$post({ param }));
}

export async function cancelReturn(param: ReturnRef, reason: string) {
  return json<ReturnDetail>(
    await one().cancel.$post({ param, json: { reason } }),
  );
}

export async function receiveReturn(
  param: ReturnRef,
  input: ReceiveReturnInput,
) {
  return json<ReturnDetail>(await one().receive.$post({ param, json: input }));
}

export async function decideReturnLine(
  param: ReturnLineRef,
  input: DecideLineInput,
) {
  return json<ReturnDetail>(await line().decide.$post({ param, json: input }));
}

export async function sendReturnLineBack(
  param: ReturnLineRef,
  input: SendBackInput,
) {
  return json<ReturnDetail>(
    await line()["send-back"].$post({ param, json: input }),
  );
}

export async function undoReturnDecision(param: ReturnLineRef) {
  return json<ReturnDetail>(await line()["undo-decision"].$post({ param }));
}
