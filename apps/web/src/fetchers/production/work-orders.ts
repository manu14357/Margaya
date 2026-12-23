import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Work orders, their operations, and the Production settings. Quantities are
// decimal text; no answer here holds a cost.

const api = () => client.production[":workspaceId"];
const one = () => api().orders[":orderId"];
const step = () => api().operations[":operationId"];
type Api = ReturnType<typeof api>;
type One = ReturnType<typeof one>;
type Step = ReturnType<typeof step>;
type Columns = Api["settings"]["columns"][":projectId"];

export type WorkOrderList = InferResponseType<Api["orders"]["$get"], 200>;
export type WorkOrderSummary = WorkOrderList["orders"][number];
export type WorkOrderStatus = WorkOrderSummary["status"];
export type WorkOrderPriority = WorkOrderSummary["priority"];
export type WorkOrderQuery = InferRequestType<Api["orders"]["$get"]>["query"];
export type WorkOrder = InferResponseType<One["$get"], 200>;
export type WorkOrderOperation = WorkOrder["operations"][number];
export type OperationStatus = WorkOrderOperation["status"];
export type RelatedOrder = WorkOrder["children"][number];
export type CreateOrderInput = InferRequestType<Api["orders"]["$post"]>["json"];
export type CreateSeriesInput = InferRequestType<
  Api["orders"]["series"]["$post"]
>["json"];
export type UpdateOrderInput = InferRequestType<One["$patch"]>["json"];
export type DuplicateOrderInput = InferRequestType<
  One["duplicate"]["$post"]
>["json"];
export type CompleteOrderInput = InferRequestType<
  One["complete"]["$post"]
>["json"];
export type BulkReleaseResult = InferResponseType<
  Api["orders"]["release"]["$post"],
  200
>;
export type CheckedAction = NonNullable<
  InferRequestType<One["check"]["$get"]>["query"]["action"]
>;
export type MadePart = InferResponseType<
  One["made-parts"]["$get"],
  200
>["parts"][number];
export type AddOperationInput = InferRequestType<
  One["operations"]["$post"]
>["json"];
export type UpdateOperationInput = InferRequestType<Step["$patch"]>["json"];
export type SendBackInput = InferRequestType<
  Step["send-back"]["$post"]
>["json"];
export type ProductionSettings = InferResponseType<
  Api["settings"]["$get"],
  200
>;
export type UpdateSettingsInput = InferRequestType<
  Api["settings"]["$patch"]
>["json"];
export type StatusColumns = InferResponseType<Columns["$get"], 200>;
export type StatusColumnsInput = InferRequestType<Columns["$put"]>["json"];
export type ProductionReason = InferResponseType<
  Api["reasons"]["$get"],
  200
>["reasons"][number];
export type ReasonKind = ProductionReason["kind"];
export type UpdateReasonInput = InferRequestType<
  Api["reasons"][":reasonId"]["$patch"]
>["json"];

export type OrderRef = { workspaceId: string; orderId: string };

type Answer = {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
};

async function json<T>(response: Answer): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

async function done(response: Answer): Promise<void> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

// --- orders --------------------------------------------------------------

export async function listWorkOrders(
  workspaceId: string,
  query: WorkOrderQuery,
) {
  return json<WorkOrderList>(
    await api().orders.$get({ param: { workspaceId }, query }),
  );
}

export async function getWorkOrder(param: OrderRef) {
  return json<WorkOrder>(await one().$get({ param }));
}

export async function getTaskOrder(workspaceId: string, taskId: string) {
  const { order } = await json<{ order: WorkOrderSummary | null }>(
    await api().tasks[":taskId"].order.$get({ param: { workspaceId, taskId } }),
  );
  return order;
}

type Created = { id: string; number: string; taskId: string };

export async function createWorkOrder(
  workspaceId: string,
  input: CreateOrderInput,
) {
  return json<Created>(
    await api().orders.$post({ param: { workspaceId }, json: input }),
  );
}

export async function createOrderSeries(
  workspaceId: string,
  input: CreateSeriesInput,
) {
  const { orders } = await json<{ orders: Created[] }>(
    await api().orders.series.$post({ param: { workspaceId }, json: input }),
  );
  return orders;
}

export async function releaseWorkOrders(
  workspaceId: string,
  orderIds: string[],
  acknowledgedWarnings?: string[],
) {
  const { results } = await json<BulkReleaseResult>(
    await api().orders.release.$post({
      param: { workspaceId },
      json: { orderIds, acknowledgedWarnings },
    }),
  );
  return results;
}

export async function updateWorkOrder(
  param: OrderRef,
  input: UpdateOrderInput,
) {
  return json<WorkOrder>(await one().$patch({ param, json: input }));
}

export async function deleteWorkOrder(param: OrderRef, task: "keep" | "trash") {
  await done(await one().$delete({ param, query: { task } }));
}

