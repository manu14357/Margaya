import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Floor operators: members with a PIN and no email who work only on the
// workspace's shared devices. Admin routes only; operators never call these.

const api = client["floor-operator"].workspace[":workspaceId"];

export type FloorOperatorList = InferResponseType<(typeof api)["$get"], 200>;
export type FloorOperator = FloorOperatorList["operators"][number];
export type FloorOperatorWithPin = InferResponseType<
  (typeof api)["$post"],
  200
>;
export type CreateFloorOperatorInput = InferRequestType<
  (typeof api)["$post"]
>["json"];
export type UpdateFloorOperatorInput = InferRequestType<
  (typeof api)[":userId"]["$patch"]
>["json"];

/** The stable codes the API sends for a taken name or badge. */
export const OPERATOR_NAME_TAKEN = "OPERATOR_NAME_TAKEN";
export const OPERATOR_BADGE_TAKEN = "OPERATOR_BADGE_TAKEN";

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

/** The code of an API error body, if it has one. */
export function floorOperatorErrorCode(error: unknown): string | null {
  if (!(error instanceof Error) || !error.message) return null;
  try {
    const body = JSON.parse(error.message) as { code?: unknown };
    return typeof body.code === "string" ? body.code : null;
  } catch {
    return null;
  }
}

export async function listFloorOperators(workspaceId: string) {
  const response = await api.$get({ param: { workspaceId } });
  await ok(response);
  return (await response.json()) as FloorOperatorList;
}

export async function createFloorOperator(input: {
  workspaceId: string;
  operator: CreateFloorOperatorInput;
}) {
  const response = await api.$post({
    param: { workspaceId: input.workspaceId },
    json: input.operator,
  });
  await ok(response);
  return (await response.json()) as FloorOperatorWithPin;
}

export async function updateFloorOperator(input: {
  workspaceId: string;
  userId: string;
  changes: UpdateFloorOperatorInput;
}) {
  const response = await api[":userId"].$patch({
    param: { workspaceId: input.workspaceId, userId: input.userId },
    json: input.changes,
  });
  await ok(response);
  return (await response.json()) as FloorOperator;
}

export async function resetFloorOperatorPin(input: {
  workspaceId: string;
  userId: string;
}) {
  const response = await api[":userId"]["reset-pin"].$post({ param: input });
  await ok(response);
  return (await response.json()) as FloorOperatorWithPin;
}

export async function setFloorOperatorActive(input: {
  workspaceId: string;
  userId: string;
  active: boolean;
}) {
  const param = { workspaceId: input.workspaceId, userId: input.userId };
  const response = input.active
    ? await api[":userId"].reactivate.$post({ param })
    : await api[":userId"].deactivate.$post({ param });
  await ok(response);
  return (await response.json()) as FloorOperator;
}

export async function removeFloorOperator(input: {
  workspaceId: string;
  userId: string;
}) {
  const response = await api[":userId"].$delete({ param: input });
  await ok(response);
  return response.json();
}
