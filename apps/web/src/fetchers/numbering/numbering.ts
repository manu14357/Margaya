import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Readable record numbers: one sequence per workspace and key (quality_issue,
// gauge, maintenance_order). Settings need workspace:manage_settings; the
// preview only workspace:read.

const numbering = () => client.workspace[":workspaceId"].numbering;
type NumberingApi = ReturnType<typeof numbering>;

export type NumberSequenceList = InferResponseType<NumberingApi["$get"], 200>;
export type NumberSequence = NumberSequenceList["sequences"][number];
export type UpdateNumberSequenceInput = InferRequestType<
  NumberingApi[":key"]["$patch"]
>["json"];

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listNumberSequences(workspaceId: string) {
  const response = await numbering().$get({ param: { workspaceId } });
  await ok(response);
  return (await response.json()) as NumberSequenceList;
}

export async function previewNextNumber(
  workspaceId: string,
  key: string,
  siteCode?: string,
) {
  const response = await numbering()[":key"].preview.$get({
    param: { workspaceId, key },
    query: siteCode ? { siteCode } : {},
  });
  await ok(response);
  return (await response.json()) as NumberSequence;
}

export async function updateNumberSequence(
  workspaceId: string,
  key: string,
  json: UpdateNumberSequenceInput,
) {
  const response = await numbering()[":key"].$patch({
    param: { workspaceId, key },
    json,
  });
  await ok(response);
  return (await response.json()) as NumberSequence;
}
