import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// The plan, the capacity behind it and who stands where. It only suggests:
// nothing here changes an order's own dates or its place in the queue, except
// publishing, which a person asks for.

const scheduling = () => client.scheduling[":workspaceId"];
const plan = () => scheduling().plan;
const planOperation = () => plan().operations[":operationId"];
const planOrder = () => plan().orders[":orderId"];
const staffing = () => scheduling().staffing;
const assignment = () => staffing()[":assignmentId"];

type Scheduling = ReturnType<typeof scheduling>;
type Plan = ReturnType<typeof plan>;

export type SchedulePlan = InferResponseType<Plan["$get"], 200>;
export type PlanWorkCenter = SchedulePlan["workCenters"][number];
export type PlanOrder = SchedulePlan["orders"][number];
export type PlanOperation = SchedulePlan["operations"][number];
export type PlanDelay = NonNullable<PlanOperation["delay"]>;
export type HoursSource = PlanWorkCenter["hoursFrom"];
export type StaleReason = NonNullable<PlanOrder["staleReason"]>;
export type Deadline = PlanOrder["deadline"];
export type PlanQuery = { siteId?: string; from: string; to: string };

export type OperationWhy = InferResponseType<
  ReturnType<typeof planOperation>["$get"],
  200
>;
export type WhatIf = InferResponseType<
  ReturnType<typeof planOrder>["what-if"]["$post"],
  200
>;
export type UpdatePlanOperation = {
  /** An instant; null gives it back to the plan. */
  needBy?: string | null;
  pinnedStart?: string | null;
};

export type Capacity = InferResponseType<Scheduling["capacity"]["$get"], 200>;
export type CapacityWorkCenter = Capacity["workCenters"][number];
export type CapacityCell = CapacityWorkCenter["cells"][number];

type Staffing = ReturnType<typeof staffing>;
export type StaffingBoard = InferResponseType<Staffing["$get"], 200>;
export type StaffingPerson = StaffingBoard["people"][number];
export type Assignment = StaffingBoard["assignments"][number];
export type StaffingWarning = Assignment["warnings"][number];
export type CreateAssignment = InferRequestType<Staffing["$post"]>["json"];
export type UpdateAssignment = InferRequestType<
  ReturnType<typeof assignment>["$patch"]
>["json"];
export type CopyStaffing = InferRequestType<Staffing["copy"]["$post"]>["json"];

export type FloorSchedule = InferResponseType<Scheduling["floor"]["$get"], 200>;
export type FloorScheduleCenter = FloorSchedule["workCenters"][number];
export type FloorPlannedCard = FloorScheduleCenter["next"][number];

async function json<T>(response: {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
}): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function getPlan(workspaceId: string, query: PlanQuery) {
  return json<SchedulePlan>(
    await plan().$get({ param: { workspaceId }, query }),
  );
}

export async function runPlan(workspaceId: string) {
  return json<unknown>(await plan().run.$post({ param: { workspaceId } }));
}

/** Gives every order its suggested place in the queue of its work center. */
export async function publishPlan(
  workspaceId: string,
  workCenterIds?: string[],
) {
  return json<{ workCenters: number; operations: number }>(
    await plan().publish.$post({
      param: { workspaceId },
      json: workCenterIds ? { workCenterIds } : {},
    }),
  );
}

export async function getOperationWhy(
  workspaceId: string,
  operationId: string,
) {
  return json<OperationWhy>(
    await planOperation().$get({ param: { workspaceId, operationId } }),
  );
}

export async function updatePlanOperation(
  workspaceId: string,
  operationId: string,
  input: UpdatePlanOperation,
) {
  return json<unknown>(
    await planOperation().$patch({
      param: { workspaceId, operationId },
      json: input,
    }),
  );
}

export async function updatePlanOrder(
  workspaceId: string,
  orderId: string,
  input: { deadline: Deadline },
) {
  return json<unknown>(
    await planOrder().$patch({ param: { workspaceId, orderId }, json: input }),
  );
}

export async function getWhatIf(workspaceId: string, orderId: string) {
  return json<WhatIf>(
    await planOrder()["what-if"].$post({ param: { workspaceId, orderId } }),
  );
}

export async function getCapacity(
  workspaceId: string,
  query: { siteId?: string; from: string; weeks: string },
) {
  return json<Capacity>(
    await scheduling().capacity.$get({ param: { workspaceId }, query }),
  );
}

export async function getStaffing(
  workspaceId: string,
  query: { siteId?: string; from: string; to: string },
) {
  return json<StaffingBoard>(
    await staffing().$get({ param: { workspaceId }, query }),
  );
}

export async function createAssignment(
  workspaceId: string,
  input: CreateAssignment,
) {
  return json<Assignment>(
    await staffing().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateAssignment(
  workspaceId: string,
  assignmentId: string,
  input: UpdateAssignment,
) {
  return json<Assignment>(
    await assignment().$patch({
      param: { workspaceId, assignmentId },
      json: input,
    }),
  );
}

export async function deleteAssignment(
  workspaceId: string,
  assignmentId: string,
) {
  const response = await assignment().$delete({
    param: { workspaceId, assignmentId },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function copyStaffing(workspaceId: string, input: CopyStaffing) {
  return json<{ created: number; skipped: number }>(
    await staffing().copy.$post({ param: { workspaceId }, json: input }),
  );
}

export async function getFloorSchedule(workspaceId: string) {
  return json<FloorSchedule>(
    await scheduling().floor.$get({ param: { workspaceId } }),
  );
}