export async function duplicateWorkOrder(
  param: OrderRef,
  input: DuplicateOrderInput,
) {
  return json<Created>(await one().duplicate.$post({ param, json: input }));
}

export async function copyOrderMethod(param: OrderRef) {
  return json<WorkOrder>(await one()["copy-method"].$post({ param }));
}

export type SavedOrderMethod = InferResponseType<
  One["save-method"]["$post"],
  200
>;

/** The order's operations and materials as a new draft method of its item. */
export async function saveOrderMethod(
  param: OrderRef,
  acknowledgedWarnings?: string[],
) {
  return json<SavedOrderMethod>(
    await one()["save-method"].$post({
      param,
      json: { acknowledgedWarnings },
    }),
  );
}

export async function getMadeParts(param: OrderRef) {
  const { parts } = await json<{ parts: MadePart[] }>(
    await one()["made-parts"].$get({ param }),
  );
  return parts;
}

export type StatusAction =
  | "release"
  | "pause"
  | "resume"
  | "reopen"
  | "close"
  | "cancel"
  | "complete";
export type StatusInput = CompleteOrderInput & {
  reason?: string | null;
  /** Why work pauses. */
  reasonId?: string | null;
  note?: string | null;
};

/** Moves the order on; a warning comes back as 409 until acknowledged. */
export async function moveWorkOrder(
  param: OrderRef,
  action: StatusAction,
  { reason, reasonId, note, ...input }: StatusInput,
) {
  const order = one();
  const { acknowledgedWarnings, idempotencyKey } = input;
  const plain = { acknowledgedWarnings, idempotencyKey };
  switch (action) {
    case "complete":
      return json<WorkOrder>(
        await order.complete.$post({ param, json: input }),
      );
    case "pause":
      return json<WorkOrder>(
        await order.pause.$post({
          param,
          json: { reasonId, note, idempotencyKey },
        }),
      );
    case "cancel":
      return json<WorkOrder>(
        await order.cancel.$post({ param, json: { ...plain, reason } }),
      );
    default:
      return json<WorkOrder>(await order[action].$post({ param, json: plain }));
  }
}

// --- operations ----------------------------------------------------------

export async function addOrderOperation(
  param: OrderRef,
  input: AddOperationInput,
) {
  return json<{ id: string }>(
    await one().operations.$post({ param, json: input }),
  );
}

export async function updateOrderOperation(
  workspaceId: string,
  operationId: string,
  input: UpdateOperationInput,
) {
  await done(
    await step().$patch({ param: { workspaceId, operationId }, json: input }),
  );
}

export async function removeOrderOperation(
  workspaceId: string,
  operationId: string,
) {
  await done(await step().$delete({ param: { workspaceId, operationId } }));
}

export async function sortOrderOperations(param: OrderRef, ids: string[]) {
  await done(await one().operations.order.$put({ param, json: { ids } }));
}

export async function sendBackPieces(
  workspaceId: string,
  operationId: string,
  input: SendBackInput,
) {
  return json<{ id: string }>(
    await step()["send-back"].$post({
      param: { workspaceId, operationId },
      json: input,
    }),
  );
}

// --- settings ------------------------------------------------------------

export async function getProductionSettings(workspaceId: string) {
  return json<ProductionSettings>(
    await api().settings.$get({ param: { workspaceId } }),
  );
}

export async function updateProductionSettings(
  workspaceId: string,
  input: UpdateSettingsInput,
) {
  return json<ProductionSettings>(
    await api().settings.$patch({ param: { workspaceId }, json: input }),
  );
}

export async function getStatusColumns(workspaceId: string, projectId: string) {
  return json<StatusColumns>(
    await api().settings.columns[":projectId"].$get({
      param: { workspaceId, projectId },
    }),
  );
}

export async function updateStatusColumns(
  workspaceId: string,
  projectId: string,
  input: StatusColumnsInput,
) {
  return json<StatusColumns>(
    await api().settings.columns[":projectId"].$put({
      param: { workspaceId, projectId },
      json: input,
    }),
  );
}

export async function listReasons(workspaceId: string, kind?: ReasonKind) {
  const { reasons } = await json<{ reasons: ProductionReason[] }>(
    await api().reasons.$get({ param: { workspaceId }, query: { kind } }),
  );
  return reasons;
}

export async function createReason(
  workspaceId: string,
  input: { kind: ReasonKind; name: string },
) {
  return json<ProductionReason>(
    await api().reasons.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateReason(
  workspaceId: string,
  reasonId: string,
  input: UpdateReasonInput,
) {
  return json<ProductionReason>(
    await api().reasons[":reasonId"].$patch({
      param: { workspaceId, reasonId },
      json: input,
    }),
  );
}

export async function deleteReason(workspaceId: string, reasonId: string) {
  await done(
    await api().reasons[":reasonId"].$delete({
      param: { workspaceId, reasonId },
    }),
  );
}
