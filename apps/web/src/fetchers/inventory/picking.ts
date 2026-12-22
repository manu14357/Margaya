import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import type { StockDocument } from "./documents";

// Picking lists: transfer drafts with purpose "picking". The board lists
// them; a list itself is read and posted as a stock document.

const api = () => client.inventory[":workspaceId"]["picking-lists"];
type Lists = ReturnType<typeof api>;
type One = Lists[":documentId"];

export type PickingListList = InferResponseType<Lists["$get"], 200>;
export type PickingListSummary = PickingListList["lists"][number];
export type PickingListQuery = InferRequestType<Lists["$get"]>["query"];
export type CreatePickingListInput = InferRequestType<Lists["$post"]>["json"];
export type PickingListCreated = InferResponseType<Lists["$post"], 201>;
export type SetPickingLineInput = InferRequestType<
  One["lines"][":lineId"]["$put"]
>["json"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function listPickingLists(
  workspaceId: string,
  query: PickingListQuery,
) {
  return json<PickingListList>(
    await api().$get({ param: { workspaceId }, query }),
  );
}

export async function createPickingList(
  workspaceId: string,
  input: CreatePickingListInput,
) {
  return json<PickingListCreated>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function assignPickingList(
  workspaceId: string,
  documentId: string,
  assigneeId: string | null,
) {
  return json<StockDocument>(
    await api()[":documentId"].$patch({
      param: { workspaceId, documentId },
      json: { assigneeId },
    }),
  );
}

export async function setPickingLine(
  workspaceId: string,
  documentId: string,
  lineId: string,
  input: SetPickingLineInput,
) {
  return json<StockDocument>(
    await api()[":documentId"].lines[":lineId"].$put({
      param: { workspaceId, documentId, lineId },
      json: input,
    }),
  );
}

/** One picking list; other stock documents answer 404. */
export async function getPickingList(workspaceId: string, documentId: string) {
  return json<StockDocument>(
    await api()[":documentId"].$get({
      param: { workspaceId, documentId },
    }),
  );
}
