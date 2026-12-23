import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  workInstructionRunTable,
  workInstructionStepRecordTable,
  workInstructionStepTable,
  workInstructionTable,
  workInstructionTaskTable,
  workInstructionVersionTable,
  workOrderOperationTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import type { PostingProblem } from "../utils/posting";

// Work instructions as work orders, the floor and tasks use them.

/**
 * The published version of each instruction, for new work. Ones without are
 * left out, and so are archived ones: work that started keeps its version.
 */
export async function publishedVersions(
  executor: Executor,
  workspaceId: string,
  instructionIds: readonly string[],
): Promise<Map<string, { versionId: string; version: number }>> {
  const ids = [...new Set(instructionIds)];
  if (ids.length === 0) return new Map();
  const rows = await executor
    .select({
      instructionId: workInstructionVersionTable.instructionId,
      versionId: workInstructionVersionTable.id,
      version: workInstructionVersionTable.version,
    })
    .from(workInstructionVersionTable)
    .innerJoin(
      workInstructionTable,
      eq(workInstructionTable.id, workInstructionVersionTable.instructionId),
    )
    .where(
      and(
        isNull(workInstructionTable.archivedAt),
        eq(workInstructionVersionTable.workspaceId, workspaceId),
        eq(workInstructionVersionTable.status, "published"),
        inArray(workInstructionVersionTable.instructionId, ids),
      ),
    );
  return new Map(
    rows.map(({ instructionId, versionId, version }) => [
      instructionId,
      { versionId, version },
    ]),
  );
}

/**
 * The required steps of a run nobody has answered (or confirmed, for a step
 * with no check). A failed check is an answer.
 */
export async function unansweredRequiredSteps(
  executor: Executor,
  run: { id: string; versionId: string },
): Promise<{ id: string; title: string }[]> {
  return executor
    .select({
      id: workInstructionStepTable.id,
      title: workInstructionStepTable.title,
    })
    .from(workInstructionStepTable)
    .where(
      and(
        eq(workInstructionStepTable.versionId, run.versionId),
        eq(workInstructionStepTable.required, true),
        sql`not exists (select 1 from ${workInstructionStepRecordTable} where ${workInstructionStepRecordTable.runId} = ${run.id} and ${workInstructionStepRecordTable.stepId} = ${workInstructionStepTable.id})`,
      ),
    )
    .orderBy(workInstructionStepTable.position);
}

type RunTarget = { operationId: string } | { taskId: string };

/** Why the instruction of an operation or a task is not done yet. */
async function unfinishedRunProblems(
  executor: Executor,
  target: RunTarget,
  instruction: {
    versionId: string;
    name: string;
    /** Any finished version counts, not only this one. */
    anyVersionOf?: string;
  },
): Promise<PostingProblem[]> {
  const runs = await executor
    .select({
      id: workInstructionRunTable.id,
      versionId: workInstructionRunTable.versionId,
      finishedAt: workInstructionRunTable.finishedAt,
    })
    .from(workInstructionRunTable)
    .innerJoin(
      workInstructionVersionTable,
      eq(workInstructionVersionTable.id, workInstructionRunTable.versionId),
    )
    .where(
      and(
        "operationId" in target
          ? eq(workInstructionRunTable.operationId, target.operationId)
          : eq(workInstructionRunTable.taskId, target.taskId),
        instruction.anyVersionOf
          ? eq(
              workInstructionVersionTable.instructionId,
              instruction.anyVersionOf,
            )
          : eq(workInstructionRunTable.versionId, instruction.versionId),
      ),
    )
    .orderBy(desc(workInstructionRunTable.startedAt));
  if (runs.some((run) => run.finishedAt)) return [];

  const [type, id] =
    "operationId" in target
      ? ["work_order_operation", target.operationId]
      : ["task", target.taskId];
  const open = runs[0];
  if (!open) {
    return [
      {
        code: "instruction_not_started",
        severity: "block",
        message: `The work instruction "${instruction.name}" has to be done first.`,
        values: { name: instruction.name },
        target: { type, id },
      },
    ];
  }
  const missing = await unansweredRequiredSteps(executor, open);
  return [
    {
      code: "instruction_not_finished",
      severity: "block",
      message:
        missing.length > 0
          ? `The work instruction "${instruction.name}" still has required steps to answer: ${missing.length}.`
          : `The work instruction "${instruction.name}" is open. Finish it first.`,
      values: { name: instruction.name, count: missing.length },
      target: { type, id },
    },
  ];
}

/**
 * Why the operation's required instruction keeps it open: no finished run,
 * or a required check unanswered. Empty without one.
 */
export async function instructionFinishProblems(
  executor: Executor,
  operationId: string,
): Promise<PostingProblem[]> {
  const [operation] = await executor
    .select({
      versionId: workInstructionVersionTable.id,
      name: workInstructionTable.name,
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
    .where(
      and(
        eq(workOrderOperationTable.id, operationId),
        eq(workOrderOperationTable.instructionRequired, true),
      ),
    )
    .limit(1);
  if (!operation) return [];
  return unfinishedRunProblems(executor, { operationId }, operation);
}

/**
 * Why the task's required instruction keeps it open. A task follows the
 * instruction, not one version: a run finished on an older version counts.
 * An instruction with nothing published can't be run, so it stops nothing.
 */
export async function taskInstructionProblems(
  executor: Executor,
  taskId: string,
): Promise<PostingProblem[]> {
  const [link] = await executor
    .select({
      instructionId: workInstructionTaskTable.instructionId,
      workspaceId: workInstructionTaskTable.workspaceId,
      name: workInstructionTable.name,
    })
    .from(workInstructionTaskTable)
    .innerJoin(
      workInstructionTable,
      eq(workInstructionTable.id, workInstructionTaskTable.instructionId),
    )
    .where(
      and(
        eq(workInstructionTaskTable.taskId, taskId),
        eq(workInstructionTaskTable.required, true),
      ),
    )
    .limit(1);
  if (!link) return [];
  const published = (
    await publishedVersions(executor, link.workspaceId, [link.instructionId])
  ).get(link.instructionId);
  if (!published) return [];
  return unfinishedRunProblems(
    executor,
    { taskId },
    {
      versionId: published.versionId,
      name: link.name,
      anyVersionOf: link.instructionId,
    },
  );
}
