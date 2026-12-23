import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Custom fields and tags on app records. Field definitions are workspace
// settings (workspace:manage_settings); values and tags belong to a record.

const workspace = () => client.workspace[":workspaceId"];
const definitions = () => workspace()["record-fields"][":recordType"];
const record = () => workspace().records[":recordType"][":recordId"];

export type RecordRef = {
  workspaceId: string;
  recordType: string;
  recordId: string;
};

export type RecordFieldDefinition = InferResponseType<
  ReturnType<typeof definitions>["$post"],
  200
>;
export type RecordFieldType = RecordFieldDefinition["type"];
export type CreateRecordFieldInput = InferRequestType<
  ReturnType<typeof definitions>["$post"]
>["json"];
export type UpdateRecordFieldInput = InferRequestType<
  ReturnType<typeof definitions>[":fieldId"]["$patch"]
>["json"];
export type RecordFieldValues = InferResponseType<
  ReturnType<typeof record>["fields"]["$get"],
  200
>;
export type RecordFieldWithValue = RecordFieldValues["fields"][number];
export type RecordTags = InferResponseType<
  ReturnType<typeof record>["tags"]["$get"],
  200
>;

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listRecordFieldDefinitions(
  workspaceId: string,
  recordType: string,
  includeArchived = false,
) {
  const response = await definitions().$get({
    param: { workspaceId, recordType },
    query: includeArchived ? { includeArchived: "true" } : {},
  });
  await ok(response);
  return (await response.json()) as { fields: RecordFieldDefinition[] };
}

export async function createRecordFieldDefinition(
  workspaceId: string,
  recordType: string,
  json: CreateRecordFieldInput,
) {
  const response = await definitions().$post({
    param: { workspaceId, recordType },
    json,
  });
  await ok(response);
  return (await response.json()) as RecordFieldDefinition;
}

export async function updateRecordFieldDefinition(
  workspaceId: string,
  recordType: string,
  fieldId: string,
  json: UpdateRecordFieldInput,
) {
  const response = await definitions()[":fieldId"].$patch({
    param: { workspaceId, recordType, fieldId },
    json,
  });
  await ok(response);
  return (await response.json()) as RecordFieldDefinition;
}

export async function deleteRecordFieldDefinition(
  workspaceId: string,
  recordType: string,
  fieldId: string,
) {
  const response = await definitions()[":fieldId"].$delete({
    param: { workspaceId, recordType, fieldId },
  });
  await ok(response);
  return response.json();
}

export async function getRecordFieldValues(ref: RecordRef) {
  const response = await record().fields.$get({ param: ref });
  await ok(response);
  return (await response.json()) as RecordFieldValues;
}

export async function setRecordFieldValues(
  ref: RecordRef,
  values: Record<string, string | null>,
) {
  const response = await record().fields.$put({ param: ref, json: { values } });
  await ok(response);
  return (await response.json()) as RecordFieldValues;
}

export async function getRecordTags(ref: RecordRef) {
  const response = await record().tags.$get({ param: ref });
  await ok(response);
  return (await response.json()) as RecordTags;
}

export async function setRecordTags(ref: RecordRef, tags: string[]) {
  const response = await record().tags.$put({ param: ref, json: { tags } });
  await ok(response);
  return (await response.json()) as RecordTags;
}

export async function listRecordTagSuggestions(
  workspaceId: string,
  recordType: string,
  q?: string,
) {
  const response = await workspace()["record-tags"][":recordType"].$get({
    param: { workspaceId, recordType },
    query: q ? { q } : {},
  });
  await ok(response);
  return (await response.json()) as { tags: string[] };
}
