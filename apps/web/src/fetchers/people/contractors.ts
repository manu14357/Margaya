import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "./attendance";

// Contractors and partners who work on site, and the orders and jobs they
// are on.

const api = () => client.people[":workspaceId"];
const list = () => api().contractors;
const one = () => list()[":contractorId"];
const onTask = () => api().tasks[":taskId"].contractors;
type List = ReturnType<typeof list>;
type One = ReturnType<typeof one>;
type OnTask = ReturnType<typeof onTask>;

export type ContractorList = InferResponseType<List["$get"], 200>;
export type Contractor = ContractorList["contractors"][number];
export type ContractorKind = Contractor["kind"];
export type ContractorQuery = InferRequestType<List["$get"]>["query"];
export type ContractorDetail = InferResponseType<One["$get"], 200>;
export type ContractorInput = InferRequestType<List["$post"]>["json"];
export type ContractorChanges = InferRequestType<One["$patch"]>["json"];
export type ContractorSkillInput = InferRequestType<
  One["skills"]["$put"]
>["json"];
export type TaskContractorList = InferResponseType<OnTask["$get"], 200>;
export type TaskContractor = TaskContractorList["contractors"][number];
export type ContractorWarning = TaskContractor["warnings"][number];

export async function listContractors(
  workspaceId: string,
  query: ContractorQuery = {},
) {
  return json<ContractorList>(
    await list().$get({ param: { workspaceId }, query }),
  );
}

export async function getContractor(workspaceId: string, contractorId: string) {
  return json<ContractorDetail>(
    await one().$get({ param: { workspaceId, contractorId } }),
  );
}

export async function createContractor(
  workspaceId: string,
  input: ContractorInput,
) {
  return json<{ id: string }>(
    await list().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateContractor(
  workspaceId: string,
  contractorId: string,
  input: ContractorChanges,
) {
  return json<ContractorDetail>(
    await one().$patch({ param: { workspaceId, contractorId }, json: input }),
  );
}

export async function deleteContractor(
  workspaceId: string,
  contractorId: string,
) {
  return json(await one().$delete({ param: { workspaceId, contractorId } }));
}

export async function setContractorSkill(
  workspaceId: string,
  contractorId: string,
  input: ContractorSkillInput,
) {
  return json<ContractorDetail>(
    await one().skills.$put({
      param: { workspaceId, contractorId },
      json: input,
    }),
  );
}

export async function removeContractorSkill(
  workspaceId: string,
  contractorId: string,
  skillId: string,
) {
  return json(
    await one().skills[":skillId"].$delete({
      param: { workspaceId, contractorId, skillId },
    }),
  );
}

export async function listTaskContractors(workspaceId: string, taskId: string) {
  return json<TaskContractorList>(
    await onTask().$get({ param: { workspaceId, taskId } }),
  );
}

export async function addTaskContractor(
  workspaceId: string,
  taskId: string,
  contractorId: string,
) {
  return json<TaskContractorList>(
    await onTask().$post({
      param: { workspaceId, taskId },
      json: { contractorId },
    }),
  );
}

export async function removeTaskContractor(
  workspaceId: string,
  taskId: string,
  contractorId: string,
) {
  return json(
    await onTask()[":contractorId"].$delete({
      param: { workspaceId, taskId, contractorId },
    }),
  );
}
