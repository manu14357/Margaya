import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import type { RecordImportReport } from "@/components/record-import/record-import-dialog";
import { csv } from "@/fetchers/lots/lots";
import { json } from "./attendance";

// Skills, who has them and which work asks for them.

const api = () => client.people[":workspaceId"];
const skills = () => api().skills;
const one = () => skills()[":skillId"];
const operation = () => api().operations[":operationId"];
type Skills = ReturnType<typeof skills>;
type One = ReturnType<typeof one>;
type Operation = ReturnType<typeof operation>;

export type SkillList = InferResponseType<Skills["$get"], 200>;
export type Skill = SkillList["skills"][number];
export type SkillDetail = InferResponseType<One["$get"], 200>;
export type SkillRequirement = SkillDetail["requirements"][number];
export type SkillInput = InferRequestType<Skills["$post"]>["json"];
export type RequirementInput = InferRequestType<
  One["requirements"]["$put"]
>["json"];
export type HeldSkill = InferResponseType<
  One["people"]["$get"],
  200
>["held"][number];
export type SkillState = HeldSkill["state"];
export type GiveSkillInput = InferRequestType<One["people"]["$post"]>["json"];
export type SkillMatrix = InferResponseType<Skills["matrix"]["$get"], 200>;
export type MatrixQuery = InferRequestType<Skills["matrix"]["$get"]>["query"];
export type OperationSkills = InferResponseType<
  Operation["skills"]["$get"],
  200
>;

export async function listSkills(workspaceId: string) {
  return json<SkillList>(await skills().$get({ param: { workspaceId } }));
}

export async function getSkill(workspaceId: string, skillId: string) {
  return json<SkillDetail>(
    await one().$get({ param: { workspaceId, skillId } }),
  );
}

export async function createSkill(workspaceId: string, input: SkillInput) {
  return json<{ id: string }>(
    await skills().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateSkill(
  workspaceId: string,
  skillId: string,
  input: Partial<SkillInput>,
) {
  return json<SkillDetail>(
    await one().$patch({ param: { workspaceId, skillId }, json: input }),
  );
}

export async function deleteSkill(workspaceId: string, skillId: string) {
  return json(await one().$delete({ param: { workspaceId, skillId } }));
}

export async function setRequirement(
  workspaceId: string,
  skillId: string,
  input: RequirementInput,
) {
  return json<SkillDetail>(
    await one().requirements.$put({
      param: { workspaceId, skillId },
      json: input,
    }),
  );
}

export async function removeRequirement(
  workspaceId: string,
  skillId: string,
  requirementId: string,
) {
  return json(
    await one().requirements[":requirementId"].$delete({
      param: { workspaceId, skillId, requirementId },
    }),
  );
}

async function held(response: Response) {
  return (await json<{ held: HeldSkill[] }>(response)).held;
}

export async function getSkillPeople(workspaceId: string, skillId: string) {
  return held(await one().people.$get({ param: { workspaceId, skillId } }));
}

export async function getPersonSkills(workspaceId: string, userId: string) {
  return held(
    await api().people[":userId"].skills.$get({
      param: { workspaceId, userId },
    }),
  );
}

export async function getExpiringSkills(workspaceId: string) {
  return held(await skills().expiring.$get({ param: { workspaceId } }));
}

export async function giveSkill(
  workspaceId: string,
  skillId: string,
  input: GiveSkillInput,
) {
  return json<{ given: number; renewed: number }>(
    await one().people.$post({ param: { workspaceId, skillId }, json: input }),
  );
}

export async function takeSkill(
  workspaceId: string,
  skillId: string,
  userId: string,
) {
  return json(
    await one().people[":userId"].$delete({
      param: { workspaceId, skillId, userId },
    }),
  );
}

export async function getSkillMatrix(workspaceId: string, query: MatrixQuery) {
  return json<SkillMatrix>(
    await skills().matrix.$get({ param: { workspaceId }, query }),
  );
}

export async function exportSkills(workspaceId: string) {
  return csv(await skills().export.$get({ param: { workspaceId } }));
}

export async function importSkills(
  workspaceId: string,
  input: { csv: string; dryRun: boolean },
) {
  return json<RecordImportReport>(
    await skills().import.$post({ param: { workspaceId }, json: input }),
  );
}

export async function getOperationSkills(
  workspaceId: string,
  operationId: string,
) {
  return json<OperationSkills>(
    await operation().skills.$get({ param: { workspaceId, operationId } }),
  );
}

export async function grantSkillPass(
  workspaceId: string,
  operationId: string,
  input: { userId: string; reason: string },
) {
  return json<OperationSkills>(
    await operation()["skill-passes"].$post({
      param: { workspaceId, operationId },
      json: input,
    }),
  );
}

export async function removeSkillPass(
  workspaceId: string,
  operationId: string,
  userId: string,
) {
  return json(
    await operation()["skill-passes"][":userId"].$delete({
      param: { workspaceId, operationId, userId },
    }),
  );
}
