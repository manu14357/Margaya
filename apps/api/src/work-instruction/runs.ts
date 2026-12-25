import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  lotTable,
  projectTable,
  recordAttachmentTable,
  taskTable,
  userTable,
  workInstructionRunTable,
  workInstructionStepRecordTable,
  workInstructionStepTable,
  workInstructionTable,
  workInstructionTaskTable,
  workInstructionVersionTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import {
  publishProductionChange,
  recordEvent,
  removeRecordData,
} from "../production/platform";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { notHiddenProject, withUnreadTasks } from "../project/visibility";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { assertTaskUnlocked } from "../task-approval/guards";
import {
  assertPreflight,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { runTaskJoin } from "./access";
import { type AnswerInput, checkAnswer } from "./content";
import { publishedVersions, unansweredRequiredSteps } from "./service";
import {
  INSTRUCTION_RUN_RECORD_TYPE,
  type InstructionRunEvent,
  OPERATION_NOT_FOUND,
  RUN_NOT_FOUND,
  STEP_NOT_FOUND,
  WORK_INSTRUCTION_EVENTS,
  WORK_INSTRUCTION_RECORD_TYPE,
} from "./types";
import {
  type FileReader,
  loadSteps,
  readableFiles,
  stepCheckOf,
  stepViews,
} from "./versions";

// Going through an instruction, for one operation of a work order or for a
// task. A run keeps the version it started with. Answers are only ever
// added: the newest of a step counts. Anyone who may run instructions can
// carry on with someone else's run, so a shift can hand it over; every
// answer says who gave it.

const starter = alias(userTable, "run_starter");
const finisher = alias(userTable, "run_finisher");

function selectRuns(executor: Executor) {
  return executor
    .select({
      id: workInstructionRunTable.id,
      workspaceId: workInstructionRunTable.workspaceId,
      versionId: workInstructionRunTable.versionId,
      version: workInstructionVersionTable.version,
      instructionId: workInstructionTable.id,
      instructionNumber: workInstructionTable.number,
      instructionName: workInstructionTable.name,
      operationId: workInstructionRunTable.operationId,
      operationName: workOrderOperationTable.name,
      operationRequired: workOrderOperationTable.instructionRequired,
      orderId: workOrderTable.id,
      orderNumber: workOrderTable.number,
      taskId: taskTable.id,
      taskTitle: taskTable.title,
      taskNumber: taskTable.number,
      projectId: projectTable.id,
      projectSlug: projectTable.slug,
      lotId: lotTable.id,
      lotNumber: lotTable.number,
      startedAt: workInstructionRunTable.startedAt,
      startedById: workInstructionRunTable.startedBy,
      startedByName: starter.name,
      finishedAt: workInstructionRunTable.finishedAt,
      finishedByName: finisher.name,
      overrideReason: workInstructionRunTable.overrideReason,
    })
    .from(workInstructionRunTable)
    .innerJoin(
      workInstructionVersionTable,
      eq(workInstructionVersionTable.id, workInstructionRunTable.versionId),
    )
    .innerJoin(
      workInstructionTable,
      eq(workInstructionTable.id, workInstructionVersionTable.instructionId),
    )
    .leftJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, workInstructionRunTable.operationId),
    )
    .leftJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .innerJoin(taskTable, runTaskJoin)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(lotTable, eq(lotTable.id, workInstructionRunTable.lotId))
    .leftJoin(starter, eq(starter.id, workInstructionRunTable.startedBy))
    .leftJoin(finisher, eq(finisher.id, workInstructionRunTable.finishedBy));
}

export type RunRow = Awaited<ReturnType<typeof selectRuns>>[number];

const live = and(isNull(taskTable.deletedAt), isNull(projectTable.deletedAt));

export async function loadRun(
  executor: Executor,
  workspaceId: string,
  runId: string,
): Promise<RunRow> {
  const [row] = await selectRuns(executor)
    .where(
      and(
        eq(workInstructionRunTable.id, runId),
        eq(workInstructionRunTable.workspaceId, workspaceId),
        live,
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: RUN_NOT_FOUND });
  return row;
}

