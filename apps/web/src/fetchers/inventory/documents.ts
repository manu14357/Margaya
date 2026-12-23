import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Stock documents, quick moves and adjustments, and the Inventory settings.
// Every route answers 403 APP_DISABLED while the app is off. A posting can
// answer with problems to read or warnings to acknowledge (see
// components/app-record/preflight-dialog).

const api = () => client.inventory[":workspaceId"];
type Api = ReturnType<typeof api>;
type Documents = Api["documents"];
type Document = Documents[":documentId"];
type Line = Document["lines"][":lineId"];

export type StockDocumentList = InferResponseType<Documents["$get"], 200>;
export type StockDocumentSummary = StockDocumentList["documents"][number];
export type StockDocumentQuery = InferRequestType<Documents["$get"]>["query"];
export type StockDocument = InferResponseType<Document["$get"], 200>;
export type StockDocumentLine = StockDocument["lines"][number];
export type StockDocumentKind = StockDocument["kind"];
export type StockDocumentStatus = StockDocument["status"];

export type CreateDocumentInput = InferRequestType<Documents["$post"]>["json"];
export type UpdateDocumentInput = InferRequestType<Document["$patch"]>["json"];
export type LineInput = InferRequestType<
  Document["lines"]["$post"]
>["json"]["lines"][number];
export type UpdateLineInput = InferRequestType<Line["$patch"]>["json"];
export type PostDocumentInput = InferRequestType<
  Document["post"]["$post"]
>["json"];
export type VoidDocumentInput = InferRequestType<
  Document["void"]["$post"]
>["json"];
export type CorrectLineInput = InferRequestType<
  Line["correct"]["$post"]
>["json"];
export type PickLineInput = InferRequestType<Line["pick"]["$post"]>["json"];
export type ReceiveTransferInput = InferRequestType<
  Document["receive"]["$post"]
>["json"];
export type CloseTransitInput = InferRequestType<
  Document["close-transit"]["$post"]
>["json"];
export type PutAwayInput = InferRequestType<
  Document["put-away"]["$post"]
>["json"];
export type InspectLineInput = InferRequestType<
  Line["inspection"]["$post"]
>["json"];
export type AdjustStockInput = InferRequestType<
  Api["adjustments"]["$post"]
>["json"];
export type AdjustStockResult = InferResponseType<
  Api["adjustments"]["$post"],
  201
>;

type Settings = Api["settings"];
type SiteSettings = Api["site-settings"];
type Reasons = Api["reasons"];
type Rules = Api["storage-rules"];
export type InventorySettings = InferResponseType<Settings["$get"], 200>;
export type UpdateSettingsInput = InferRequestType<Settings["$patch"]>["json"];
export type InventorySiteSettings = InferResponseType<
  SiteSettings["$get"],
  200
>["sites"][number];
export type UpdateSiteSettingsInput = InferRequestType<
  SiteSettings[":siteId"]["$patch"]
>["json"];
export type StockReason = InferResponseType<
  Reasons["$get"],
  200
>["reasons"][number];
export type CreateReasonInput = InferRequestType<Reasons["$post"]>["json"];
export type UpdateReasonInput = InferRequestType<
  Reasons[":reasonId"]["$patch"]
>["json"];
export type StorageRuleList = InferResponseType<Rules["$get"], 200>;
export type StorageRule = StorageRuleList["rules"][number];
export type StorageRuleInput = InferRequestType<Rules["$post"]>["json"];
export type UpdateStorageRuleInput = InferRequestType<
  Rules[":ruleId"]["$patch"]
