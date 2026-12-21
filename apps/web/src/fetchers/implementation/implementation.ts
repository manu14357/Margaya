import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// The implementation hub: a set-up checklist for the workspace's type.

type HubApi = (typeof client)["workspace"][":workspaceId"]["implementation"];
const hubApi = (): HubApi => client.workspace[":workspaceId"].implementation;

export type ImplementationHub = InferResponseType<HubApi["$get"], 200>;
export type ImplementationSection = ImplementationHub["sections"][number];
export type ImplementationStep = ImplementationSection["steps"][number];

export async function getImplementationHub(
  workspaceId: string,
): Promise<ImplementationHub> {
  const response = await hubApi().$get({ param: { workspaceId } });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as ImplementationHub;
}

export async function checkImplementationStep(
  workspaceId: string,
  stepKey: "reviewRoles" | "trainPeople" | "goLive",
  done: boolean,
) {
  const response = await hubApi().steps[":stepKey"].$put({
    param: { workspaceId, stepKey },
    json: { done },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as ImplementationHub;
}