/** The runs among `ids` that exist, for the shared record services. */
export async function runSummaries(
  workspaceId: string,
  ids: readonly string[],
): Promise<RunRow[]> {
  if (ids.length === 0) return [];
  return selectRuns(db).where(
    and(
      inArray(workInstructionRunTable.id, [...ids]),
      eq(workInstructionRunTable.workspaceId, workspaceId),
      live,
    ),
  );
}

export function runSummary(row: RunRow) {
  return {
    id: row.id,
    instruction: {
      id: row.instructionId,
      number: row.instructionNumber,
      name: row.instructionName,
    },
    version: row.version,
    task: {
      id: row.taskId,
      key: formatTaskKey(row.projectSlug, row.taskNumber),
      title: row.taskTitle,
      projectId: row.projectId,
    },
    operation:
      row.operationId && row.orderId && row.orderNumber
        ? {
            id: row.operationId,
            name: row.operationName ?? "",
            workOrder: { id: row.orderId, number: row.orderNumber },
          }
        : null,
    lot:
      row.lotId && row.lotNumber !== null
        ? { id: row.lotId, number: row.lotNumber }
        : null,
    startedAt: row.startedAt,
    startedBy: row.startedByName,
    finishedAt: row.finishedAt,
    finishedBy: row.finishedByName,
    overrideReason: row.overrideReason,
  };
}

/** The newest answer of each step. */
async function answersOf(executor: Executor, runId: string) {
  const rows = await executor
    .selectDistinctOn([workInstructionStepRecordTable.stepId], {
      stepId: workInstructionStepRecordTable.stepId,
      answer: workInstructionStepRecordTable.answer,
      passed: workInstructionStepRecordTable.passed,
      note: workInstructionStepRecordTable.note,
      recordedBy: userTable.name,
      recordedAt: workInstructionStepRecordTable.recordedAt,
    })
    .from(workInstructionStepRecordTable)
    .leftJoin(
      userTable,
      eq(userTable.id, workInstructionStepRecordTable.recordedBy),
    )
    .where(eq(workInstructionStepRecordTable.runId, runId))
    .orderBy(
      asc(workInstructionStepRecordTable.stepId),
      desc(workInstructionStepRecordTable.recordedAt),
      desc(workInstructionStepRecordTable.id),
    );
  return new Map(rows.map(({ stepId, ...row }) => [stepId, row]));
}

export type RunRights = {
  /** work_instruction:run. */
  run: boolean;
  /** work_order:supervise: may finish with required steps open. */
  override: boolean;
  /** work_instruction:manage: may discard someone else's run. */
  manage: boolean;
};

export type RunViewer = FileReader & { userId: string; rights: RunRights };

const maySend = (row: RunRow, viewer: RunViewer) =>
  row.finishedAt === null && viewer.rights.run;

const mayDiscard = (row: RunRow, viewer: RunViewer) =>
  maySend(row, viewer) &&
  (row.startedById === viewer.userId || viewer.rights.manage);

export async function runDetail(
  workspaceId: string,
  runId: string,
  viewer: RunViewer,
) {
  const run = await loadRun(db, workspaceId, runId);
  const [steps, answers] = await Promise.all([
    loadSteps(db, run.versionId),
    answersOf(db, run.id),
  ]);
  const views = await stepViews(
    db,
    { id: run.instructionId, workspaceId },
    steps,
    viewer,
  );
  const photos = await readableFiles(
    db,
    {
      workspaceId,
      recordType: INSTRUCTION_RUN_RECORD_TYPE,
      recordId: run.id,
    },
    [...answers.values()].flatMap((row) => row.answer?.fileId ?? []),
    viewer,
  );
  const published = (
    await publishedVersions(db, workspaceId, [run.instructionId])
  ).get(run.instructionId);
  return {
    ...runSummary(run),
    versionId: run.versionId,
    // Newer work starts with this one; the run stays with its own.
    newerVersion:
      published && published.version > run.version ? published.version : null,
    steps: views.map((step) => {
      const record = answers.get(step.id);
      return {
        ...step,
        record: record
          ? {
              value: record.answer?.value ?? null,
              photo: record.answer?.fileId
                ? (photos.get(record.answer.fileId) ?? null)
                : null,
              passed: record.passed,
              note: record.note,
              recordedBy: record.recordedBy,
              recordedAt: record.recordedAt,
            }
          : null,
      };
    }),
    canRun: maySend(run, viewer),
    canOverride: maySend(run, viewer) && viewer.rights.override,
    canDiscard: mayDiscard(run, viewer),
  };
}