>["json"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

// --- documents ----------------------------------------------------------------

export async function listDocuments(
  workspaceId: string,
  query: StockDocumentQuery,
) {
  return json<StockDocumentList>(
    await api().documents.$get({ param: { workspaceId }, query }),
  );
}

export async function getDocument(workspaceId: string, documentId: string) {
  return json<StockDocument>(
    await api().documents[":documentId"].$get({
      param: { workspaceId, documentId },
    }),
  );
}

export async function createDocument(
  workspaceId: string,
  input: CreateDocumentInput,
) {
  return json<StockDocument>(
    await api().documents.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateDocument(
  workspaceId: string,
  documentId: string,
  input: UpdateDocumentInput,
) {
  return json<StockDocument>(
    await api().documents[":documentId"].$patch({
      param: { workspaceId, documentId },
      json: input,
    }),
  );
}

export async function deleteDocument(workspaceId: string, documentId: string) {
  await json(
    await api().documents[":documentId"].$delete({
      param: { workspaceId, documentId },
    }),
  );
}

export async function addDocumentLines(
  workspaceId: string,
  documentId: string,
  lines: LineInput[],
) {
  return json<StockDocument>(
    await api().documents[":documentId"].lines.$post({
      param: { workspaceId, documentId },
      json: { lines },
    }),
  );
}

type LineParam = { workspaceId: string; documentId: string; lineId: string };
const line = () => api().documents[":documentId"].lines[":lineId"];

export async function updateDocumentLine(
  param: LineParam,
  input: UpdateLineInput,
) {
  return json<StockDocument>(await line().$patch({ param, json: input }));
}

export async function deleteDocumentLine(param: LineParam) {
  return json<StockDocument>(await line().$delete({ param }));
}

export async function postDocument(
  workspaceId: string,
  documentId: string,
  input: PostDocumentInput,
) {
  return json<StockDocument>(
    await api().documents[":documentId"].post.$post({
      param: { workspaceId, documentId },
      json: input,
    }),
  );
}

export async function submitDocument(
  workspaceId: string,
  documentId: string,
  acknowledgedWarnings: string[],
) {
  return json<StockDocument>(
    await api().documents[":documentId"].submit.$post({
      param: { workspaceId, documentId },
      json: { acknowledgedWarnings },
    }),
  );
}

export async function withdrawDocument(
  workspaceId: string,
  documentId: string,
) {
  return json<StockDocument>(
    await api().documents[":documentId"].withdraw.$post({
      param: { workspaceId, documentId },
    }),
  );
}

export async function voidDocument(
  workspaceId: string,
  documentId: string,
  input: VoidDocumentInput,
) {
  return json<StockDocument>(
    await api().documents[":documentId"].void.$post({
      param: { workspaceId, documentId },
      json: input,
    }),
  );
}

export async function finishTransfer(workspaceId: string, documentId: string) {
  return json<StockDocument>(
    await api().documents[":documentId"].finish.$post({
      param: { workspaceId, documentId },
    }),
  );
}

export async function receiveTransfer(
  workspaceId: string,
  documentId: string,
  input: ReceiveTransferInput,
) {
  return json<StockDocument>(
    await api().documents[":documentId"].receive.$post({
      param: { workspaceId, documentId },
      json: input,
    }),
  );
}

export async function closeTransit(
  workspaceId: string,
  documentId: string,
  input: CloseTransitInput,
) {
  return json<StockDocument>(
    await api().documents[":documentId"]["close-transit"].$post({
      param: { workspaceId, documentId },
      json: input,
    }),
  );
}

export async function putAway(
  workspaceId: string,
  documentId: string,
  input: PutAwayInput,
) {
  return json<StockDocument>(
    await api().documents[":documentId"]["put-away"].$post({
      param: { workspaceId, documentId },
      json: input,
    }),
  );
}

export async function correctLine(param: LineParam, input: CorrectLineInput) {
  return json<StockDocument>(
    await line().correct.$post({ param, json: input }),
  );
}

export async function pickLine(param: LineParam, input: PickLineInput) {
  return json<StockDocument>(await line().pick.$post({ param, json: input }));
}

export async function undoLine(param: LineParam) {
  return json<StockDocument>(await line().undo.$post({ param }));
}

export async function inspectLine(param: LineParam, input: InspectLineInput) {
  return json<StockDocument>(
    await line().inspection.$post({ param, json: input }),
  );
}

export async function startLineInspection(param: LineParam) {
  return json<StockDocument>(await line()["inspection-run"].$post({ param }));
}

export async function openLineIssue(
  param: LineParam,
  projectId: string | undefined,
) {
  return json<{ issueId: string }>(
    await line().issue.$post({ param, json: { projectId } }),
  );
}

export async function adjustStock(
  workspaceId: string,
  input: AdjustStockInput,
) {
  return json<AdjustStockResult>(
    await api().adjustments.$post({ param: { workspaceId }, json: input }),
  );
}

// --- settings -----------------------------------------------------------------

export async function getInventorySettings(workspaceId: string) {
  return json<InventorySettings>(
    await api().settings.$get({ param: { workspaceId } }),
  );
}

export async function updateInventorySettings(
  workspaceId: string,
  input: UpdateSettingsInput,
) {
  return json<InventorySettings>(
    await api().settings.$patch({ param: { workspaceId }, json: input }),
  );
}

export async function listSiteSettings(workspaceId: string) {
  return json<{ sites: InventorySiteSettings[] }>(
    await api()["site-settings"].$get({ param: { workspaceId } }),
  );
}

export async function updateSiteSettings(
  workspaceId: string,
  siteId: string,
  input: UpdateSiteSettingsInput,
) {
  return json<{ sites: InventorySiteSettings[] }>(
    await api()["site-settings"][":siteId"].$patch({
      param: { workspaceId, siteId },
      json: input,
    }),
  );
}

type ReasonList = { reasons: StockReason[] };

export async function listReasons(workspaceId: string) {
  return json<ReasonList>(await api().reasons.$get({ param: { workspaceId } }));
}

export async function createReason(
  workspaceId: string,
  input: CreateReasonInput,
) {
  return json<ReasonList>(
    await api().reasons.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateReason(
  workspaceId: string,
  reasonId: string,
  input: UpdateReasonInput,
) {
  return json<ReasonList>(
    await api().reasons[":reasonId"].$patch({
      param: { workspaceId, reasonId },
      json: input,
    }),
  );
}

export async function deleteReason(workspaceId: string, reasonId: string) {
  return json<ReasonList>(
    await api().reasons[":reasonId"].$delete({
      param: { workspaceId, reasonId },
    }),
  );
}

export async function listStorageRules(workspaceId: string) {
  return json<StorageRuleList>(
    await api()["storage-rules"].$get({ param: { workspaceId } }),
  );
}

export async function createStorageRule(
  workspaceId: string,
  input: StorageRuleInput,
) {
  return json<StorageRuleList>(
    await api()["storage-rules"].$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateStorageRule(
  workspaceId: string,
  ruleId: string,
  input: UpdateStorageRuleInput,
) {
  return json<StorageRuleList>(
    await api()["storage-rules"][":ruleId"].$patch({
      param: { workspaceId, ruleId },
      json: input,
    }),
  );
}

export async function deleteStorageRule(workspaceId: string, ruleId: string) {
  return json<StorageRuleList>(
    await api()["storage-rules"][":ruleId"].$delete({
      param: { workspaceId, ruleId },
    }),
  );
}
