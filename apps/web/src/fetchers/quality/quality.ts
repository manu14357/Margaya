import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import type { SignatureInput } from "@/fetchers/signature/signature";
import { HttpError } from "@/lib/http-error";

// The Quality app (quality_issue:* and gauge:*): nonconformance reports on
// tasks, their material and dispositions, links, CAPA actions, gauges and
// calibrations. Every route answers 403 APP_DISABLED while the app is off.

type Api = (typeof client)["quality"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.quality;
type Ws = Api["workspace"][":workspaceId"];
type Issue = Api["issue"][":issueId"];
type Gauge = Api["gauge"][":registerItemId"];

export type QualitySettings = InferResponseType<Ws["settings"]["$get"], 200>;
export type UpdateQualitySettingsInput = InferRequestType<
  Ws["settings"]["$patch"]
>["json"];
export type IssueTypeList = InferResponseType<Ws["issue-types"]["$get"], 200>;
export type IssueType = IssueTypeList["types"][number];
export type IssueTemplateList = InferResponseType<
  Ws["issue-templates"]["$get"],
  200
>;
export type IssueTemplate = IssueTemplateList["templates"][number];
export type IssueTemplateInput = InferRequestType<
  Ws["issue-templates"]["$post"]
>["json"];
export type IssueList = InferResponseType<Ws["issues"]["$get"], 200>;
export type IssueSummary = IssueList["issues"][number];
export type IssueListQuery = InferRequestType<Ws["issues"]["$get"]>["query"];
export type IssueDetail = InferResponseType<Issue["$get"], 200>;
export type IssueLine = IssueDetail["lineItems"][number];
export type IssueLink = IssueDetail["links"][number];
export type IssueAction = IssueDetail["actions"][number];
export type CreateIssueInput = InferRequestType<Ws["issues"]["$post"]>["json"];
export type CreateFromInspectionInput = InferRequestType<
  Ws["issues"]["from-inspection"]["$post"]
>["json"];
export type CreatedIssue = { issue: IssueDetail; created: boolean };
export type UpdateIssueInput = InferRequestType<Issue["$patch"]>["json"];
export type LineInput = InferRequestType<Issue["lines"]["$post"]>["json"];
export type DispositionInput = InferRequestType<
  Issue["lines"][":lineId"]["disposition"]["$put"]
>["json"];
export type LinkInput = InferRequestType<Issue["links"]["$post"]>["json"];
export type CarryOutInput = InferRequestType<
  Issue["lines"][":lineId"]["carry-out"]["$post"]
>["json"];
export type LineCarryOut = NonNullable<IssueLine["carryOut"]>;
export type StartChangeRequestInput = InferRequestType<
  Issue["change-request"]["$post"]
>["json"];
export type StartedChangeRequest = InferResponseType<
  Issue["change-request"]["$post"],
  200
>;
export type ActionInput = InferRequestType<Issue["actions"]["$post"]>["json"];
export type ReopenInput = InferRequestType<Issue["reopen"]["$post"]>["json"];
export type ActionList = InferResponseType<Ws["actions"]["$get"], 200>;
export type ActionListQuery = InferRequestType<Ws["actions"]["$get"]>["query"];
export type QualityDashboard = InferResponseType<Ws["dashboard"]["$get"], 200>;
export type QualityDashboardQuery = InferRequestType<
  Ws["dashboard"]["$get"]
>["query"];
export type GaugeList = InferResponseType<Ws["gauges"]["$get"], 200>;
export type GaugeSummary = GaugeList["gauges"][number];
export type GaugeListQuery = InferRequestType<Ws["gauges"]["$get"]>["query"];
export type WorkspaceCalibrations = InferResponseType<
  Ws["calibrations"]["$get"],
  200
>;
export type WorkspaceCalibrationsQuery = InferRequestType<
  Ws["calibrations"]["$get"]
>["query"];
export type GaugeDetail = InferResponseType<Gauge["$get"], 200>;
export type UpsertGaugeInput = InferRequestType<Gauge["$put"]>["json"];
export type CalibrationInput = InferRequestType<
  Gauge["calibrations"]["$post"]
>["json"];
export type IssueForTask = InferResponseType<
  Api["task"][":taskId"]["issue"]["$get"],
  200
>;

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

// --- settings and types ---------------------------------------------------

export async function getQualitySettings(workspaceId: string) {
  return json<QualitySettings>(
    await api().workspace[":workspaceId"].settings.$get({
      param: { workspaceId },
    }),
  );
}

export async function updateQualitySettings(
  workspaceId: string,
  body: UpdateQualitySettingsInput,
) {
  return json<QualitySettings>(
    await api().workspace[":workspaceId"].settings.$patch({
      param: { workspaceId },
      json: body,
    }),
  );
}

export async function listIssueTypes(
  workspaceId: string,
  includeArchived: boolean,
) {
  return json<IssueTypeList>(
    await api().workspace[":workspaceId"]["issue-types"].$get({
      param: { workspaceId },
      query: includeArchived ? { includeArchived: "true" } : {},
    }),
  );
}

export async function createIssueType(workspaceId: string, name: string) {
  return json<IssueType>(
    await api().workspace[":workspaceId"]["issue-types"].$post({
      param: { workspaceId },
      json: { name },
    }),
  );
}

export async function updateIssueType(
  typeId: string,
  body: { name?: string; archived?: boolean },
) {
  return json<IssueType>(
    await api()["issue-type"][":typeId"].$patch({
      param: { typeId },
      json: body,
    }),
  );
}

// --- templates ------------------------------------------------------------

export async function listIssueTemplates(workspaceId: string) {
  return json<IssueTemplateList>(
    await api().workspace[":workspaceId"]["issue-templates"].$get({
      param: { workspaceId },
    }),
  );
}

export async function createIssueTemplate(
  workspaceId: string,
  body: IssueTemplateInput,
) {
  return json<IssueTemplate>(
    await api().workspace[":workspaceId"]["issue-templates"].$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

export async function updateIssueTemplate(
  workspaceId: string,
  templateId: string,
  body: Partial<IssueTemplateInput>,
) {
  return json<IssueTemplate>(
    await api().workspace[":workspaceId"]["issue-templates"][
      ":templateId"
    ].$patch({ param: { workspaceId, templateId }, json: body }),
  );
}

export async function deleteIssueTemplate(
  workspaceId: string,
  templateId: string,
) {
  return json<{ id: string }>(
    await api().workspace[":workspaceId"]["issue-templates"][
      ":templateId"
    ].$delete({ param: { workspaceId, templateId } }),
  );
}

// --- NCRs -----------------------------------------------------------------

export async function listIssues(workspaceId: string, query: IssueListQuery) {
  return json<IssueList>(
    await api().workspace[":workspaceId"].issues.$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function createIssue(workspaceId: string, body: CreateIssueInput) {
  return json<IssueDetail>(
    await api().workspace[":workspaceId"].issues.$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

/** The NCR of a failed inspection: opened now, or the one it already has. */
export async function createIssueFromInspection(
  workspaceId: string,
  body: CreateFromInspectionInput,
) {
  return json<CreatedIssue>(
    await api().workspace[":workspaceId"].issues["from-inspection"].$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

export async function getIssueForTask(taskId: string) {
  return json<IssueForTask>(
    await api().task[":taskId"].issue.$get({ param: { taskId } }),
  );
}

export async function getIssue(issueId: string) {
  return json<IssueDetail>(
    await api().issue[":issueId"].$get({ param: { issueId } }),
  );
}

export type IssueRecordLinks = InferResponseType<
  Issue["record-links"]["$get"],
  200
>;

/** The names of the app records the NCR links to, as the caller may see them. */
export async function getIssueRecordLinks(issueId: string) {
  return json<IssueRecordLinks>(
    await api().issue[":issueId"]["record-links"].$get({ param: { issueId } }),
  );
}

export async function updateIssue(issueId: string, body: UpdateIssueInput) {
  return json<IssueDetail>(
    await api().issue[":issueId"].$patch({ param: { issueId }, json: body }),
  );
}

export async function deleteIssue(issueId: string) {
  return json<{ id: string }>(
    await api().issue[":issueId"].$delete({ param: { issueId } }),
  );
}

export async function closeIssue(
  issueId: string,
  acknowledgedWarnings: string[],
  signature?: SignatureInput,
) {
  return json<IssueDetail>(
    await api().issue[":issueId"].close.$post({
      param: { issueId },
      json: { acknowledgedWarnings, signature },
    }),
  );
}

export async function reopenIssue(issueId: string, body: ReopenInput) {
  return json<IssueDetail>(
    await api().issue[":issueId"].reopen.$post({
      param: { issueId },
      json: body,
    }),
  );
}

export async function addLine(issueId: string, body: LineInput) {
  return json<IssueDetail>(
    await api().issue[":issueId"].lines.$post({
      param: { issueId },
      json: body,
    }),
  );
}

export async function updateLine(
  issueId: string,
  lineId: string,
  body: Partial<LineInput>,
) {
  return json<IssueDetail>(
    await api().issue[":issueId"].lines[":lineId"].$patch({
      param: { issueId, lineId },
      json: body,
    }),
  );
}

export async function deleteLine(issueId: string, lineId: string) {
  return json<IssueDetail>(
    await api().issue[":issueId"].lines[":lineId"].$delete({
      param: { issueId, lineId },
    }),
  );
}

/** Moves part of a pending line's quantity to a new line. */
export async function splitLine(
  issueId: string,
  lineId: string,
  body: { quantity: number; note?: string | null },
) {
  return json<IssueDetail>(
    await api().issue[":issueId"].lines[":lineId"].split.$post({
      param: { issueId, lineId },
      json: body,
    }),
  );
}

export async function setDisposition(
  issueId: string,
  lineId: string,
  body: DispositionInput,
) {
  return json<IssueDetail>(
    await api().issue[":issueId"].lines[":lineId"].disposition.$put({
      param: { issueId, lineId },
      json: body,
    }),
  );
}

/** Marks a rework or repair line done (its lot is released), or not. */
export async function setReworkDone(
  issueId: string,
  lineId: string,
  done: boolean,
) {
  return json<IssueDetail>(
    await api().issue[":issueId"].lines[":lineId"]["rework-done"].$put({
      param: { issueId, lineId },
      json: { done },
    }),
  );
}

/** Posts a scrap or return-to-customer line's stock step, linked to it. */
export async function carryOutLine(
  issueId: string,
  lineId: string,
  body: CarryOutInput,
) {
  return json<IssueDetail>(
    await api().issue[":issueId"].lines[":lineId"]["carry-out"].$post({
      param: { issueId, lineId },
      json: body,
    }),
  );
}

/** Raises a change request made from the NCR, linked both ways. */
export async function startIssueChangeRequest(
  issueId: string,
  body: StartChangeRequestInput,
) {
  return json<StartedChangeRequest>(
    await api().issue[":issueId"]["change-request"].$post({
      param: { issueId },
      json: body,
    }),
  );
}

/** Holds the lots the NCR suggests holding (lot:hold). */
export async function holdIssueLots(issueId: string) {
  return json<IssueDetail>(
    await api().issue[":issueId"]["hold-lots"].$post({ param: { issueId } }),
  );
}

export async function addLink(issueId: string, body: LinkInput) {
  return json<IssueDetail>(
    await api().issue[":issueId"].links.$post({
      param: { issueId },
      json: body,
    }),
  );
}

export async function removeLink(issueId: string, linkId: string) {
  return json<IssueDetail>(
    await api().issue[":issueId"].links[":linkId"].$delete({
      param: { issueId, linkId },
    }),
  );
}

export async function addAction(issueId: string, body: ActionInput) {
  return json<IssueDetail>(
    await api().issue[":issueId"].actions.$post({
      param: { issueId },
      json: body,
    }),
  );
}

export async function updateAction(
  issueId: string,
  taskId: string,
  kind: IssueAction["kind"],
) {
  return json<IssueDetail>(
    await api().issue[":issueId"].actions[":taskId"].$patch({
      param: { issueId, taskId },
      json: { kind },
    }),
  );
}

export async function removeAction(issueId: string, taskId: string) {
  return json<IssueDetail>(
    await api().issue[":issueId"].actions[":taskId"].$delete({
      param: { issueId, taskId },
    }),
  );
}

export async function listActions(workspaceId: string, query: ActionListQuery) {
  return json<ActionList>(
    await api().workspace[":workspaceId"].actions.$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function getQualityDashboard(
  workspaceId: string,
  query: QualityDashboardQuery = {},
) {
  return json<QualityDashboard>(
    await api().workspace[":workspaceId"].dashboard.$get({
      param: { workspaceId },
      query,
    }),
  );
}

// --- gauges ---------------------------------------------------------------

export async function listGauges(workspaceId: string, query: GaugeListQuery) {
  return json<GaugeList>(
    await api().workspace[":workspaceId"].gauges.$get({
      param: { workspaceId },
      query,
    }),
  );
}

/** Calibration records of every gauge, newest first. */
export async function listWorkspaceCalibrations(
  workspaceId: string,
  query: WorkspaceCalibrationsQuery,
) {
  return json<WorkspaceCalibrations>(
    await api().workspace[":workspaceId"].calibrations.$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function getGauge(registerItemId: string) {
  return json<GaugeDetail>(
    await api().gauge[":registerItemId"].$get({ param: { registerItemId } }),
  );
}

export async function upsertGauge(
  registerItemId: string,
  body: UpsertGaugeInput,
) {
  return json<GaugeDetail>(
    await api().gauge[":registerItemId"].$put({
      param: { registerItemId },
      json: body,
    }),
  );
}

export async function removeGauge(registerItemId: string) {
  return json<{ id: string }>(
    await api().gauge[":registerItemId"].$delete({ param: { registerItemId } }),
  );
}

export async function recordCalibration(
  registerItemId: string,
  body: CalibrationInput,
) {
  return json<GaugeDetail>(
    await api().gauge[":registerItemId"].calibrations.$post({
      param: { registerItemId },
      json: body,
    }),
  );
}
