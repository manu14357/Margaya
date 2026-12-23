import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Machines that send signals: what they do now and did, their keys (shown
// once) and the running time no operation could take.

const base = () => client["machine-signals"][":workspaceId"];
type Base = ReturnType<typeof base>;
type Source = Base["sources"][":sourceId"];
type Time = Base["time"][":timeId"];

export type MachineList = InferResponseType<Base["machines"]["$get"], 200>;
export type Machine = MachineList["items"][number];
export type MachineState = Machine["state"];
export type MachineHistory = InferResponseType<
  Base["machines"][":workCenterId"]["history"]["$get"],
  200
>;
export type MachineKey = InferResponseType<Base["sources"]["$post"], 200>;
export type CreateMachineInput = InferRequestType<
  Base["sources"]["$post"]
>["json"];
export type UpdateMachineInput = InferRequestType<Source["$patch"]>["json"];
export type MachineTimeList = InferResponseType<Base["time"]["$get"], 200>;
export type MachineTime = MachineTimeList["items"][number];
export type MachineTimeOperation = InferResponseType<
  Time["operations"]["$get"],
  200
>["operations"][number];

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

export async function listMachines(workspaceId: string) {
  return json<MachineList>(
    await base().machines.$get({ param: { workspaceId } }),
  );
}

export async function getMachineHistory(
  workspaceId: string,
  workCenterId: string,
  days: number,
) {
  return json<MachineHistory>(
    await base().machines[":workCenterId"].history.$get({
      param: { workspaceId, workCenterId },
      query: { days: String(days) },
    }),
  );
}

export async function createMachine(
  workspaceId: string,
  input: CreateMachineInput,
) {
  return json<MachineKey>(
    await base().sources.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateMachine(
  workspaceId: string,
  sourceId: string,
  input: UpdateMachineInput,
) {
  return json<Machine>(
    await base().sources[":sourceId"].$patch({
      param: { workspaceId, sourceId },
      json: input,
    }),
  );
}

export async function replaceMachineKey(workspaceId: string, sourceId: string) {
  return json<MachineKey>(
    await base().sources[":sourceId"].key.$post({
      param: { workspaceId, sourceId },
    }),
  );
}

export async function deleteMachine(workspaceId: string, sourceId: string) {
  return json<{ id: string }>(
    await base().sources[":sourceId"].$delete({
      param: { workspaceId, sourceId },
    }),
  );
}

export async function listMachineTime(
  workspaceId: string,
  status: "open" | "decided",
) {
  return json<MachineTimeList>(
    await base().time.$get({ param: { workspaceId }, query: { status } }),
  );
}

export async function listMachineTimeOperations(
  workspaceId: string,
  timeId: string,
  q: string,
) {
  return json<{ operations: MachineTimeOperation[] }>(
    await base().time[":timeId"].operations.$get({
      param: { workspaceId, timeId },
      query: q ? { q } : {},
    }),
  );
}

export async function assignMachineTime(
  workspaceId: string,
  timeId: string,
  operationId: string,
) {
  return json(
    await base().time[":timeId"].assign.$post({
      param: { workspaceId, timeId },
      json: { operationId },
    }),
  );
}

export async function dismissMachineTime(
  workspaceId: string,
  timeId: string,
  reason: string,
) {
  return json(
    await base().time[":timeId"].dismiss.$post({
      param: { workspaceId, timeId },
      json: { reason },
    }),
  );
}

export async function reopenMachineTime(workspaceId: string, timeId: string) {
  return json(
    await base().time[":timeId"].reopen.$post({
      param: { workspaceId, timeId },
    }),
  );
}
