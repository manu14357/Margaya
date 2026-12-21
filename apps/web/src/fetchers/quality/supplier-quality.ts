import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Supplier quality (Quality and Purchasing apps): an NCR's supplier, the
// corrective action requests (SCARs) sent to suppliers, and the supplier
// scorecard. Every route needs quality_issue rights and supplier:read.

type Api = (typeof client)["quality"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.quality;
type WsScars = Api["workspace"][":workspaceId"]["scars"];
type IssueScars = Api["issue"][":issueId"]["scars"];
type Scar = Api["scar"][":scarId"];
type Scorecard = Api["workspace"][":workspaceId"]["supplier-scorecard"];
type Trend =
  Api["workspace"][":workspaceId"]["suppliers"][":supplierId"]["scorecard"];

export type ScarList = InferResponseType<WsScars["$get"], 200>;
export type ScarSummary = ScarList["scars"][number];
export type ScarListQuery = InferRequestType<WsScars["$get"]>["query"];
export type ScarDetail = InferResponseType<Scar["$get"], 200>;
export type ScarStatus = ScarSummary["status"];
export type ScarSection = ScarDetail["sections"][number];
export type CreateScarInput = InferRequestType<IssueScars["$post"]>["json"];
export type UpdateScarInput = InferRequestType<Scar["$patch"]>["json"];
export type DecideScarInput = InferRequestType<Scar["decide"]["$post"]>["json"];
export type SupplierScorecard = InferResponseType<Scorecard["$get"], 200>;
export type ScorecardRow = SupplierScorecard["rows"][number];
export type ScorecardPeriod = SupplierScorecard["period"];
export type SupplierTrend = InferResponseType<Trend["$get"], 200>;

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function setIssueSupplier(
  issueId: string,
  supplierId: string | null,
) {
  return json<{ ok: true }>(
    await api().issue[":issueId"].supplier.$put({
      param: { issueId },
      json: { supplierId },
    }),
  );
}

export async function listScars(workspaceId: string, query: ScarListQuery) {
  return json<ScarList>(
    await api().workspace[":workspaceId"].scars.$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function createScar(issueId: string, body: CreateScarInput) {
  return json<ScarDetail>(
    await api().issue[":issueId"].scars.$post({
      param: { issueId },
      json: body,
    }),
  );
}

export async function getScar(scarId: string) {
  return json<ScarDetail>(
    await api().scar[":scarId"].$get({ param: { scarId } }),
  );
}

export async function updateScar(scarId: string, body: UpdateScarInput) {
  return json<ScarDetail>(
    await api().scar[":scarId"].$patch({ param: { scarId }, json: body }),
  );
}

export async function sendScar(scarId: string) {
  return json<ScarDetail>(
    await api().scar[":scarId"].send.$post({ param: { scarId } }),
  );
}

export async function decideScar(scarId: string, body: DecideScarInput) {
  return json<ScarDetail>(
    await api().scar[":scarId"].decide.$post({ param: { scarId }, json: body }),
  );
}

export async function closeScar(scarId: string) {
  return json<ScarDetail>(
    await api().scar[":scarId"].close.$post({ param: { scarId } }),
  );
}

export async function deleteScar(scarId: string) {
  return json<{ deleted: true }>(
    await api().scar[":scarId"].$delete({ param: { scarId } }),
  );
}

export async function getSupplierScorecard(
  workspaceId: string,
  query: { period: ScorecardPeriod; date?: string },
) {
  return json<SupplierScorecard>(
    await api().workspace[":workspaceId"]["supplier-scorecard"].$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function getSupplierTrend(
  workspaceId: string,
  supplierId: string,
  period: ScorecardPeriod,
) {
  return json<SupplierTrend>(
    await api().workspace[":workspaceId"].suppliers[
      ":supplierId"
    ].scorecard.$get({ param: { workspaceId, supplierId }, query: { period } }),
  );
}