/** Runs of one instruction in projects the caller can see, newest first. */
export async function listRuns(
  workspaceId: string,
  instructionId: string,
  hiddenProjectIds: readonly string[],
  limit: number,
) {
  const unread = await withUnreadTasks(hiddenProjectIds);
  const rows = await selectRuns(db)
    .where(
      and(
        eq(workInstructionTable.id, instructionId),
        eq(workInstructionRunTable.workspaceId, workspaceId),
        live,
        notHiddenProject(taskTable.projectId, hiddenProjectIds),
        // A work order's run is its own; any other names a task.
        unread.length > 0
          ? or(
              isNotNull(workInstructionRunTable.operationId),
              notHiddenProject(taskTable.projectId, unread),
            )
          : undefined,
      ),
    )
    .orderBy(
      desc(workInstructionRunTable.startedAt),
      desc(workInstructionRunTable.id),
    )
    .limit(limit + 1);
  return {
    runs: rows.slice(0, limit).map(runSummary),
    more: rows.length > limit,
  };
}

export type RunTarget =
  | { type: "operation"; id: string }
  | { type: "task"; id: string };

const targetWhere = (target: RunTarget) =>
  target.type === "operation"
    ? eq(workInstructionRunTable.operationId, target.id)
    : eq(workInstructionRunTable.taskId, target.id);

type Assigned = {
  instruction: { id: string; number: string; name: string };
  /** What a new run starts with; null while nothing is published. */
  version: { id: string; version: number } | null;
  required: boolean;
};

