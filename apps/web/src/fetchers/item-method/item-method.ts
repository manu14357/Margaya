import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import type { RecordImportReport } from "@/components/record-import/record-import-dialog";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// Make methods of the Items app (BOM lines and routing): versions, lines,
// operations with steps, tools and parameters, the exploded BOM, where-used
// and the cost roll-up. Every write answers with the method's fresh detail.
// Writes may answer 409 with warnings to acknowledge (release control warn)
// or METHOD_LOCKED; callers read those through lib/posting/preflight.

type Api = (typeof client)["items"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.items;
type ItemRoute = Api["item"][":itemId"];
type MethodRoute = Api["method"][":methodId"];
type OperationRoute = Api["method-operation"][":operationId"];

export type ItemMethodList = InferResponseType<
  ItemRoute["methods"]["$get"],
  200
>;
export type ItemMethodSummary = ItemMethodList["methods"][number];
export type ItemMethodDetail = InferResponseType<MethodRoute["$get"], 200>;
export type ItemMethodLine = ItemMethodDetail["lines"][number];
export type ItemMethodOperation = ItemMethodDetail["operations"][number];
export type ItemOperationStep = ItemMethodOperation["steps"][number];
export type ItemOperationTool = ItemMethodOperation["tools"][number];
export type ItemOperationParameter = ItemMethodOperation["parameters"][number];
export type ItemMethodLock = ItemMethodDetail["lock"];
export type ItemMethodActivation = InferResponseType<
  MethodRoute["activate"]["$post"],
  200
>;
export type ItemBom = InferResponseType<ItemRoute["bom"]["$get"], 200>;
export type ItemBomNode = ItemBom["nodes"][number];
export type ItemBomQuery = InferRequestType<ItemRoute["bom"]["$get"]>["query"];
export type ItemWhereUsed = InferResponseType<
  ItemRoute["used-in"]["$get"],
  200
>;
export type ItemMethodOptions = InferResponseType<
  Api["workspace"][":workspaceId"]["method-options"]["$get"],
  200
>;
export type ItemCostRollup = InferResponseType<
  ItemRoute["cost-rollups"]["$post"],
  200
>;
export type ItemCostRollupList = InferResponseType<
  ItemRoute["cost-rollups"]["$get"],
  200
>;
export type CreateItemMethodInput = InferRequestType<
  ItemRoute["methods"]["$post"]
>["json"];
export type CopyItemMethodInput = InferRequestType<
  MethodRoute["copy"]["$post"]
>["json"];
export type AddLineInput = InferRequestType<
  MethodRoute["lines"]["$post"]
>["json"];
export type UpdateLineInput = InferRequestType<
  Api["method-line"][":lineId"]["$patch"]
>["json"];
export type AddOperationInput = InferRequestType<
  MethodRoute["operations"]["$post"]
>["json"];
export type UpdateOperationInput = InferRequestType<
  OperationRoute["$patch"]
>["json"];
export type AddStepInput = InferRequestType<
  OperationRoute["steps"]["$post"]
>["json"];
export type UpdateStepInput = InferRequestType<
  Api["operation-step"][":stepId"]["$patch"]
>["json"];
export type AddToolInput = InferRequestType<
  OperationRoute["tools"]["$post"]
>["json"];
export type AddParameterInput = InferRequestType<
  OperationRoute["parameters"]["$post"]
>["json"];
export type UpdateParameterInput = InferRequestType<
  Api["operation-parameter"][":parameterId"]["$patch"]
>["json"];
export type RunRollupInput = InferRequestType<
  ItemRoute["cost-rollups"]["$post"]
>["json"];

/** Warning codes a write accepts; the delete routes take them as a query. */
export type Acknowledged = string[] | undefined;

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

const item = (itemId: string) => ({ param: { itemId } });
const method = (methodId: string) => ({ param: { methodId } });
const operation = (operationId: string) => ({ param: { operationId } });
const ackQuery = (acknowledged: Acknowledged) => ({
  query: acknowledged?.length
    ? { acknowledgedWarnings: acknowledged.join(",") }
    : {},
});

// --- versions ---------------------------------------------------------------

export async function listItemMethods(itemId: string) {
  return json<ItemMethodList>(
    await api().item[":itemId"].methods.$get(item(itemId)),
  );
}

export async function getItemMethod(methodId: string) {
  return json<ItemMethodDetail>(
    await api().method[":methodId"].$get(method(methodId)),
  );
}

export async function createItemMethod(
  itemId: string,
  input: CreateItemMethodInput,
) {
  return json<ItemMethodDetail>(
    await api().item[":itemId"].methods.$post({ ...item(itemId), json: input }),
  );
}

export async function updateItemMethodNote(
  methodId: string,
  note: string | null,
  acknowledgedWarnings?: Acknowledged,
) {
  return json<ItemMethodDetail>(
    await api().method[":methodId"].$patch({
      ...method(methodId),
      json: { note, acknowledgedWarnings },
    }),
  );
}

export async function deleteItemMethod(
  methodId: string,
  acknowledged?: Acknowledged,
) {
  return json<{ id: string; deleted: true }>(
    await api().method[":methodId"].$delete({
      ...method(methodId),
      ...ackQuery(acknowledged),
    }),
  );
}

export async function activateItemMethod(
  methodId: string,
  acknowledgedWarnings?: Acknowledged,
) {
  return json<ItemMethodActivation>(
    await api().method[":methodId"].activate.$post({
      ...method(methodId),
      json: { acknowledgedWarnings },
    }),
  );
}

export async function copyItemMethod(
  methodId: string,
  input: CopyItemMethodInput,
) {
  return json<ItemMethodDetail>(
    await api().method[":methodId"].copy.$post({
      ...method(methodId),
      json: input,
    }),
  );
}

// --- BOM lines --------------------------------------------------------------

export async function addItemMethodLine(methodId: string, input: AddLineInput) {
  return json<ItemMethodDetail>(
    await api().method[":methodId"].lines.$post({
      ...method(methodId),
      json: input,
    }),
  );
}

/** BOM lines or routing operations of a draft method from CSV. */
export async function importItemMethodRows(
  methodId: string,
  kind: "lines" | "operations",
  input: { csv: string; dryRun: boolean },
) {
  const route = api().method[":methodId"][kind].import;
  return json<RecordImportReport>(
    await route.$post({ ...method(methodId), json: input }),
  );
}

export async function updateItemMethodLine(
  lineId: string,
  input: UpdateLineInput,
) {
  return json<ItemMethodDetail>(
    await api()["method-line"][":lineId"].$patch({
      param: { lineId },
      json: input,
    }),
  );
}

export async function deleteItemMethodLine(
  lineId: string,
  acknowledged?: Acknowledged,
) {
  return json<ItemMethodDetail>(
    await api()["method-line"][":lineId"].$delete({
      param: { lineId },
      ...ackQuery(acknowledged),
    }),
  );
}

export async function reorderItemMethodLines(
  methodId: string,
  ids: string[],
  acknowledgedWarnings?: Acknowledged,
) {
  return json<ItemMethodDetail>(
    await api().method[":methodId"].lines.reorder.$post({
      ...method(methodId),
      json: { ids, acknowledgedWarnings },
    }),
  );
}

// --- operations -------------------------------------------------------------

export async function addItemMethodOperation(
  methodId: string,
  input: AddOperationInput,
) {
  return json<ItemMethodDetail>(
    await api().method[":methodId"].operations.$post({
      ...method(methodId),
      json: input,
    }),
  );
}

export async function updateItemMethodOperation(
  operationId: string,
  input: UpdateOperationInput,
) {
  return json<ItemMethodDetail>(
    await api()["method-operation"][":operationId"].$patch({
      ...operation(operationId),
      json: input,
    }),
  );
}

export async function deleteItemMethodOperation(
  operationId: string,
  acknowledged?: Acknowledged,
) {
  return json<ItemMethodDetail>(
    await api()["method-operation"][":operationId"].$delete({
      ...operation(operationId),
      ...ackQuery(acknowledged),
    }),
  );
}

export async function reorderItemMethodOperations(
  methodId: string,
  ids: string[],
  acknowledgedWarnings?: Acknowledged,
) {
  return json<ItemMethodDetail>(
    await api().method[":methodId"].operations.reorder.$post({
      ...method(methodId),
      json: { ids, acknowledgedWarnings },
    }),
  );
}

// --- steps, tools and parameters --------------------------------------------

export async function addItemOperationStep(
  operationId: string,
  input: AddStepInput,
) {
  return json<ItemMethodDetail>(
    await api()["method-operation"][":operationId"].steps.$post({
      ...operation(operationId),
      json: input,
    }),
  );
}

export async function updateItemOperationStep(
  stepId: string,
  input: UpdateStepInput,
) {
  return json<ItemMethodDetail>(
    await api()["operation-step"][":stepId"].$patch({
      param: { stepId },
      json: input,
    }),
  );
}

export async function deleteItemOperationStep(
  stepId: string,
  acknowledged?: Acknowledged,
) {
  return json<ItemMethodDetail>(
    await api()["operation-step"][":stepId"].$delete({
      param: { stepId },
      ...ackQuery(acknowledged),
    }),
  );
}

export async function addItemOperationTool(
  operationId: string,
  input: AddToolInput,
) {
  return json<ItemMethodDetail>(
    await api()["method-operation"][":operationId"].tools.$post({
      ...operation(operationId),
      json: input,
    }),
  );
}

export async function deleteItemOperationTool(
  toolId: string,
  acknowledged?: Acknowledged,
) {
  return json<ItemMethodDetail>(
    await api()["operation-tool"][":toolId"].$delete({
      param: { toolId },
      ...ackQuery(acknowledged),
    }),
  );
}

export async function addItemOperationParameter(
  operationId: string,
  input: AddParameterInput,
) {
  return json<ItemMethodDetail>(
    await api()["method-operation"][":operationId"].parameters.$post({
      ...operation(operationId),
      json: input,
    }),
  );
}

export async function updateItemOperationParameter(
  parameterId: string,
  input: UpdateParameterInput,
) {
  return json<ItemMethodDetail>(
    await api()["operation-parameter"][":parameterId"].$patch({
      param: { parameterId },
      json: input,
    }),
  );
}

export async function deleteItemOperationParameter(
  parameterId: string,
  acknowledged?: Acknowledged,
) {
  return json<ItemMethodDetail>(
    await api()["operation-parameter"][":parameterId"].$delete({
      param: { parameterId },
      ...ackQuery(acknowledged),
    }),
  );
}

// --- BOM, where-used and pickers --------------------------------------------

export async function getItemBom(itemId: string, query: ItemBomQuery = {}) {
  return json<ItemBom>(
    await api().item[":itemId"].bom.$get({ ...item(itemId), query }),
  );
}

export async function exportItemBom(itemId: string, query: ItemBomQuery = {}) {
  const response = await api().item[":itemId"]["bom.csv"].$get({
    ...item(itemId),
    query,
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  const blob = await response.blob();
  const fileName = fileNameFromDisposition(
    response.headers.get("Content-Disposition"),
    "bom.csv",
  );
  return { blob, fileName };
}

export async function getItemWhereUsed(itemId: string) {
  return json<ItemWhereUsed>(
    await api().item[":itemId"]["used-in"].$get(item(itemId)),
  );
}

export async function getItemMethodOptions(workspaceId: string) {
  return json<ItemMethodOptions>(
    await api().workspace[":workspaceId"]["method-options"].$get({
      param: { workspaceId },
    }),
  );
}

// --- cost roll-up -----------------------------------------------------------

export async function listItemCostRollups(itemId: string) {
  return json<ItemCostRollupList>(
    await api().item[":itemId"]["cost-rollups"].$get(item(itemId)),
  );
}

export async function getItemCostRollup(rollupId: string) {
  return json<ItemCostRollup>(
    await api()["cost-rollup"][":rollupId"].$get({ param: { rollupId } }),
  );
}

export async function runItemCostRollup(itemId: string, input: RunRollupInput) {
  return json<ItemCostRollup>(
    await api().item[":itemId"]["cost-rollups"].$post({
      ...item(itemId),
      json: input,
    }),
  );
}

// --- item pickers -----------------------------------------------------------

type ItemListRoute = Api["workspace"][":workspaceId"]["$get"];
export type ItemPickerList = InferResponseType<ItemListRoute, 200>;
export type ItemPickerItem = ItemPickerList["items"][number];
export type ItemPickerQuery = InferRequestType<ItemListRoute>["query"];

/** Current revisions of active items, for the component and tool pickers. */
export async function searchItemsForMethod(
  workspaceId: string,
  query: ItemPickerQuery,
) {
  return json<ItemPickerList>(
    await api().workspace[":workspaceId"].$get({
      param: { workspaceId },
      query,
    }),
  );
}
