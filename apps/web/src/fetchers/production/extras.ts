import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Rework routings applied, outside work, operation batches, material
// requests, part scrap, unit conversion and time analysis. No answer holds a
// price or a cost.

const production = () => client.production[":workspaceId"];
const operation = () => production().operations[":operationId"];
const batch = () => production().batches[":batchId"];
const request = () => production()["material-requests"][":requestId"];
type Production = ReturnType<typeof production>;
type Operation = ReturnType<typeof operation>;
type Batch = ReturnType<typeof batch>;
type MaterialRequestOne = ReturnType<typeof request>;

export type OperationExtras = InferResponseType<
  Operation["extras"]["$get"],
  200
>;
export type OrderExtras = InferResponseType<
  Production["orders"][":orderId"]["extras"]["$get"],
  200
>;
export type OutsideWork = OrderExtras["outside"][number];
export type PartScrap = OrderExtras["partScraps"][number];
export type OperationBatches = InferResponseType<
  Production["batches"]["$get"],
  200
>;
export type OperationBatch = OperationBatches["batches"][number];
export type BatchStatus = OperationBatch["status"];
export type FinishBatchInput = InferRequestType<
  Batch["finish"]["$post"]
>["json"];
export type MaterialRequests = InferResponseType<
  Production["material-requests"]["$get"],
  200
>;
export type MaterialRequest = MaterialRequests["requests"][number];
export type MaterialRequestQuery = InferRequestType<
  Production["material-requests"]["$get"]
>["query"];
export type RequestMaterialInput = InferRequestType<
  Operation["material-requests"]["$post"]
>["json"];
export type DeliverInput = InferRequestType<
  MaterialRequestOne["deliver"]["$post"]
>["json"];
export type SendOutsideInput = InferRequestType<
  Operation["outside"]["$post"]
>["json"];
export type ScrapPartsInput = InferRequestType<
  Operation["part-scrap"]["$post"]
>["json"];
export type ApplyReworkInput = InferRequestType<
  Operation["reworks"][":reworkId"]["apply"]["$post"]
>["json"];
export type TimeAnalysis = InferResponseType<
  Production["analysis"]["time"]["$get"],
  200
>;
export type TimeAnalysisOperation = TimeAnalysis["operations"][number];

type Ref = { workspaceId: string; operationId: string };

/** Sent again after a lost answer, a write with its key runs once. */
const once = (key: string | undefined) =>
  key ? { headers: { "Idempotency-Key": key } } : undefined;

async function json<T>(response: {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
}): Promise<T> {
  if (!response.ok) throw new HttpError(response.status, await response.text());
  return (await response.json()) as T;
}

export async function getOperationExtras(param: Ref) {
  return json<OperationExtras>(await operation().extras.$get({ param }));
}

export async function getOrderExtras(workspaceId: string, orderId: string) {
  return json<OrderExtras>(
    await production().orders[":orderId"].extras.$get({
      param: { workspaceId, orderId },
    }),
  );
}

export async function acceptNewerInstruction(param: Ref) {
  return json<{ version: number }>(
    await operation().instruction.accept.$post({ param }),
  );
}

export async function applyRework(
  param: Ref & { reworkId: string },
  input: ApplyReworkInput,
  key?: string,
) {
  return json<{ id: string }>(
    await operation().reworks[":reworkId"].apply.$post(
      { param, json: input },
      once(key),
    ),
  );
}

export async function sendOutside(param: Ref, input: SendOutsideInput) {
  return json<{
    id: string;
    purchaseOrderId: string;
    purchaseOrderNumber: string;
  }>(await operation().outside.$post({ param, json: input }));
}

export async function cancelOutside(param: Ref) {
  return json<{ ok: true }>(await operation().outside.$delete({ param }));
}

export async function scrapParts(
  param: Ref,
  input: ScrapPartsInput,
  key?: string,
) {
  return json<{ id: string }>(
    await operation()["part-scrap"].$post({ param, json: input }, once(key)),
  );
}

export async function reversePartScrap(
  workspaceId: string,
  orderId: string,
  scrapId: string,
) {
  return json<{ ok: true }>(
    await production().orders[":orderId"]["part-scrap"][
      ":scrapId"
    ].reverse.$post({
      param: { workspaceId, orderId, scrapId },
    }),
  );
}

export async function getBatches(workspaceId: string, status?: BatchStatus) {
  return json<OperationBatches>(
    await production().batches.$get({
      param: { workspaceId },
      query: status ? { status } : {},
    }),
  );
}

export async function createBatch(
  workspaceId: string,
  input: { operationIds: string[]; note?: string | null },
) {
  return json<{ id: string; number: string }>(
    await production().batches.$post({ param: { workspaceId }, json: input }),
  );
}

export async function startBatch(
  workspaceId: string,
  batchId: string,
  acknowledgedWarnings: string[] = [],
) {
  return json<{ ok: true }>(
    await batch().start.$post({
      param: { workspaceId, batchId },
      json: { acknowledgedWarnings },
    }),
  );
}

