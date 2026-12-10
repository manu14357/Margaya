import { client, windowId } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// Platform services for app records (quality issues, maintenance orders,
// ...): linked tasks, "create task from record", history and CSV export.
// One set of routes for every record type; the API checks the type's app
// switch and permissions.

// Read on use, so modules that mock @margaya/libs can still import this file.
const records = () => client.workspace[":workspaceId"].records;
const taskRecords = () => client.workspace[":workspaceId"].tasks;

type RecordsApi = ReturnType<typeof records>;
type RecordApi = RecordsApi[":recordType"][":recordId"];

export type RecordTaskList = InferResponseType<RecordApi["tasks"]["$get"], 200>;
export type RecordTask = RecordTaskList["tasks"][number];
export type RecordHistoryPage = InferResponseType<
  RecordApi["history"]["$get"],
  200
>;
export type RecordHistoryEvent = RecordHistoryPage["events"][number];
export type CreateTaskFromRecordInput = InferRequestType<
  RecordApi["tasks"]["new"]["$post"]
>["json"];
export type TaskRecordList = InferResponseType<
  ReturnType<typeof taskRecords>[":taskId"]["records"]["$get"],
  200
>;
export type TaskRecord = TaskRecordList["records"][number];

export type RecordRef = {
  workspaceId: string;
  recordType: string;
  recordId: string;
};

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listRecordTasks(ref: RecordRef) {
  const response = await records()[":recordType"][":recordId"].tasks.$get({
    param: ref,
  });
  await ok(response);
  return (await response.json()) as RecordTaskList;
}

export async function linkRecordTask(ref: RecordRef, taskId: string) {
  const response = await records()[":recordType"][":recordId"].tasks.$post({
    param: ref,
    json: { taskId },
  });
  await ok(response);
  return response.json();
}

export async function unlinkRecordTask(ref: RecordRef, taskId: string) {
  const response = await records()[":recordType"][":recordId"].tasks[
    ":taskId"
  ].$delete({ param: { ...ref, taskId } });
  await ok(response);
  return response.json();
}

export async function createTaskFromRecord(
  ref: RecordRef,
  json: CreateTaskFromRecordInput,
) {
  const response = await records()[":recordType"][":recordId"].tasks.new.$post({
    param: ref,
    json,
  });
  await ok(response);
  return response.json();
}

export async function getRecordHistory(ref: RecordRef, cursor?: string) {
  const response = await records()[":recordType"][":recordId"].history.$get({
    param: ref,
    query: cursor ? { cursor } : {},
  });
  await ok(response);
  return (await response.json()) as RecordHistoryPage;
}

export async function listTaskRecords(workspaceId: string, taskId: string) {
  const response = await taskRecords()[":taskId"].records.$get({
    param: { workspaceId, taskId },
  });
  await ok(response);
  return (await response.json()) as TaskRecordList;
}

/** The list as CSV; `query` holds the list's own filters. */
export async function exportRecordList(
  workspaceId: string,
  recordType: string,
  query: Record<string, string> = {},
) {
  // The filters differ per list, so they ride on the URL as they are.
  const url = records()[":recordType"].export.$url({
    param: { workspaceId, recordType },
  });
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value);
  }
  const response = await fetch(url, {
    credentials: "include",
    headers: { "X-Margaya-Window-Id": windowId },
  });
  await ok(response);
  return {
    blob: await response.blob(),
    fileName: fileNameFromDisposition(
      response.headers.get("Content-Disposition"),
      `${recordType}.csv`,
    ),
    truncated: response.headers.get("X-Margaya-Truncated") === "true",
  };
}
