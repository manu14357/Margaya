import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import type { SignatureInput } from "@/fetchers/signature/signature";
import { HttpError } from "@/lib/http-error";

// Engineering change requests (change_request:*), part of the Items app. A
// change request is a task plus its number, stage, category, reason and
// affected items with their drafts. Every route answers 403 APP_DISABLED
// while the Items app is off.

type Api = (typeof client)["change-request"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client["change-request"];
type Ws = Api["workspace"][":workspaceId"];
type One = Api[":changeRequestId"];
type Item = Api["items"][":changeItemId"];

export type ChangeRequest = InferResponseType<One["$get"], 200>;
export type ChangeRequestItem = ChangeRequest["items"][number];
export type ChangeRequestList = InferResponseType<Ws["$get"], 200>;
export type ChangeRequestSummary = ChangeRequestList["changeRequests"][number];
export type ChangeRequestListQuery = InferRequestType<Ws["$get"]>["query"];
export type CreateChangeRequestInput = InferRequestType<Ws["$post"]>["json"];
export type UpdateChangeRequestInput = InferRequestType<One["$patch"]>["json"];
export type ChangeStageInput = InferRequestType<One["stage"]["$post"]>["json"];
export type AddChangeItemInput = InferRequestType<
  One["items"]["$post"]
>["json"];
export type UpdateChangeItemInput = InferRequestType<Item["$patch"]>["json"];
export type ChangeRequestDiff = InferResponseType<One["diff"]["$get"], 200>;
export type ChangeItemDiff = ChangeRequestDiff["items"][number];
export type ChangeRequestImpact = InferResponseType<One["impact"]["$get"], 200>;
export type ReleaseCheck = InferResponseType<
  One["release"]["check"]["$get"],
  200
>;
export type ReleaseResult = InferResponseType<One["release"]["$post"], 200>;
export type CategoryList = InferResponseType<Ws["categories"]["$get"], 200>;
export type ChangeRequestCategory = CategoryList["categories"][number];
export type ChangeRequestStage = ChangeRequest["stage"];
export type ChangeType = ChangeRequestItem["changeType"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function listChangeRequests(
  workspaceId: string,
  query: ChangeRequestListQuery,
) {
  return json<ChangeRequestList>(
    await api().workspace[":workspaceId"].$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function createChangeRequest(
  workspaceId: string,
  body: CreateChangeRequestInput,
) {
  return json<ChangeRequest>(
    await api().workspace[":workspaceId"].$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

export async function getChangeRequest(changeRequestId: string) {
  return json<ChangeRequest>(
    await api()[":changeRequestId"].$get({ param: { changeRequestId } }),
  );
}

export async function getTaskChangeRequest(taskId: string) {
  return json<{ changeRequest: ChangeRequest | null }>(
    await api()["by-task"][":taskId"].$get({ param: { taskId } }),
  );
}

export async function updateChangeRequest(
  changeRequestId: string,
  body: UpdateChangeRequestInput,
) {
  return json<ChangeRequest>(
    await api()[":changeRequestId"].$patch({
      param: { changeRequestId },
      json: body,
    }),
  );
}

export async function deleteChangeRequest(
  changeRequestId: string,
  keepTask: boolean,
) {
  return json<{ id: string; deleted: true }>(
    await api()[":changeRequestId"].$delete({
      param: { changeRequestId },
      query: { keepTask: keepTask ? "true" : "false" },
    }),
  );
}

export async function changeStage(
  changeRequestId: string,
  body: ChangeStageInput,
) {
  return json<ChangeRequest>(
    await api()[":changeRequestId"].stage.$post({
      param: { changeRequestId },
      json: body,
    }),
  );
}

export async function addChangeItem(
  changeRequestId: string,
  body: AddChangeItemInput,
) {
  return json<ChangeRequest>(
    await api()[":changeRequestId"].items.$post({
      param: { changeRequestId },
      json: body,
    }),
  );
}

export async function updateChangeItem(
  changeItemId: string,
  body: UpdateChangeItemInput,
) {
  return json<ChangeRequest>(
    await api().items[":changeItemId"].$patch({
      param: { changeItemId },
      json: body,
    }),
  );
}

export async function removeChangeItem(changeItemId: string) {
  return json<ChangeRequest>(
    await api().items[":changeItemId"].$delete({ param: { changeItemId } }),
  );
}

export async function getChangeRequestDiff(changeRequestId: string) {
  return json<ChangeRequestDiff>(
    await api()[":changeRequestId"].diff.$get({ param: { changeRequestId } }),
  );
}

export async function getChangeRequestImpact(changeRequestId: string) {
  return json<ChangeRequestImpact>(
    await api()[":changeRequestId"].impact.$get({
      param: { changeRequestId },
    }),
  );
}

export async function checkRelease(changeRequestId: string) {
  return json<ReleaseCheck>(
    await api()[":changeRequestId"].release.check.$get({
      param: { changeRequestId },
    }),
  );
}

export async function releaseChangeRequest(
  changeRequestId: string,
  input: {
    acknowledgedWarnings: string[];
    idempotencyKey: string;
    /** When the workspace asks for a signature on releases. */
    signature?: SignatureInput;
  },
) {
  return json<ReleaseResult>(
    await api()[":changeRequestId"].release.$post({
      param: { changeRequestId },
      json: { expectedStage: "approved", ...input },
    }),
  );
}

export async function listCategories(workspaceId: string) {
  return json<CategoryList>(
    await api().workspace[":workspaceId"].categories.$get({
      param: { workspaceId },
    }),
  );
}

export async function createCategory(workspaceId: string, name: string) {
  return json<CategoryList>(
    await api().workspace[":workspaceId"].categories.$post({
      param: { workspaceId },
      json: { name },
    }),
  );
}

export async function renameCategory(categoryId: string, name: string) {
  return json<CategoryList>(
    await api().categories[":categoryId"].$patch({
      param: { categoryId },
      json: { name },
    }),
  );
}

export async function deleteCategory(categoryId: string) {
  return json<CategoryList>(
    await api().categories[":categoryId"].$delete({ param: { categoryId } }),
  );
}
