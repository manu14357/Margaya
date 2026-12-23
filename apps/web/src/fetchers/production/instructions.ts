import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import type { SignatureInput } from "@/fetchers/signature/signature";
import { HttpError } from "@/lib/http-error";

// Work instructions: writing them, their versions, and following one for an
// operation or a task. Media are record files of the instruction; a photo
// answer is a record file of the run.

const api = () => client["work-instructions"][":workspaceId"];
const one = () => api().instructions[":instructionId"];
const version = () => one().versions[":versionId"];
const step = () => version().steps[":stepId"];
const run = () => api().runs[":runId"];
const operation = () => api().operations[":operationId"];
const task = () => api().tasks[":taskId"];

type Api = ReturnType<typeof api>;
type One = ReturnType<typeof one>;
type Version = ReturnType<typeof version>;
type Run = ReturnType<typeof run>;

export type InstructionListQuery = Omit<
  InferRequestType<Api["instructions"]["$get"]>["query"],
  "limit" | "cursor"
>;
export type InstructionList = InferResponseType<
  Api["instructions"]["$get"],
  200
>;
export type InstructionSummary = InstructionList["instructions"][number];
export type Instruction = InferResponseType<One["$get"], 200>;
export type InstructionInput = InferRequestType<
  Api["instructions"]["$post"]
>["json"];
export type InstructionVersion = InferResponseType<Version["$get"], 200>;
export type InstructionStep = InstructionVersion["steps"][number];
export type InstructionStepInput = InferRequestType<
  Version["steps"]["$post"]
>["json"];
export type InstructionComparison = InferResponseType<
  One["compare"]["$get"],
  200
>;
export type InstructionUse = InferResponseType<One["used-by"]["$get"], 200>;
export type InstructionRuns = InferResponseType<One["runs"]["$get"], 200>;
export type InstructionRunSummary = InstructionRuns["runs"][number];
export type InstructionRun = InferResponseType<Run["$get"], 200>;
export type InstructionRunStep = InstructionRun["steps"][number];
export type StepAnswerInput = InferRequestType<
  Run["steps"][":stepId"]["$post"]
>["json"];
export type AssignedInstruction = InferResponseType<
  ReturnType<typeof operation>["$get"],
  200
>;

export type InstructionRef = { workspaceId: string; instructionId: string };
export type VersionRef = InstructionRef & { versionId: string };
export type RunRef = { workspaceId: string; runId: string };

async function checked(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response;
}

const json = async <Result>(response: Response) =>
  (await (await checked(response)).json()) as Result;

export const listInstructions = async (
  workspaceId: string,
  query: InstructionListQuery,
  cursor?: string,
) =>
  json<InstructionList>(
    await api().instructions.$get({
      param: { workspaceId },
      query: { ...query, ...(cursor ? { cursor } : {}) },
    }),
  );

export const getInstruction = async (param: InstructionRef) =>
  json<Instruction>(await one().$get({ param }));

export const createInstruction = async (
  workspaceId: string,
  input: InstructionInput,
) =>
  json<Instruction>(
    await api().instructions.$post({ param: { workspaceId }, json: input }),
  );

export const updateInstruction = async (
  param: InstructionRef,
  input: Partial<InstructionInput>,
) => json<Instruction>(await one().$patch({ param, json: input }));

export async function deleteInstruction(param: InstructionRef) {
  await checked(await one().$delete({ param }));
}

export const archiveInstruction = async (param: InstructionRef) =>
  json<Instruction>(await one().archive.$post({ param }));

export const restoreInstruction = async (param: InstructionRef) =>
  json<Instruction>(await one().restore.$post({ param }));

export const duplicateInstruction = async (param: InstructionRef) =>
  json<Instruction>(await one().duplicate.$post({ param, json: {} }));

export type InstructionStepModel = NonNullable<InstructionStep["model"]>;
export type InstructionStepModelInput = NonNullable<
  InstructionStepInput["model"]
>;

/** The instruction's own copy of a 3D file of its item. */
export const copyItemModel = async (param: InstructionRef, fileId: string) =>
  json<InferResponseType<One["item-model"]["$post"], 201>>(
    await one()["item-model"].$post({ param, json: { fileId } }),
  );

