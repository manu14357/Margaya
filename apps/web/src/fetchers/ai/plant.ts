import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { ok } from "./ai";

// AI help on the shop floor's records: work instructions, quality issues,
// risks and plans, charts and maintenance. Every answer is a proposal or an
// explanation; what a person keeps goes through the app's own requests.

const plant = () => client["ai-plant"];
const workspace = () => plant()[":workspaceId"];
const version = () =>
  workspace().instructions[":instructionId"].versions[":versionId"];
const issue = () => plant().issue[":issueId"];

type Workspace = ReturnType<typeof workspace>;
type Version = ReturnType<typeof version>;
type Issue = ReturnType<typeof issue>;
type Plant = ReturnType<typeof plant>;

export type PlantLocale = InferRequestType<
  Workspace["oee"]["$post"]
>["json"]["locale"];
export type InstructionDraftInput = InferRequestType<
  Workspace["instruction-draft"]["$post"]
>["json"];
export type InstructionDraft = InferResponseType<
  Workspace["instruction-draft"]["$post"],
  200
>;
export type DraftedStep = InstructionDraft["steps"][number];
export type PlainSteps = InferResponseType<
  Version["plain-language"]["$post"],
  200
>;
export type InstructionTranslation = InferResponseType<
  Version["translation"]["$post"],
  200
>;
export type HandoverShifts = InferResponseType<
  Workspace["shift-handover"]["shifts"]["$get"],
  200
>;
export type ShiftHandover = InferResponseType<
  Workspace["shift-handover"]["$post"],
  200
>;
export type PlantFact = ShiftHandover["facts"][number];
export type PlantExplanation = ShiftHandover["explanation"];
export type SimilarCases = InferResponseType<Issue["similar"]["$post"], 200>;
export type Investigation = InferResponseType<
  Issue["investigate"]["$post"],
  200
>;
export type ReportDraft = InferResponseType<Issue["report"]["$post"], 200>;
export type FmeaProposal = InferResponseType<
  Plant["fmea"][":fmeaId"]["rows"]["$post"],
  200
>["rows"][number];
export type CharacteristicProposal = InferResponseType<
  Plant["inspection-plan"][":planId"]["characteristics"]["$post"],
  200
>["characteristics"][number];
export type LikelyCauses = InferResponseType<
  Plant["maintenance-order"][":id"]["causes"]["$post"],
  200
>;
export type ChecklistDraft = InferResponseType<
  Plant["maintenance-order"][":id"]["checklist"]["$post"],
  200
>;
export type Confidence = DraftedStep["confidence"];

type VersionRef = {
  workspaceId: string;
  instructionId: string;
  versionId: string;
};
type SpcInput = InferRequestType<Workspace["spc"]["$post"]>["json"];
type OeeInput = InferRequestType<Workspace["oee"]["$post"]>["json"];
type HandoverInput = InferRequestType<
  Workspace["shift-handover"]["$post"]
>["json"];

export const draftInstruction = async (
  workspaceId: string,
  json: InstructionDraftInput,
) =>
  ok(
    await workspace()["instruction-draft"].$post({
      param: { workspaceId },
      json,
    }),
  );

export const rewritePlainly = async (param: VersionRef) =>
  ok(await version()["plain-language"].$post({ param }));

export const translateInstruction = async (
  param: VersionRef,
  targetLocale: string,
) => ok(await version().translation.$post({ param, json: { targetLocale } }));

export const listHandoverShifts = async (workspaceId: string) =>
  ok(
    await workspace()["shift-handover"].shifts.$get({ param: { workspaceId } }),
  );

export const summarizeShift = async (
  workspaceId: string,
  json: HandoverInput,
  signal?: AbortSignal,
) =>
  ok(
    await workspace()["shift-handover"].$post(
      { param: { workspaceId }, json },
      { init: { signal } },
    ),
  );

export const explainChart = async (
  workspaceId: string,
  json: SpcInput,
  signal?: AbortSignal,
) =>
  ok(
    await workspace().spc.$post(
      { param: { workspaceId }, json },
      { init: { signal } },
    ),
  );

export const explainOee = async (
  workspaceId: string,
  json: OeeInput,
  signal?: AbortSignal,
) =>
  ok(
    await workspace().oee.$post(
      { param: { workspaceId }, json },
      { init: { signal } },
    ),
  );

export const findSimilarCases = async (issueId: string) =>
  ok(await issue().similar.$post({ param: { issueId } }));

export const investigateIssue = async (issueId: string, locale: PlantLocale) =>
  ok(await issue().investigate.$post({ param: { issueId }, json: { locale } }));

export const draftIssueReport = async (issueId: string, locale: PlantLocale) =>
  ok(await issue().report.$post({ param: { issueId }, json: { locale } }));

export const proposeFmeaRows = async (fmeaId: string, locale: PlantLocale) =>
  ok(
    await plant().fmea[":fmeaId"].rows.$post({
      param: { fmeaId },
      json: { locale },
    }),
  );

export const proposeCharacteristics = async (
  planId: string,
  json: { current: string[]; locale: PlantLocale },
) =>
  ok(
    await plant()["inspection-plan"][":planId"].characteristics.$post({
      param: { planId },
      json,
    }),
  );

export const findLikelyCauses = async (id: string, locale: PlantLocale) =>
  ok(
    await plant()["maintenance-order"][":id"].causes.$post({
      param: { id },
      json: { locale },
    }),
  );

export const draftMaintenanceChecklist = async (
  owner: { kind: "order" | "plan"; id: string },
  locale: PlantLocale,
) => {
  const request = { param: { id: owner.id }, json: { locale } };
  return ok(
    owner.kind === "order"
      ? await plant()["maintenance-order"][":id"].checklist.$post(request)
      : await plant()["maintenance-plan"][":id"].checklist.$post(request),
  );
};

export const describeMachineLife = async (
  id: string,
  locale: PlantLocale,
  signal?: AbortSignal,
) =>
  ok(
    await plant()["work-center"][":id"].life.$post(
      { param: { id }, json: { locale } },
      { init: { signal } },
    ),
  );
