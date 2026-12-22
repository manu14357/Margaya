import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// The tool crib of the Maintenance app (tool:read, tool:update, tool:issue).
// Every route answers 403 APP_DISABLED while Maintenance is off.

type Api = (typeof client)["maintenance"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.maintenance;
type W = Api["workspace"][":workspaceId"];
type One = Api["tools"][":id"];

export type ToolList = InferResponseType<W["tools"]["$get"], 200>;
export type Tool = ToolList["items"][number];
export type ToolDetail = InferResponseType<One["$get"], 200>;
export type ToolCheckout = ToolDetail["history"][number];
export type ToolQuery = InferRequestType<W["tools"]["$get"]>["query"];
export type CreateToolInput = InferRequestType<W["tools"]["$post"]>["json"];
export type UpdateToolInput = InferRequestType<One["$patch"]>["json"];
export type CheckOutInput = InferRequestType<One["check-out"]["$post"]>["json"];
export type ToolStatus = Tool["status"];
export type ToolLife = Tool["life"];
export type ToolLifeState = ToolLife["state"];
export type ToolLifeEntry = ToolDetail["lifeLog"][number];
export type ToolState = Tool["state"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

const ws = () => api().workspace[":workspaceId"];
const one = () => api().tools[":id"];

export async function listTools(workspaceId: string, query: ToolQuery) {
  return json<ToolList>(
    await ws().tools.$get({ param: { workspaceId }, query }),
  );
}

export async function listToolsOut(workspaceId: string) {
  return json<ToolList>(await ws().tools.out.$get({ param: { workspaceId } }));
}

export async function getTool(id: string) {
  return json<ToolDetail>(await one().$get({ param: { id } }));
}

export async function createTool(workspaceId: string, input: CreateToolInput) {
  return json<ToolDetail>(
    await ws().tools.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateTool(id: string, input: UpdateToolInput) {
  return json<ToolDetail>(await one().$patch({ param: { id }, json: input }));
}

export async function deleteTool(id: string) {
  return json<{ id: string }>(await one().$delete({ param: { id } }));
}

export async function checkOutTool(id: string, input: CheckOutInput) {
  return json<ToolDetail>(
    await one()["check-out"].$post({ param: { id }, json: input }),
  );
}

// The check-out dialog's contractor choice (People app, people:read).
type ContractorList = InferResponseType<
  (typeof client)["people"][":workspaceId"]["contractors"]["$get"],
  200
>;
export type ContractorOption = ContractorList["contractors"][number];

export async function listContractorOptions(workspaceId: string, q: string) {
  const { contractors } = await json<ContractorList>(
    await client.people[":workspaceId"].contractors.$get({
      param: { workspaceId },
      query: q ? { q } : {},
    }),
  );
  return contractors;
}

/** Uses counted by hand; a negative number corrects a miscount. */
export async function recordToolUses(
  id: string,
  input: { quantity: number; note?: string | null },
) {
  return json<ToolDetail>(
    await one().uses.$post({ param: { id }, json: input }),
  );
}

/** After regrinding or replacing: the count starts again. */
export async function resetToolLife(id: string, note: string | null) {
  return json<ToolDetail>(
    await one().life.reset.$post({ param: { id }, json: { note } }),
  );
}

/** Allows a tool at its limit out again until it is reset. */
export async function overrideToolLife(id: string, reason: string) {
  return json<ToolDetail>(
    await one().life.override.$post({ param: { id }, json: { reason } }),
  );
}

export async function checkInTool(id: string, note: string | null) {
  return json<ToolDetail>(
    await one()["check-in"].$post({ param: { id }, json: { note } }),
  );
}