export async function finishBatch(
  workspaceId: string,
  batchId: string,
  input: FinishBatchInput,
) {
  return json<{ ok: true }>(
    await batch().finish.$post({
      param: { workspaceId, batchId },
      json: input,
    }),
  );
}

export async function cancelBatch(workspaceId: string, batchId: string) {
  return json<{ ok: true }>(
    await batch().cancel.$post({ param: { workspaceId, batchId } }),
  );
}

export async function getMaterialRequests(
  workspaceId: string,
  query: MaterialRequestQuery,
) {
  return json<MaterialRequests>(
    await production()["material-requests"].$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function requestMaterial(
  param: Ref,
  input: RequestMaterialInput,
  key?: string,
) {
  return json<{ id: string; number: string }>(
    await operation()["material-requests"].$post(
      { param, json: input },
      once(key),
    ),
  );
}

export async function deliverMaterialRequest(
  workspaceId: string,
  requestId: string,
  input: DeliverInput,
) {
  return json<{ documentId: string; number: string }>(
    await request().deliver.$post({
      param: { workspaceId, requestId },
      json: input,
    }),
  );
}

export async function cancelMaterialRequest(
  workspaceId: string,
  requestId: string,
  reason: string | null,
) {
  return json<{ ok: true }>(
    await request().cancel.$post({
      param: { workspaceId, requestId },
      json: { reason },
    }),
  );
}

export async function convertUnit(
  workspaceId: string,
  lotId: string,
  input: {
    toItemId: string;
    reasonId?: string | null;
    note?: string | null;
    acknowledgedWarnings?: string[];
  },
) {
  return json<{ lotId: string; documentId: string; number: string }>(
    await production().units[":lotId"].convert.$post({
      param: { workspaceId, lotId },
      json: input,
    }),
  );
}

export async function getTimeAnalysis(
  workspaceId: string,
  query: { itemId?: string; days?: number },
) {
  return json<TimeAnalysis>(
    await production().analysis.time.$get({
      param: { workspaceId },
      query: {
        ...(query.itemId && { itemId: query.itemId }),
        ...(query.days && { days: String(query.days) }),
      },
    }),
  );
}

// ---- Supplier processes (Purchasing) ----

const supplierProcesses = () =>
  client.purchasing[":workspaceId"].suppliers[":supplierId"].processes;
export type SupplierProcesses = InferResponseType<
  ReturnType<typeof supplierProcesses>["$get"],
  200
>;
export type SupplierProcess = SupplierProcesses["processes"][number];
export type SupplierProcessInput = InferRequestType<
  ReturnType<typeof supplierProcesses>[":processId"]["$put"]
>["json"];

export async function getSupplierProcesses(
  workspaceId: string,
  supplierId: string,
) {
  return json<SupplierProcesses>(
    await supplierProcesses().$get({ param: { workspaceId, supplierId } }),
  );
}

export async function getProcessSuppliers(
  workspaceId: string,
  processId: string,
) {
  return json<SupplierProcesses>(
    await client.purchasing[":workspaceId"].processes[
      ":processId"
    ].suppliers.$get({
      param: { workspaceId, processId },
    }),
  );
}

export async function setSupplierProcess(
  workspaceId: string,
  supplierId: string,
  processId: string,
  input: SupplierProcessInput,
) {
  return json<SupplierProcesses>(
    await supplierProcesses()[":processId"].$put({
      param: { workspaceId, supplierId, processId },
      json: input,
    }),
  );
}

export async function removeSupplierProcess(
  workspaceId: string,
  supplierId: string,
  processId: string,
) {
  return json<SupplierProcesses>(
    await supplierProcesses()[":processId"].$delete({
      param: { workspaceId, supplierId, processId },
    }),
  );
}

// ---- Rework routings on a method (Items) ----

const reworks = () => client.items.method[":methodId"].reworks;
export type ReworkRoutings = InferResponseType<
  ReturnType<typeof reworks>["$get"],
  200
>;
export type ReworkRouting = ReworkRoutings["reworks"][number];
export type ReworkRoutingInput = InferRequestType<
  ReturnType<typeof reworks>["$post"]
>["json"];

export async function getReworkRoutings(methodId: string) {
  return json<ReworkRoutings>(await reworks().$get({ param: { methodId } }));
}

export async function addReworkRouting(
  methodId: string,
  input: ReworkRoutingInput,
) {
  return json<ReworkRoutings>(
    await reworks().$post({ param: { methodId }, json: input }),
  );
}

export async function updateReworkRouting(
  methodId: string,
  reworkId: string,
  input: Partial<ReworkRoutingInput>,
) {
  return json<ReworkRoutings>(
    await reworks()[":reworkId"].$patch({
      param: { methodId, reworkId },
      json: input,
    }),
  );
}

export async function deleteReworkRouting(methodId: string, reworkId: string) {
  return json<ReworkRoutings>(
    await reworks()[":reworkId"].$delete({ param: { methodId, reworkId } }),
  );
}