/** The instruction of an operation, in the version it was released with. */
async function operationInstruction(
  executor: Executor,
  operationId: string,
): Promise<Assigned | null> {
  const [row] = await executor
    .select({
      id: workInstructionTable.id,
      number: workInstructionTable.number,
      name: workInstructionTable.name,
      versionId: workInstructionVersionTable.id,
      version: workInstructionVersionTable.version,
      required: workOrderOperationTable.instructionRequired,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workInstructionVersionTable,
      eq(
        workInstructionVersionTable.id,
        workOrderOperationTable.instructionVersionId,
      ),
    )
    .innerJoin(
      workInstructionTable,
      eq(workInstructionTable.id, workInstructionVersionTable.instructionId),
    )
    .where(eq(workOrderOperationTable.id, operationId))
    .limit(1);
  if (!row) return null;
  const { versionId, version, required, ...instruction } = row;
  return { instruction, version: { id: versionId, version }, required };
}

/** The instruction linked to a task, in the version published now. */
async function taskInstruction(
  executor: Executor,
  workspaceId: string,
  taskId: string,
): Promise<Assigned | null> {
  const [row] = await executor
    .select({
      id: workInstructionTable.id,
      number: workInstructionTable.number,
      name: workInstructionTable.name,
      required: workInstructionTaskTable.required,
    })
    .from(workInstructionTaskTable)
    .innerJoin(
      workInstructionTable,
      eq(workInstructionTable.id, workInstructionTaskTable.instructionId),
    )
    .where(eq(workInstructionTaskTable.taskId, taskId))
    .limit(1);
  if (!row) return null;
  const { required, ...instruction } = row;
  const published = (
    await publishedVersions(executor, workspaceId, [instruction.id])
  ).get(instruction.id);
  return {
    instruction,
    version: published
      ? { id: published.versionId, version: published.version }
      : null,
    required,
  };
}

const assignedTo = (
  executor: Executor,
  workspaceId: string,
  target: RunTarget,
) =>
  target.type === "operation"
    ? operationInstruction(executor, target.id)
    : taskInstruction(executor, workspaceId, target.id);

/**
 * Which runs count for a target: for an operation those of the version it
 * was released with, for a task those of its instruction in any version.
 */
const countedRuns = (target: RunTarget, assigned: Assigned) =>
  and(
    targetWhere(target),
    target.type === "operation"
      ? eq(workInstructionRunTable.versionId, assigned.version?.id ?? "")
      : eq(workInstructionTable.id, assigned.instruction.id),
  );

/** What the task page and the floor show: the instruction and how far it is. */
export async function targetState(workspaceId: string, target: RunTarget) {
  const assigned = await assignedTo(db, workspaceId, target);
  if (!assigned) {
    return {
      instruction: null,
      version: null,
      required: false,
      open: null,
      finished: null,
    };
  }
  const newest = async (finished: boolean) => {
    const [row] = await selectRuns(db)
      .where(
        and(
          countedRuns(target, assigned),
          finished
            ? isNotNull(workInstructionRunTable.finishedAt)
            : isNull(workInstructionRunTable.finishedAt),
          live,
        ),
      )
      .orderBy(desc(workInstructionRunTable.startedAt))
      .limit(1);
    return row ? runSummary(row) : null;
  };
  const [open, finished] = await Promise.all([newest(false), newest(true)]);
  return { ...assigned, open, finished };
}

/** Operations work can be reported on; reading ahead is fine. */
async function assertOperationRuns(
  tx: Transaction,
  operationId: string,
  lotId: string | null,
) {
  const [row] = await tx
    .select({
      status: workOrderOperationTable.status,
      orderStatus: workOrderTable.status,
      itemId: workOrderTable.itemId,
      taskId: workOrderTable.taskId,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .where(eq(workOrderOperationTable.id, operationId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: OPERATION_NOT_FOUND });
  if (row.orderStatus !== "released" && row.orderStatus !== "in_progress") {
    throw new HTTPException(409, {
      message:
        row.orderStatus === "draft"
          ? "Release the work order first"
          : `The work order is ${row.orderStatus}`,
    });
  }
  if (row.status === "done" || row.status === "cancelled") {
    throw new HTTPException(409, {
      message: `The operation is ${row.status}`,
    });
  }
  if (lotId) {
    const [lot] = await tx
      .select({ id: lotTable.id })
      .from(lotTable)
      .where(and(eq(lotTable.id, lotId), eq(lotTable.itemId, row.itemId)))
      .limit(1);
    if (!lot) {
      throw new HTTPException(400, {
        message: "lotId: Not a lot of the item this order makes",
      });
    }
  }
  return row.taskId;
}

const announceRun = (run: {
  workspaceId: string;
  instructionId: string;
  projectId: string;
  operationId: string | null;
}) =>
  publishProductionChange({
    workspaceId: run.workspaceId,
    recordType: WORK_INSTRUCTION_RECORD_TYPE,
    recordId: run.instructionId,
    projectId: run.projectId,
    operationId: run.operationId,
  });

/**
 * Starts a run, or returns the one already open for the target: two people
 * pressing at once end up in the same run.
 */
export async function startRun(input: {
  workspaceId: string;
  userId: string;
  target: RunTarget;
  lotId?: string | null;
}): Promise<{ id: string; resumed: boolean }> {
  const { workspaceId, target } = input;
  const lotId = input.lotId ?? null;
  const result = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`instruction-run:${target.id}`}))`,
    );
    const assigned = await assignedTo(tx, workspaceId, target);
    if (!assigned) {
      throw new HTTPException(409, {
        message: "There is no work instruction here",
      });
    }
    const [open] = await selectRuns(tx)
      .where(
        and(
          countedRuns(target, assigned),
          isNull(workInstructionRunTable.finishedAt),
          lotId ? eq(workInstructionRunTable.lotId, lotId) : undefined,
        ),
      )
      .orderBy(desc(workInstructionRunTable.startedAt))
      .limit(1);
    if (open) return { id: open.id, resumed: true };
    if (!assigned.version) {
      throw new HTTPException(409, {
        message: "This work instruction has no published version",
      });
    }
    const taskId =
      target.type === "operation"
        ? await assertOperationRuns(tx, target.id, lotId)
        : target.id;
    await assertTaskUnlocked(taskId, tx);
    const [run] = await tx
      .insert(workInstructionRunTable)
      .values({
        workspaceId,
        versionId: assigned.version.id,
        ...(target.type === "operation"
          ? { operationId: target.id, lotId }
          : { taskId: target.id }),
        startedBy: input.userId,
        // The clock its answers are timed by (doneAt).
        startedAt: new Date(),
      })
      .returning({ id: workInstructionRunTable.id });
    if (!run) throw new Error("The run was not written");
    return { id: run.id, resumed: false };
  });
  if (!result.resumed)
    await announceRun(await loadRun(db, workspaceId, result.id));
  return result;
}

/** The run, held until the commit; nothing is added to a finished one. */
const lockRun =
  (workspaceId: string, runId: string) => async (tx: Transaction) => {
    const [row] = await tx
      .select({ id: workInstructionRunTable.id })
      .from(workInstructionRunTable)
      .where(
        and(
          eq(workInstructionRunTable.id, runId),
          eq(workInstructionRunTable.workspaceId, workspaceId),
        ),
      )
      .for("update");
    return row ? loadRun(tx, workspaceId, runId) : undefined;
  };

export const RUN_FINISHED =
  "This run is finished, so its answers can't change. Start the instruction again to do it once more.";

function assertOpen(run: RunRow) {
  if (run.finishedAt) throw new HTTPException(409, { message: RUN_FINISHED });
}

/** When it was done: never ahead of the server, nor before the run began. */
function doneAt(run: RunRow, occurredAt: string | undefined): Date {
  const now = Date.now();
  if (!occurredAt) return new Date(now);
  const said = Date.parse(occurredAt);
  return new Date(Math.min(now, Math.max(said, run.startedAt.getTime())));
}

async function assertRunPhoto(
  tx: Transaction,
  workspaceId: string,
  runId: string,
  fileId: string,
) {
  const [file] = await tx
    .select({ mimeType: recordAttachmentTable.mimeType })
    .from(recordAttachmentTable)
    .where(
      and(
        eq(recordAttachmentTable.id, fileId),
        eq(recordAttachmentTable.workspaceId, workspaceId),
        eq(recordAttachmentTable.recordType, INSTRUCTION_RUN_RECORD_TYPE),
        eq(recordAttachmentTable.recordId, runId),
      ),
    )
    .limit(1)
    .for("share");
  if (!file?.mimeType.startsWith("image/")) {
    throw new HTTPException(400, {
      message: "fileId: Not a photo of this run",
    });
  }
}

export async function answerStep(input: {
  workspaceId: string;
  userId: string;
  runId: string;
  stepId: string;
  answer: AnswerInput;
  note?: string | null;
  idempotencyKey?: string | null;
  occurredAt?: string;
}) {
  const { workspaceId, userId, runId } = input;
  await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "work_instruction.answer",
      recordType: INSTRUCTION_RUN_RECORD_TYPE,
      recordId: runId,
      idempotencyKey: input.idempotencyKey,
      lock: lockRun(workspaceId, runId),
      notFoundMessage: RUN_NOT_FOUND,
    },
    async (run, { tx, afterCommit }) => {
      assertOpen(run);
      await assertTaskUnlocked(run.taskId, tx);
      const [step] = await tx
        .select()
        .from(workInstructionStepTable)
        .where(
          and(
            eq(workInstructionStepTable.id, input.stepId),
            eq(workInstructionStepTable.versionId, run.versionId),
          ),
        )
        .limit(1);
      if (!step) throw new HTTPException(404, { message: STEP_NOT_FOUND });
      const { answer, passed } = checkAnswer(stepCheckOf(step), input.answer);
      if (answer?.fileId) {
        await assertRunPhoto(tx, workspaceId, runId, answer.fileId);
      }
      await tx.insert(workInstructionStepRecordTable).values({
        workspaceId,
        runId,
        stepId: step.id,
        answer,
        passed,
        note: input.note?.trim() || null,
        recordedBy: userId,
        recordedAt: doneAt(run, input.occurredAt),
      });
      afterCommit(() => announceRun(run));
    },
  );
}

/**
 * Finishes a run. Required steps still open block it, unless the caller may
 * supervise work orders and says why; the reason stays on the run and in the
 * order's history. Finishing a finished run does nothing.
 */
export async function finishRun(input: {
  workspaceId: string;
  userId: string;
  runId: string;
  overrideReason?: string | null;
  mayOverride: boolean;
  occurredAt?: string;
}) {
  const { workspaceId, userId, runId } = input;
  const overrideReason = input.overrideReason?.trim() || null;
  await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "work_instruction.finish",
      recordType: INSTRUCTION_RUN_RECORD_TYPE,
      recordId: runId,
      lock: lockRun(workspaceId, runId),
      notFoundMessage: RUN_NOT_FOUND,
    },
    async (run, { tx, afterCommit }) => {
      if (run.finishedAt) return;
      await assertTaskUnlocked(run.taskId, tx);
      const missing = await unansweredRequiredSteps(tx, run);
      if (missing.length > 0) {
        if (overrideReason && !input.mayOverride) {
          throw new HTTPException(403, {
            message:
              "Finishing with required steps open needs work_order:supervise",
          });
        }
        if (!overrideReason) {
          assertPreflight([
            {
              code: "instruction_steps_open",
              severity: "block",
              message: `Required steps are not answered yet: ${missing.length}.`,
              values: { count: missing.length },
              target: {
                type: "work_instruction_step",
                id: missing[0]?.id ?? "",
              },
            },
          ]);
        }
      }
      const overridden = missing.length > 0;
      await tx
        .update(workInstructionRunTable)
        .set({
          finishedAt: doneAt(run, input.occurredAt),
          finishedBy: userId,
          overrideReason: overridden ? overrideReason : null,
        })
        .where(eq(workInstructionRunTable.id, run.id));
      const answers = await answersOf(tx, run.id);
      const failedChecks = [...answers.values()].filter(
        (row) => row.passed === false,
      ).length;
      // On the order's history, which only people who see its project read.
      if (run.orderId) {
        await recordEvent(tx, {
          workspaceId,
          recordType: WORK_ORDER_RECORD_TYPE,
          recordId: run.orderId,
          action: "instruction_finished",
          actorId: userId,
          changes: {
            operation: run.operationName,
            instruction: `${run.instructionNumber} ${run.instructionName}`,
            version: run.version,
            ...(failedChecks > 0 ? { failedChecks } : {}),
            ...(overridden ? { reason: overrideReason } : {}),
          },
        });
      }
      const event: InstructionRunEvent = {
        workspaceId,
        instructionId: run.instructionId,
        number: run.instructionNumber,
        versionId: run.versionId,
        version: run.version,
        runId: run.id,
        projectId: run.projectId,
        taskId: run.taskId,
        operationId: run.operationId,
        failedChecks,
        overridden,
        userId,
      };
      afterCommit(() =>
        publishEvent(WORK_INSTRUCTION_EVENTS.runFinished, event),
      );
      afterCommit(() => announceRun(run));
    },
  );
}

/** Throws an unfinished run away with its answers and photos. */
export async function discardRun(input: {
  workspaceId: string;
  runId: string;
  viewer: RunViewer;
}) {
  const { workspaceId, runId } = input;
  const run = await db.transaction(async (tx) => {
    const run = await lockRun(workspaceId, runId)(tx);
    if (!run) throw new HTTPException(404, { message: RUN_NOT_FOUND });
    assertOpen(run);
    if (!mayDiscard(run, input.viewer)) {
      throw new HTTPException(403, {
        message:
          "Only the person who started this run or someone with work_instruction:manage can discard it",
      });
    }
    await assertTaskUnlocked(run.taskId, tx);
    await removeRecordData(tx, {
      workspaceId,
      recordType: INSTRUCTION_RUN_RECORD_TYPE,
      recordId: run.id,
    });
    await tx
      .delete(workInstructionRunTable)
      .where(eq(workInstructionRunTable.id, run.id));
    return run;
  });
  await announceRun(run);
}

/** Whether an answer of the run shows the photo. */
export async function runPhotoInUse(
  executor: Pick<Transaction, "select">,
  runId: string,
  fileId: string,
): Promise<boolean> {
  const [row] = await executor
    .select({ id: workInstructionStepRecordTable.id })
    .from(workInstructionStepRecordTable)
    .where(
      and(
        eq(workInstructionStepRecordTable.runId, runId),
        sql`${workInstructionStepRecordTable.answer} ->> 'fileId' = ${fileId}`,
      ),
    )
    .limit(1);
  return Boolean(row);
}
