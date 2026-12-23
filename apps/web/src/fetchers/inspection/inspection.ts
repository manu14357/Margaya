import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// Inspection checklists (/api/inspection/*): checklists per project, runs on
// tasks, answers, completion with sign-off, amendments, follow-up tasks and
// the project list with its CSV export.

type Api = (typeof client)["inspection"];

export type InspectionChecklist = InferResponseType<
  Api["checklist"][":checklistId"]["$get"],
  200
>;
export type InspectionSection = InspectionChecklist["sections"][number];
export type InspectionItem = InspectionSection["items"][number];
export type InspectionItemKind = InspectionItem["kind"];
export type TaskInspections = InferResponseType<
  Api["task"][":taskId"]["$get"],
  200
>;
export type InspectionRunSummary = TaskInspections["runs"][number];
export type InspectionRun = InferResponseType<
  Api["run"][":runId"]["$get"],
  200
>;
export type InspectionAnswer = InspectionRun["answers"][number];
export type InspectionAmendment = InspectionRun["amendments"][number];
export type InspectionRunList = InferResponseType<
  Api["project"][":projectId"]["runs"]["$get"],
  200
>;
export type CreateChecklistInput = InferRequestType<
  Api["project"][":projectId"]["checklists"]["$post"]
>["json"];
export type UpdateChecklistInput = InferRequestType<
  Api["checklist"][":checklistId"]["$patch"]
>["json"];
export type AnswerInput = InferRequestType<
  Api["run"][":runId"]["items"][":itemId"]["$put"]
>["json"];
export type AmendInput = InferRequestType<
  Api["run"][":runId"]["amend"]["$post"]
>["json"];
export type InspectionRunFilters = {
  from?: string;
  to?: string;
  checklistId?: string;
  outcome?: "pass" | "fail";
  status?: "pending" | "in_progress" | "completed";
  performerId?: string;
};

async function read<T>(response: {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

const api = () => client.inspection;

export async function listChecklists(
  projectId: string,
  includeArchived = false,
): Promise<InspectionChecklist[]> {
  const list = await read<{ checklists: InspectionChecklist[] }>(
    await api().project[":projectId"].checklists.$get({
      param: { projectId },
      query: includeArchived ? { includeArchived: "true" } : {},
    }),
  );
  return list.checklists;
}

export async function createChecklist(
  projectId: string,
  json: CreateChecklistInput,
): Promise<InspectionChecklist> {
  return read(
    await api().project[":projectId"].checklists.$post({
      param: { projectId },
      json,
    }),
  );
}

export async function updateChecklist(
  checklistId: string,
  json: UpdateChecklistInput,
): Promise<InspectionChecklist> {
  return read(
    await api().checklist[":checklistId"].$patch({
      param: { checklistId },
      json,
    }),
  );
}

export async function deleteChecklist(checklistId: string) {
  return read<{ id: string }>(
    await api().checklist[":checklistId"].$delete({ param: { checklistId } }),
  );
}

export async function getTaskInspections(
  taskId: string,
): Promise<TaskInspections> {
  return read(await api().task[":taskId"].$get({ param: { taskId } }));
}

export async function createInspection(
  taskId: string,
  json: {
    checklistId: string;
    start?: boolean;
    location?: string | null;
    assetId?: string | null;
    /** The work-order operation it checks. */
    operationId?: string;
  },
): Promise<InspectionRun> {
  return read(await api().task[":taskId"].$post({ param: { taskId }, json }));
}

export async function getInspection(runId: string): Promise<InspectionRun> {
  return read(await api().run[":runId"].$get({ param: { runId } }));
}

export async function startInspection(
  runId: string,
  input: { location?: string | null; assetId?: string | null } = {},
): Promise<InspectionRun> {
  return read(
    await api().run[":runId"].start.$post({
      param: { runId },
      json: input,
    }),
  );
}

export async function answerInspectionItem(
  runId: string,
  itemId: string,
  json: AnswerInput,
): Promise<InspectionRun> {
  return read(
    await api().run[":runId"].items[":itemId"].$put({
      param: { runId, itemId },
      json,
    }),
  );
}

export async function completeInspection(
  runId: string,
  statement: string,
): Promise<InspectionRun> {
  return read(
    await api().run[":runId"].complete.$post({
      param: { runId },
      json: { statement },
    }),
  );
}

export async function amendInspection(
  runId: string,
  json: AmendInput,
): Promise<InspectionRun> {
  return read(
    await api().run[":runId"].amend.$post({ param: { runId }, json }),
  );
}

export async function deleteInspection(runId: string) {
  return read<{ id: string }>(
    await api().run[":runId"].$delete({ param: { runId } }),
  );
}

export async function createInspectionFollowUp(
  runId: string,
  itemId: string,
  projectId?: string,
) {
  return read<{
    itemId: string;
    task: { id: string; key: string; title: string; projectId: string };
  }>(
    await api().run[":runId"].items[":itemId"]["follow-up"].$post({
      param: { runId, itemId },
      json: projectId ? { projectId } : {},
    }),
  );
}

function cleanFilters(filters: InspectionRunFilters) {
  return Object.fromEntries(
    Object.entries(filters).filter(([, value]) => Boolean(value)),
  ) as InspectionRunFilters;
}

export async function listProjectInspections(
  projectId: string,
  filters: InspectionRunFilters,
  cursor?: string,
): Promise<InspectionRunList> {
  return read(
    await api().project[":projectId"].runs.$get({
      param: { projectId },
      query: { ...cleanFilters(filters), ...(cursor ? { cursor } : {}) },
    }),
  );
}

/** The filtered inspections as a CSV file, through the authorized route. */
export async function exportProjectInspections(
  projectId: string,
  filters: InspectionRunFilters,
) {
  const response = await api().project[":projectId"].runs.export.$get({
    param: { projectId },
    query: cleanFilters(filters),
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  const blob = await response.blob();
  const fileName = fileNameFromDisposition(
    response.headers.get("Content-Disposition"),
    "inspections.csv",
  );
  return { blob, fileName };
}
