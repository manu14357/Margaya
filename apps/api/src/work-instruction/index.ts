import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { apiRouter, type BaseVariables } from "../openapi";
import { WORK_INSTRUCTION_RECORD_TYPE } from "../production/types";
import { requestHiddenProjectIds } from "../project/visibility";
import { memberRole, toRecordFile } from "../record-file/service";
import { checkSignature, saveSignature } from "../signature/service";
import { normalizeApiServerUrl } from "../utils/openapi-spec";
import {
  hasWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import {
  compareVersions,
  instructionDetail,
  instructionUse,
  listInstructions,
} from "./instructions";
import {
  createInstruction,
  createVersion,
  deleteInstruction,
  discardDraft,
  duplicateInstruction,
  publishVersion,
  setArchived,
  updateInstruction,
} from "./lifecycle";
import "./records";
import { useItemModel } from "./item-model";
import * as routes from "./routes";
import {
  answerStep,
  discardRun,
  finishRun,
  listRuns,
  type RunTarget,
  type RunViewer,
  runDetail,
  startRun,
  targetState,
} from "./runs";
import { addStep, deleteStep, orderSteps, updateStep } from "./steps";
import { linkTask, type TaskLinkRef, unlinkTask } from "./tasks";
import { VERSION_NOT_FOUND } from "./types";
import { loadInstruction, loadSteps, loadVersion, stepViews } from "./versions";

// Work instructions, mounted at /work-instructions (tag "Work
// instructions"). Every route needs the Production app on.
//
// Reading needs work_instruction:read, writing them work_instruction:manage
// and going through one work_instruction:run. Only people who write them see
// what a draft says. A run belongs to the project of its task (the work
// order's task, for an operation): someone who can't see that project gets
// the 404 of a missing run. Photos go through the shared record files:
// record type work_instruction for steps, work_instruction_run for answers.

type Variables = BaseVariables & { workspaceId: string };

const reader = async (c: Context, workspaceId: string) => ({
  role: await memberRole(c.get("userId"), workspaceId),
  apiBaseUrl: normalizeApiServerUrl(
    process.env.MARGAYA_API_URL || new URL(c.req.url).origin,
  ),
});

async function runViewer(c: Context, workspaceId: string): Promise<RunViewer> {
  const can = await workspacePermissionChecker(c);
  return {
    ...(await reader(c, workspaceId)),
    userId: c.get("userId"),
    rights: {
      run: can({ work_instruction: ["run"] }),
      manage: can({ work_instruction: ["manage"] }),
      override: can({ work_order: ["supervise"] }),
    },
  };
}

/** Drafts read as missing to people who don't write instructions. */
async function assertMayRead(c: Context, versions: { status: string }[]) {
  if (!versions.some((version) => version.status === "draft")) return;
  if (await hasWorkspacePermission(c, { work_instruction: ["manage"] })) return;
  throw new HTTPException(404, { message: VERSION_NOT_FOUND });
}

async function versionDetail(
  c: Context,
  ref: { workspaceId: string; instructionId: string; versionId: string },
) {
  const instruction = await loadInstruction(
    db,
    ref.workspaceId,
    ref.instructionId,
  );
  const version = await loadVersion(db, instruction, ref.versionId);
  await assertMayRead(c, [version]);
  return {
    id: version.id,
    instructionId: instruction.id,
    version: version.version,
    status: version.status,
    note: version.note,
    publishedAt: version.publishedAt,
    steps: await stepViews(
      db,
      instruction,
      await loadSteps(db, version.id),
      await reader(c, ref.workspaceId),
    ),
  };
}

const currentRun = async (c: Context, workspaceId: string, runId: string) =>
  runDetail(workspaceId, runId, await runViewer(c, workspaceId));

async function start(
  c: Context,
  workspaceId: string,
  target: RunTarget,
  lotId?: string | null,
) {
  const userId = c.get("userId") as string;
  const run = await startRun({ workspaceId, userId, target, lotId });
  return currentRun(c, workspaceId, run.id);
}

const linkRef = async (
  c: Context,
  ref: { workspaceId: string; taskId: string },
): Promise<TaskLinkRef> => ({
  ...ref,
  projectId: c.get("projectId"),
  userId: c.get("userId"),
  mayOverride: await hasWorkspacePermission(c, { work_order: ["update"] }),
});

const workInstruction = apiRouter<Variables>()
  .openapi(routes.listInstructionsRoute, async (c) =>
    c.json(
      await listInstructions(
        c.req.valid("param").workspaceId,
        c.req.valid("query"),
      ),
      200,
    ),
  )
  .openapi(routes.createInstructionRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { id } = await createInstruction({
      ...c.req.valid("json"),
      workspaceId,
      userId: c.get("userId"),
    });
    return c.json(await instructionDetail(workspaceId, id), 201);
  })
  .openapi(routes.getInstructionRoute, async (c) => {
    const { workspaceId, instructionId } = c.req.valid("param");
    return c.json(await instructionDetail(workspaceId, instructionId), 200);
  })
  .openapi(routes.updateInstructionRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    await updateInstruction(ref, c.req.valid("json"));
    return c.json(
      await instructionDetail(ref.workspaceId, ref.instructionId),
      200,
    );
  })
  .openapi(routes.deleteInstructionRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    await deleteInstruction(ref);
    return c.json({ id: ref.instructionId }, 200);
  })
  .openapi(routes.archiveInstructionRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    await setArchived(ref, true);
    return c.json(
      await instructionDetail(ref.workspaceId, ref.instructionId),
      200,
    );
  })
  .openapi(routes.restoreInstructionRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    await setArchived(ref, false);
    return c.json(
      await instructionDetail(ref.workspaceId, ref.instructionId),
      200,
    );
  })
  .openapi(routes.duplicateInstructionRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    const { id } = await duplicateInstruction(ref, c.req.valid("json"));
    return c.json(await instructionDetail(ref.workspaceId, id), 201);
  })
  .openapi(routes.useItemModelRoute, async (c) => {
    const ref = c.req.valid("param");
    const row = await useItemModel(c, ref, c.req.valid("json").fileId);
    const { apiBaseUrl } = await reader(c, ref.workspaceId);
    return c.json(toRecordFile(row, apiBaseUrl, true), 201);
  })
  .openapi(routes.compareVersionsRoute, async (c) => {
    const { workspaceId, instructionId } = c.req.valid("param");
    const result = await compareVersions(
      workspaceId,
      instructionId,
      c.req.valid("query"),
    );
    await assertMayRead(c, [result.from, result.to]);
    return c.json(result, 200);
  })
  .openapi(routes.instructionUseRoute, async (c) => {
    const { workspaceId, instructionId } = c.req.valid("param");
    return c.json(
      await instructionUse(
        workspaceId,
        instructionId,
        await requestHiddenProjectIds(c),
      ),
      200,
    );
  })
  .openapi(routes.listRunsRoute, async (c) => {
    const { workspaceId, instructionId } = c.req.valid("param");
    await loadInstruction(db, workspaceId, instructionId);
    return c.json(
      await listRuns(
        workspaceId,
        instructionId,
        await requestHiddenProjectIds(c),
        c.req.valid("query").limit,
      ),
      200,
    );
  })
  .openapi(routes.createVersionRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    const { versionId } = await createVersion(ref, c.req.valid("json"));
    return c.json(await versionDetail(c, { ...ref, versionId }), 201);
  })
  .openapi(routes.getVersionRoute, async (c) =>
    c.json(await versionDetail(c, c.req.valid("param")), 200),
  )
  .openapi(routes.discardDraftRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    await discardDraft(ref);
    return c.json({ id: ref.versionId }, 200);
  })
  .openapi(routes.publishVersionRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    const { signature: signatureBody, ...body } = c.req.valid("json");
    // Verified first, so a refusal changes nothing; stored in the publish's
    // transaction with a hash of the steps it published.
    const signed = {
      instructionId: ref.instructionId,
      versionId: ref.versionId,
    };
    const signature = await checkSignature(c, {
      workspaceId: ref.workspaceId,
      kind: "work_instruction",
      recordType: WORK_INSTRUCTION_RECORD_TYPE,
      recordId: ref.instructionId,
      content: signed,
      signature: signatureBody,
      meanings: ["approved", "released"],
    });
    await publishVersion(
      ref,
      body,
      signature
        ? (tx, steps) => saveSignature(signature, tx, { ...signed, steps })
        : undefined,
    );
    return c.json(
      await instructionDetail(ref.workspaceId, ref.instructionId),
      200,
    );
  })
  .openapi(routes.addStepRoute, async (c) => {
    const ref = c.req.valid("param");
    await addStep(ref, c.req.valid("json"));
    return c.json(await versionDetail(c, ref), 201);
  })
  .openapi(routes.orderStepsRoute, async (c) => {
    const ref = c.req.valid("param");
    await orderSteps(ref, c.req.valid("json").stepIds);
    return c.json(await versionDetail(c, ref), 200);
  })
  .openapi(routes.updateStepRoute, async (c) => {
    const ref = c.req.valid("param");
    await updateStep(ref, c.req.valid("json"));
    return c.json(await versionDetail(c, ref), 200);
  })
  .openapi(routes.deleteStepRoute, async (c) => {
    const ref = c.req.valid("param");
    await deleteStep(ref);
    return c.json(await versionDetail(c, ref), 200);
  })
  .openapi(routes.operationInstructionRoute, async (c) => {
    const { workspaceId, operationId: id } = c.req.valid("param");
    return c.json(
      await targetState(workspaceId, { type: "operation", id }),
      200,
    );
  })
  .openapi(routes.startOperationRunRoute, async (c) => {
    const { workspaceId, operationId: id } = c.req.valid("param");
    const { lotId } = c.req.valid("json");
    return c.json(
      await start(c, workspaceId, { type: "operation", id }, lotId),
      200,
    );
  })
  .openapi(routes.taskInstructionRoute, async (c) => {
    const { workspaceId, taskId: id } = c.req.valid("param");
    return c.json(await targetState(workspaceId, { type: "task", id }), 200);
  })
  .openapi(routes.linkTaskRoute, async (c) => {
    const ref = c.req.valid("param");
    await linkTask(await linkRef(c, ref), c.req.valid("json"));
    return c.json(
      await targetState(ref.workspaceId, { type: "task", id: ref.taskId }),
      200,
    );
  })
  .openapi(routes.unlinkTaskRoute, async (c) => {
    const ref = c.req.valid("param");
    await unlinkTask(await linkRef(c, ref));
    return c.json(
      await targetState(ref.workspaceId, { type: "task", id: ref.taskId }),
      200,
    );
  })
  .openapi(routes.startTaskRunRoute, async (c) => {
    const { workspaceId, taskId: id } = c.req.valid("param");
    return c.json(await start(c, workspaceId, { type: "task", id }), 200);
  })
  .openapi(routes.getRunRoute, async (c) => {
    const { workspaceId, runId } = c.req.valid("param");
    return c.json(await currentRun(c, workspaceId, runId), 200);
  })
  .openapi(routes.discardRunRoute, async (c) => {
    const { workspaceId, runId } = c.req.valid("param");
    const viewer = await runViewer(c, workspaceId);
    await discardRun({ workspaceId, runId, viewer });
    return c.json({ id: runId }, 200);
  })
  .openapi(routes.answerStepRoute, async (c) => {
    const { workspaceId, runId, stepId } = c.req.valid("param");
    const { value, fileId, note, idempotencyKey, occurredAt } =
      c.req.valid("json");
    await answerStep({
      workspaceId,
      userId: c.get("userId"),
      runId,
      stepId,
      answer: { value, fileId },
      note,
      idempotencyKey,
      occurredAt,
    });
    return c.json(await currentRun(c, workspaceId, runId), 200);
  })
  .openapi(routes.finishRunRoute, async (c) => {
    const { workspaceId, runId } = c.req.valid("param");
    const { overrideReason, occurredAt } = c.req.valid("json");
    await finishRun({
      workspaceId,
      userId: c.get("userId"),
      runId,
      overrideReason,
      occurredAt,
      mayOverride: await hasWorkspacePermission(c, {
        work_order: ["supervise"],
      }),
    });
    return c.json(await currentRun(c, workspaceId, runId), 200);
  });

export default workInstruction;
