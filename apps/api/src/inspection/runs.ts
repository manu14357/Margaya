import { and, desc, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { checkRunAsset } from "../asset-register/links";
import db from "../database";
import {
  inspectionAmendmentTable,
  inspectionAnswerTable,
  inspectionChecklistTable,
  inspectionRunTable,
  projectTable,
  taskTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { checkGaugeUse } from "../quality/gauge-use";
import { assertTaskUnlocked } from "../task-approval/guards";
import { CHECKLIST_NOT_FOUND, RUN_NOT_FOUND } from "./access";
import {
  type AnswerInput,
  assertTaskPhotos,
  EMPTY_ANSWER,
  mergeAnswer,
  sameAnswer,
} from "./answers";
import { createFollowUp, type TaskCreateProbe } from "./follow-up";
import {
  answerMap,
  type Caller,
  currentVersion,
  loadAnswers,
  loadRun,
  runDetail,
  runSections,
  selectRunSummaries,
  type Transaction,
  toRunSummary,
} from "./queries";
import { completionBlockers, scoreRun } from "./scoring";
import type {
  InspectionAnswerValues,
  InspectionItem,
  InspectionOutcome,
  InspectionSection,
} from "./types";

/** The gauge columns of an answer (Quality app); undefined leaves them. */
type GaugeValues = { gaugeId: string | null; gaugeStatus: string | null };

/**
 * The gauge to keep on a number answer: checked against its calibration
 * when set (quality/gauge-use.ts), cleared with null, unchanged when left
 * out. Only number items are measured.
 */
async function gaugeValuesFor(
  item: InspectionItem,
  workspaceId: string,
  gaugeId: string | null | undefined,
  acknowledged: readonly string[] | undefined,
): Promise<GaugeValues | undefined> {
  if (gaugeId === undefined) return undefined;
  if (gaugeId === null) return { gaugeId: null, gaugeStatus: null };
  if (item.kind !== "number") {
    throw new HTTPException(400, {
      message: `gaugeId does not apply to a ${item.kind} item`,
    });
  }
  const status = await checkGaugeUse({ workspaceId, gaugeId, acknowledged });
  return { gaugeId, gaugeStatus: status };
}

/**
 * inspection.failed: a run completed (or was amended) with outcome fail.
 * Feeds the inspection_failed automation trigger, webhooks and the audit
 * log; carries ids and counts only.
 */
function publishFailed(
  run: {
    id: string;
    projectId: string;
    taskId: string;
    workspaceId: string;
    checklistId: string;
  },
  checklistName: string,
  result: {
    score: number | null;
    failedCount: number;
    criticalFailed: boolean;
  },
  userId: string,
  amended = false,
) {
  return publishEvent("inspection.failed", {
    workspaceId: run.workspaceId,
    projectId: run.projectId,
    taskId: run.taskId,
    runId: run.id,
    checklistId: run.checklistId,
    checklistName,
    outcome: "fail",
    score: result.score,
    failedCount: result.failedCount,
    criticalFailed: result.criticalFailed,
    amended,
    userId,
  });
}

function turnedToFail(
  before: InspectionOutcome | null,
  after: InspectionOutcome,
): boolean {
  return after === "fail" && before !== "fail";
}

const NOT_PERFORMER =
  "Only the person performing this inspection can record its answers";

function itemOf(sections: readonly InspectionSection[], itemId: string) {
  const item = sections
    .flatMap((section) => section.items)
    .find((entry) => entry.id === itemId);
  if (!item) throw new HTTPException(404, { message: "Item not found" });
  return item;
}

async function taskOf(taskId: string) {
  const [task] = await db
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(and(eq(taskTable.id, taskId), isNull(taskTable.deletedAt)))
    .limit(1);
  if (!task) throw new HTTPException(404, { message: "Task not found" });
  return task;
}

/** A live checklist of the task's project; 404 otherwise, 409 if archived. */
async function checklistForTask(checklistId: string, projectId: string) {
  const [checklist] = await db
    .select()
    .from(inspectionChecklistTable)
    .where(eq(inspectionChecklistTable.id, checklistId))
    .limit(1);
  if (!checklist || checklist.projectId !== projectId) {
    throw new HTTPException(404, { message: CHECKLIST_NOT_FOUND });
  }
  if (checklist.archivedAt) {
    throw new HTTPException(409, { message: "The checklist is archived" });
  }
  return checklist;
}

function changed(
  run: { projectId: string; taskId: string; id: string },
  userId: string,
) {
  return publishEvent("inspection.changed", {
    projectId: run.projectId,
    taskId: run.taskId,
    runId: run.id,
    userId,
  });
}

/** The task's runs, newest first. */
export async function listTaskRuns(
  taskId: string,
  access: { assets: boolean },
) {
  const rows = await selectRunSummaries(
    eq(inspectionRunTable.taskId, taskId),
  ).orderBy(desc(inspectionRunTable.createdAt), desc(inspectionRunTable.id));
  return rows.map((row) => toRunSummary(row, access));
}

async function assertOperationOfTask(operationId: string, taskId: string) {
  const [operation] = await db
    .select({ id: workOrderOperationTable.id })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .where(
      and(
        eq(workOrderOperationTable.id, operationId),
        eq(workOrderTable.taskId, taskId),
      ),
    )
    .limit(1);
  if (!operation) {
    throw new HTTPException(400, {
      message: "operationId: not an operation of this task's work order",
    });
  }
}

export async function createRun({
  taskId,
  checklistId,
  start,
  location,
  assetId,
  operationId,
  caller,
}: {
  taskId: string;
  checklistId: string;
  start?: boolean;
  location?: string | null;
  assetId?: string | null;
  /** The work-order operation it checks; its order owns the task. */
  operationId?: string;
  caller: Caller;
}) {
  const task = await taskOf(taskId);
  // No new inspections on a locked (closed) task.
  await assertTaskUnlocked(taskId);
  const checklist = await checklistForTask(checklistId, task.projectId);
  await checkRunAsset(task, assetId, { canUpdate: caller.canUpdateAssets });
  if (operationId) await assertOperationOfTask(operationId, taskId);
  const version = start ? await currentVersion(checklist.id) : null;
  const now = new Date();
  const [run] = await db
    .insert(inspectionRunTable)
    .values({
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      taskId,
      checklistId,
      location: location?.trim() || null,
      assetId: assetId || null,
      operationId: operationId ?? null,
      createdBy: caller.userId,
      ...(version
        ? {
            versionId: version.versionId,
            status: "in_progress" as const,
            performedBy: caller.userId,
            startedAt: now,
          }
        : {}),
    })
    .returning();
  if (!run) throw new HTTPException(500, { message: "Failed to create" });
  await changed(run, caller.userId);
  return runDetail(run.id, caller);
}

export async function startRun({
  runId,
  location,
  assetId,
  caller,
}: {
  runId: string;
  location?: string | null;
  assetId?: string | null;
  caller: Caller;
}) {
  const { run, checklist } = await loadRun(runId);
  if (run.status !== "pending") {
    throw new HTTPException(409, { message: "The inspection already started" });
  }
  await assertTaskUnlocked(run.taskId);
  await checkRunAsset(
    { id: run.taskId, projectId: run.projectId, workspaceId: run.workspaceId },
    assetId,
    { canUpdate: caller.canUpdateAssets, current: run.assetId },
  );
  if (checklist.archivedAt) {
    throw new HTTPException(409, { message: "The checklist is archived" });
  }
  const version = await currentVersion(checklist.id);
  const [started] = await db
    .update(inspectionRunTable)
    .set({
      status: "in_progress",
      versionId: version.versionId,
      performedBy: caller.userId,
      startedAt: new Date(),
      ...(location !== undefined ? { location: location?.trim() || null } : {}),
      ...(assetId !== undefined ? { assetId: assetId || null } : {}),
    })
    .where(
      and(
        eq(inspectionRunTable.id, runId),
        eq(inspectionRunTable.status, "pending"),
      ),
    )
    .returning({ id: inspectionRunTable.id });
  if (!started) {
    throw new HTTPException(409, { message: "The inspection already started" });
  }
  await changed(run, caller.userId);
  return runDetail(runId, caller);
}

async function upsertAnswer(
  tx: Pick<Transaction, "insert">,
  runId: string,
  itemId: string,
  values: InspectionAnswerValues,
  userId: string,
  gauge?: GaugeValues,
) {
  await tx
    .insert(inspectionAnswerTable)
    .values({ runId, itemId, ...values, ...gauge, answeredBy: userId })
    .onConflictDoUpdate({
      target: [inspectionAnswerTable.runId, inspectionAnswerTable.itemId],
      set: { ...values, ...gauge, answeredBy: userId, updatedAt: new Date() },
    });
}

/** Records one item's answer on an in-progress run (its performer only). */
export async function answerItem({
  runId,
  itemId,
  input,
  caller,
}: {
  runId: string;
  itemId: string;
  input: AnswerInput & {
    gaugeId?: string | null;
    acknowledgedWarnings?: string[];
  };
  caller: Caller;
}) {
  const { run } = await loadRun(runId);
  if (run.status !== "in_progress") {
    throw new HTTPException(409, {
      message:
        run.status === "completed"
          ? "The inspection is completed; amend it instead"
          : "Start the inspection first",
    });
  }
  if (run.performedBy !== caller.userId) {
    throw new HTTPException(403, { message: NOT_PERFORMER });
  }
  await assertTaskUnlocked(run.taskId);
  const { sections } = await runSections(run);
  const item = itemOf(sections, itemId);
  const existing = answerMap(await loadAnswers(runId)).get(itemId);
  const next = mergeAnswer(item, existing, input);
  if (input.photoIds) await assertTaskPhotos(run.taskId, next.photoIds);
  const gauge = await gaugeValuesFor(
    item,
    run.workspaceId,
    input.gaugeId,
    input.acknowledgedWarnings,
  );
  await upsertAnswer(db, runId, itemId, next, caller.userId, gauge);
  await changed(run, caller.userId);
  return runDetail(runId, caller);
}

async function openAutoFollowUps(
  runId: string,
  failedItemIds: readonly string[],
  userId: string,
  probe: TaskCreateProbe,
  apiBaseUrl: string,
) {
  for (const itemId of failedItemIds) {
    try {
      await createFollowUp({ runId, itemId, userId, probe, apiBaseUrl });
    } catch (error) {
      // A follow-up that cannot open (no right in the target project, an
      // archived project) leaves the item to a manual follow-up.
      if (!(error instanceof HTTPException)) throw error;
    }
  }
}

function blockerMessage(count: number) {
  return `${count} item${count === 1 ? "" : "s"} still need${count === 1 ? "s" : ""} an answer or a photo`;
}

/**
 * Completes an in-progress run with the performer's sign-off: scores it,
 * makes it read-only and, with auto follow-ups, opens a task for each
 * failed item.
 */
export async function completeRun({
  runId,
  statement,
  caller,
  probe,
}: {
  runId: string;
  statement: string;
  caller: Caller;
  probe: TaskCreateProbe;
}) {
  const { run, checklist } = await loadRun(runId);
  if (run.status !== "in_progress") {
    throw new HTTPException(409, {
      message:
        run.status === "completed"
          ? "The inspection is already completed"
          : "Start the inspection first",
    });
  }
  if (run.performedBy !== caller.userId) {
    throw new HTTPException(403, { message: NOT_PERFORMER });
  }
  await assertTaskUnlocked(run.taskId);
  const { sections } = await runSections(run);
  const answers = answerMap(await loadAnswers(runId));
  const blockers = completionBlockers(sections, answers);
  if (blockers.length > 0) {
    throw new HTTPException(400, { message: blockerMessage(blockers.length) });
  }
  const result = scoreRun(sections, answers, checklist.passScore);
  const now = new Date();
  const [completed] = await db
    .update(inspectionRunTable)
    .set({
      status: "completed",
      completedAt: now,
      score: result.score,
      outcome: result.outcome,
      criticalFailed: result.criticalFailed,
      failedCount: result.failedCount,
      signOffBy: caller.userId,
      signOffAt: now,
      signOffStatement: statement.trim(),
    })
    .where(
      and(
        eq(inspectionRunTable.id, runId),
        eq(inspectionRunTable.status, "in_progress"),
      ),
    )
    .returning({ id: inspectionRunTable.id });
  if (!completed) {
    throw new HTTPException(409, {
      message: "The inspection is already completed",
    });
  }

  await publishEvent("inspection.completed", {
    projectId: run.projectId,
    taskId: run.taskId,
    runId,
    userId: caller.userId,
    checklistName: checklist.name,
    outcome: result.outcome,
    score: result.score,
    failedCount: result.failedCount,
  });
  if (result.outcome === "fail") {
    await publishFailed(run, checklist.name, result, caller.userId);
  }
  if (checklist.followUpMode === "auto" && result.failedItemIds.length > 0) {
    await openAutoFollowUps(
      runId,
      result.failedItemIds,
      caller.userId,
      probe,
      caller.apiBaseUrl,
    );
  }
  await changed(run, caller.userId);
  return runDetail(runId, caller);
}

/**
 * Corrects one answer of a completed run: the answer changes, and an
 * amendment keeps what it was, why it changed and the score it moved.
 */
export async function amendRun({
  runId,
  itemId,
  input,
  reason,
  caller,
}: {
  runId: string;
  itemId: string;
  input: AnswerInput;
  reason: string;
  caller: Caller;
}) {
  const { run, checklist } = await loadRun(runId);
  if (run.status !== "completed") {
    throw new HTTPException(409, {
      message: "Only a completed inspection can be amended",
    });
  }
  await assertTaskUnlocked(run.taskId);
  if (run.performedBy !== caller.userId && !caller.canManage) {
    throw new HTTPException(403, {
      message:
        "Only the performer or someone with project:update can amend an inspection",
    });
  }
  const { sections } = await runSections(run);
  const item = itemOf(sections, itemId);

  const amendOutcome = await db.transaction(async (tx) => {
    // One amendment at a time per run, so scores chain correctly.
    const [locked] = await tx
      .select({
        score: inspectionRunTable.score,
        outcome: inspectionRunTable.outcome,
      })
      .from(inspectionRunTable)
      .where(eq(inspectionRunTable.id, runId))
      .for("update");
    if (!locked) throw new HTTPException(404, { message: RUN_NOT_FOUND });
    const answers = answerMap(await loadAnswers(runId, tx));
    const before = answers.get(itemId) ?? EMPTY_ANSWER;
    const after = mergeAnswer(item, before, input);
    if (sameAnswer(before, after)) {
      throw new HTTPException(400, { message: "Nothing changed" });
    }
    if (input.photoIds) await assertTaskPhotos(run.taskId, after.photoIds, tx);
    answers.set(itemId, after);
    const blocker = completionBlockers(sections, answers).find(
      (entry) => entry.itemId === itemId,
    );
    if (blocker) {
      throw new HTTPException(400, {
        message:
          blocker.reason === "required"
            ? "This item is required and cannot be left unanswered"
            : "A failed answer on this item needs a photo",
      });
    }
    const result = scoreRun(sections, answers, checklist.passScore);
    await upsertAnswer(tx, runId, itemId, after, caller.userId);
    await tx.insert(inspectionAmendmentTable).values({
      runId,
      itemId,
      before,
      after,
      reason: reason.trim(),
      scoreBefore: locked.score,
      scoreAfter: result.score,
      outcomeBefore: locked.outcome,
      outcomeAfter: result.outcome,
      userId: caller.userId,
    });
    await tx
      .update(inspectionRunTable)
      .set({
        score: result.score,
        outcome: result.outcome,
        criticalFailed: result.criticalFailed,
        failedCount: result.failedCount,
        amendedAt: new Date(),
      })
      .where(eq(inspectionRunTable.id, runId));
    return { before: locked.outcome, after: result.outcome, result };
  });

  if (turnedToFail(amendOutcome.before, amendOutcome.after)) {
    await publishFailed(
      run,
      checklist.name,
      amendOutcome.result,
      caller.userId,
      true,
    );
  }
  await publishEvent("inspection.amended", {
    projectId: run.projectId,
    taskId: run.taskId,
    runId,
    itemId,
    itemLabel: item.label,
    checklistName: checklist.name,
    reason: reason.trim(),
    userId: caller.userId,
  });
  await changed(run, caller.userId);
  return runDetail(runId, caller);
}

/** Removes a pending or in-progress run; completed runs stay. */
export async function deleteRun({
  runId,
  caller,
}: {
  runId: string;
  caller: Caller;
}) {
  const { run } = await loadRun(runId);
  if (run.status === "completed") {
    throw new HTTPException(409, {
      message: "A completed inspection cannot be deleted",
    });
  }
  if (
    run.status === "in_progress" &&
    run.performedBy !== caller.userId &&
    !caller.canManage
  ) {
    throw new HTTPException(403, {
      message:
        "Only the performer or someone with project:update can discard an inspection in progress",
    });
  }
  await assertTaskUnlocked(run.taskId);
  const [deleted] = await db
    .delete(inspectionRunTable)
    .where(
      and(
        eq(inspectionRunTable.id, runId),
        eq(inspectionRunTable.status, run.status),
      ),
    )
    .returning({ id: inspectionRunTable.id });
  if (!deleted) {
    throw new HTTPException(409, { message: "The inspection changed" });
  }
  await changed(run, caller.userId);
  return { id: runId };
}

/**
 * Records a whole inspection in one call (API clients, MCP): starts a run
 * on the checklist's current version, stores every answer and completes it
 * with the sign-off. Nothing is written when an answer is invalid or the
 * run could not complete.
 */
export async function recordRun({
  taskId,
  checklistId,
  location,
  assetId,
  answers: inputs,
  acknowledgedWarnings,
  statement,
  caller,
  probe,
}: {
  taskId: string;
  checklistId: string;
  location?: string | null;
  assetId?: string | null;
  answers: (AnswerInput & { itemId: string; gaugeId?: string | null })[];
  acknowledgedWarnings?: string[];
  statement: string;
  caller: Caller;
  probe: TaskCreateProbe;
}) {
  const task = await taskOf(taskId);
  // No new inspections on a locked (closed) task.
  await assertTaskUnlocked(taskId);
  const checklist = await checklistForTask(checklistId, task.projectId);
  await checkRunAsset(task, assetId, { canUpdate: caller.canUpdateAssets });
  const version = await currentVersion(checklist.id);
  const answers = new Map<string, InspectionAnswerValues>();
  const gauges = new Map<string, GaugeValues>();
  for (const input of inputs) {
    const { itemId, gaugeId, ...values } = input;
    const item = itemOf(version.sections, itemId);
    answers.set(itemId, mergeAnswer(item, answers.get(itemId), values));
    const gauge = await gaugeValuesFor(
      item,
      task.workspaceId,
      gaugeId,
      acknowledgedWarnings,
    );
    if (gauge) gauges.set(itemId, gauge);
  }
  const photos = [...answers.values()].flatMap((answer) => answer.photoIds);
  await assertTaskPhotos(taskId, photos);
  const blockers = completionBlockers(version.sections, answers);
  if (blockers.length > 0) {
    throw new HTTPException(400, { message: blockerMessage(blockers.length) });
  }
  const result = scoreRun(version.sections, answers, checklist.passScore);
  const now = new Date();
  const run = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(inspectionRunTable)
      .values({
        workspaceId: task.workspaceId,
        projectId: task.projectId,
        taskId,
        checklistId,
        versionId: version.versionId,
        status: "completed",
        location: location?.trim() || null,
        assetId: assetId || null,
        performedBy: caller.userId,
        startedAt: now,
        completedAt: now,
        score: result.score,
        outcome: result.outcome,
        criticalFailed: result.criticalFailed,
        failedCount: result.failedCount,
        signOffBy: caller.userId,
        signOffAt: now,
        signOffStatement: statement.trim(),
        createdBy: caller.userId,
      })
      .returning();
    if (!created) throw new HTTPException(500, { message: "Failed to record" });
    for (const [itemId, values] of answers) {
      await upsertAnswer(
        tx,
        created.id,
        itemId,
        values,
        caller.userId,
        gauges.get(itemId),
      );
    }
    return created;
  });

  await publishEvent("inspection.completed", {
    projectId: run.projectId,
    taskId,
    runId: run.id,
    userId: caller.userId,
    checklistName: checklist.name,
    outcome: result.outcome,
    score: result.score,
    failedCount: result.failedCount,
  });
  if (result.outcome === "fail") {
    await publishFailed(run, checklist.name, result, caller.userId);
  }
  if (checklist.followUpMode === "auto" && result.failedItemIds.length > 0) {
    await openAutoFollowUps(
      run.id,
      result.failedItemIds,
      caller.userId,
      probe,
      caller.apiBaseUrl,
    );
  }
  await changed(run, caller.userId);
  return runDetail(run.id, caller);
}