export const compareVersions = async (
  param: InstructionRef,
  query: { from: string; to: string },
) => json<InstructionComparison>(await one().compare.$get({ param, query }));

export const getInstructionUse = async (param: InstructionRef) =>
  json<InstructionUse>(await one()["used-by"].$get({ param }));

export const listInstructionRuns = async (param: InstructionRef) =>
  json<InstructionRuns>(await one().runs.$get({ param, query: {} }));

export const createVersion = async (
  param: InstructionRef,
  fromVersionId?: string,
) =>
  json<InstructionVersion>(
    await one().versions.$post({
      param,
      json: fromVersionId ? { fromVersionId } : {},
    }),
  );

export const getVersion = async (param: VersionRef) =>
  json<InstructionVersion>(await version().$get({ param }));

export async function deleteVersion(param: VersionRef) {
  await checked(await version().$delete({ param }));
}

export const publishVersion = async (
  param: VersionRef,
  note: string | null,
  // When the workspace asks for a signature on work instructions.
  signature?: SignatureInput,
) =>
  json<Instruction>(
    await version().publish.$post({ param, json: { note, signature } }),
  );

export const addStep = async (param: VersionRef, input: InstructionStepInput) =>
  json<InstructionVersion>(await version().steps.$post({ param, json: input }));

export const updateStep = async (
  param: VersionRef,
  stepId: string,
  input: Partial<InstructionStepInput>,
) =>
  json<InstructionVersion>(
    await step().$patch({ param: { ...param, stepId }, json: input }),
  );

export const deleteStep = async (param: VersionRef, stepId: string) =>
  json<InstructionVersion>(
    await step().$delete({ param: { ...param, stepId } }),
  );

export const orderSteps = async (param: VersionRef, stepIds: string[]) =>
  json<InstructionVersion>(
    await version().steps.order.$post({ param, json: { stepIds } }),
  );

// --- following one ----------------------------------------------------------

export type RunTarget =
  | { type: "operation"; id: string }
  | { type: "task"; id: string };

export const getAssignedInstruction = async (
  workspaceId: string,
  target: RunTarget,
) =>
  json<AssignedInstruction>(
    target.type === "operation"
      ? await operation().$get({
          param: { workspaceId, operationId: target.id },
        })
      : await task().$get({ param: { workspaceId, taskId: target.id } }),
  );

/** Starts a run, or answers the one that is open already. */
export const startRun = async (
  workspaceId: string,
  target: RunTarget,
  lotId?: string | null,
) =>
  json<InstructionRun>(
    target.type === "operation"
      ? await operation().runs.$post({
          param: { workspaceId, operationId: target.id },
          json: lotId ? { lotId } : {},
        })
      : await task().runs.$post({ param: { workspaceId, taskId: target.id } }),
  );

export const linkTaskInstruction = async (
  workspaceId: string,
  taskId: string,
  input: { instructionId: string; required: boolean },
) =>
  json<AssignedInstruction>(
    await task().$put({ param: { workspaceId, taskId }, json: input }),
  );

export async function unlinkTaskInstruction(
  workspaceId: string,
  taskId: string,
) {
  await checked(await task().$delete({ param: { workspaceId, taskId } }));
}

export const getRun = async (param: RunRef) =>
  json<InstructionRun>(await run().$get({ param }));

export const answerStep = async (
  param: RunRef,
  stepId: string,
  input: StepAnswerInput,
) =>
  json<InstructionRun>(
    await run().steps[":stepId"].$post({
      param: { ...param, stepId },
      json: input,
    }),
  );

export const finishRun = async (
  param: RunRef,
  input: { overrideReason: string | null; occurredAt?: string },
) =>
  json<InstructionRun>(
    await run().finish.$post({
      param,
      json: {
        ...(input.overrideReason && { overrideReason: input.overrideReason }),
        ...(input.occurredAt && { occurredAt: input.occurredAt }),
      },
    }),
  );

export async function discardRun(param: RunRef) {
  await checked(await run().$delete({ param }));
}
