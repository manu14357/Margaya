import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// The shop floor: the queue, one's own work, one operation and the unit a
// traveler label names. Quantities are decimal text; no answer holds a cost.

const floor = () => client.production[":workspaceId"].floor;
const operation = () => floor().operations[":operationId"];
type Floor = ReturnType<typeof floor>;
type Operation = ReturnType<typeof operation>;
type Reports = Operation["reports"];

export type FloorQueue = InferResponseType<Floor["queue"]["$get"], 200>;
export type FloorCard = FloorQueue["cards"][number];
export type FloorTimer = FloorCard["running"][number];
export type TimerKind = FloorTimer["kind"];
export type QueueQuery = InferRequestType<Floor["queue"]["$get"]>["query"];
export type FloorMyWork = InferResponseType<Floor["mine"]["$get"], 200>;
export type FloorWorkCenters = InferResponseType<
  Floor["work-centers"]["$get"],
  200
>;
export type FloorWorkCenter = FloorWorkCenters["workCenters"][number];
export type FloorMatch = InferResponseType<
  Floor["scan"]["$get"],
  200
>["matches"][number];
export type UnitTraveler = InferResponseType<
  Floor["units"][":lotId"]["$get"],
  200
>;
export type FloorOperation = InferResponseType<Operation["$get"], 200>;
export type OperationModels = InferResponseType<
  Operation["models"]["$get"],
  200
>;
export type FloorUnit = FloorOperation["units"][number];
export type FloorStep = FloorOperation["steps"][number];
export type FloorReport = FloorOperation["reports"][number];
export type ReportKind = FloorReport["kind"];

export type StartInput = InferRequestType<Operation["start"]["$post"]>["json"];
export type PauseInput = InferRequestType<Operation["pause"]["$post"]>["json"];
export type StopReasonInput = InferRequestType<
  Operation["stop-reason"]["$post"]
>["json"];
export type OrderStops = InferResponseType<
  Floor["orders"][":orderId"]["stops"]["$get"],
  200
>;
export type ReportInput = InferRequestType<Reports["$post"]>["json"];
export type FinishInput = InferRequestType<
  Operation["finish"]["$post"]
>["json"];
export type StepAnswerInput = InferRequestType<
  Operation["steps"][":stepId"]["answers"]["$post"]
>["json"];
export type EndShiftInput = InferRequestType<
  Floor["end-shift"]["$post"]
>["json"];
export type DispatchInput = InferRequestType<
  Operation["dispatch"]["$patch"]
>["json"];

export type FinishedOperation = InferResponseType<
  Operation["finish"]["$post"],
  200
>;

// Not at the floor: a supervisor enters it on the order.
const earlierWork = () =>
  client.production[":workspaceId"].operations[":operationId"]["earlier-work"];
type EarlierWork = ReturnType<typeof earlierWork>;
export type EarlierWorkInput = InferRequestType<EarlierWork["$post"]>["json"];

export type OperationRef = { workspaceId: string; operationId: string };

async function json<T>(response: {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
}): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

/** The same key sends the same action once, however often it is sent. */
const once = (key: string) => ({ headers: { "Idempotency-Key": key } });

export async function getFloorQueue(workspaceId: string, query: QueueQuery) {
  return json<FloorQueue>(
    await floor().queue.$get({ param: { workspaceId }, query }),
  );
}

export async function getMyWork(workspaceId: string) {
  return json<FloorMyWork>(await floor().mine.$get({ param: { workspaceId } }));
}

export async function getFloorWorkCenters(workspaceId: string) {
  return json<FloorWorkCenters>(
    await floor()["work-centers"].$get({ param: { workspaceId } }),
  );
}

export async function scanFloorLabel(workspaceId: string, code: string) {
  return json<{ matches: FloorMatch[] }>(
    await floor().scan.$get({ param: { workspaceId }, query: { code } }),
  );
}

export async function getUnitTraveler(workspaceId: string, lotId: string) {
  return json<UnitTraveler>(
    await floor().units[":lotId"].$get({ param: { workspaceId, lotId } }),
  );
}

export async function getFloorOperation(param: OperationRef) {
  return json<FloorOperation>(await operation().$get({ param }));
}

/** The 3D models of what the operation makes, as the caller may open them. */
export async function listOperationModels(param: OperationRef) {
  return json<OperationModels>(await operation().models.$get({ param }));
}

export async function startOperation(
  param: OperationRef,
  input: StartInput,
  key: string,
) {
  return json<{ timeEntryId: string }>(
    await operation().start.$post({ param, json: input }, once(key)),
  );
}

export async function enterEarlierWork(
  param: OperationRef,
  input: EarlierWorkInput,
  key: string,
) {
  return json<InferResponseType<EarlierWork["$post"], 200>>(
    await earlierWork().$post({ param, json: input }, once(key)),
  );
}

export async function pauseOperation(
  param: OperationRef,
  input: PauseInput,
  key: string,
) {
  return json<{ status: string; stopId: string | null }>(
    await operation().pause.$post({ param, json: input }, once(key)),
  );
}

/** Why work stopped; null when nothing of one's own is stopped there. */
export async function explainStop(
  param: OperationRef,
  input: StopReasonInput,
  key?: string,
) {
  return json<{ stopId: string | null }>(
    await operation()["stop-reason"].$post(
      { param, json: input },
      key ? once(key) : undefined,
    ),
  );
}

export async function getOrderStops(workspaceId: string, orderId: string) {
  return json<OrderStops>(
    await floor().orders[":orderId"].stops.$get({
      param: { workspaceId, orderId },
    }),
  );
}

export async function reportPieces(
  param: OperationRef,
  input: ReportInput,
  key: string,
) {
  return json<InferResponseType<Reports["$post"], 200>>(
    await operation().reports.$post({ param, json: input }, once(key)),
  );
}

export async function reverseReport(
  param: OperationRef,
  quantityId: string,
  input: { note?: string | null },
) {
  return json<{ id: string }>(
    await operation().reports[":quantityId"].reverse.$post({
      param: { ...param, quantityId },
      json: input,
    }),
  );
}

export async function finishOperation(
  param: OperationRef,
  input: FinishInput,
  key: string,
) {
  return json<FinishedOperation>(
    await operation().finish.$post({ param, json: input }, once(key)),
  );
}

export async function reopenOperation(
  param: OperationRef,
  input: { reason?: string | null },
) {
  return json<{ status: string }>(
    await operation().reopen.$post({ param, json: input }),
  );
}

export async function answerOperationStep(
  param: OperationRef,
  stepId: string,
  input: StepAnswerInput,
  key: string,
) {
  return json<{ id: string; passed: boolean | null }>(
    await operation().steps[":stepId"].answers.$post(
      { param: { ...param, stepId }, json: input },
      once(key),
    ),
  );
}

export async function endShift(
  workspaceId: string,
  input: EndShiftInput,
  key: string,
) {
  return json<{ stopped: number }>(
    await floor()["end-shift"].$post(
      { param: { workspaceId }, json: input },
      once(key),
    ),
  );
}

/** Marks the machine of a work center down (a "down" maintenance order). */
export async function markMachineDown(
  workspaceId: string,
  workCenterId: string,
  input: { note: string; failureModeId?: string | null },
  key: string,
) {
  return json<{ workCenterId: string; down: true; alreadyDown: boolean }>(
    await floor()["work-centers"][":workCenterId"].down.$post(
      { param: { workspaceId, workCenterId }, json: input },
      once(key),
    ),
  );
}

export async function dispatchOperation(
  param: OperationRef,
  input: DispatchInput,
) {
  const response = await operation().dispatch.$patch({ param, json: input });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}
