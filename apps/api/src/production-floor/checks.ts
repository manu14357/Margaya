import { and, desc, eq, inArray } from "drizzle-orm";
import {
  inspectionChecklistTable,
  inspectionRunTable,
  projectTable,
  taskTable,
  workOrderOperationTable,
  workOrderStepRecordTable,
  workOrderStepTable,
  workOrderTable,
  workOrderUnitTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import type { PostingProblem } from "../utils/posting";
import type { WorkOrderOperationRow } from "../work-order/service";
import { openSteps } from "./progress";

// What has to be checked before an operation is finished: its required
// steps, and its inspection checklist when the project uses inspections.

/** The newest answer of each step and unit. */
export async function newestStepRecords(
  executor: Executor,
  stepIds: readonly string[],
) {
  if (stepIds.length === 0) return [];
  return executor
    .selectDistinctOn([
      workOrderStepRecordTable.stepId,
      workOrderStepRecordTable.lotId,
    ])
    .from(workOrderStepRecordTable)
    .where(inArray(workOrderStepRecordTable.stepId, [...stepIds]))
    .orderBy(
      workOrderStepRecordTable.stepId,
      workOrderStepRecordTable.lotId,
      desc(workOrderStepRecordTable.recordedAt),
      desc(workOrderStepRecordTable.id),
    );
}

async function stepProblems(
  executor: Executor,
  operation: WorkOrderOperationRow,
): Promise<PostingProblem[]> {
  const required = await executor
    .select({ id: workOrderStepTable.id, label: workOrderStepTable.label })
    .from(workOrderStepTable)
    .where(
      and(
        eq(workOrderStepTable.operationId, operation.id),
        eq(workOrderStepTable.required, true),
      ),
    )
    .orderBy(workOrderStepTable.position);
  if (required.length === 0) return [];
  const records = await newestStepRecords(
    executor,
    required.map(({ id }) => id),
  );
  const scrapped = await executor
    .select({ lotId: workOrderUnitTable.lotId })
    .from(workOrderUnitTable)
    .where(
      and(
        eq(workOrderUnitTable.workOrderId, operation.workOrderId),
        eq(workOrderUnitTable.status, "scrapped"),
      ),
    );
  const { missing, failed } = openSteps(
    required.map((step) => ({
      stepId: step.id,
      required: true,
      answers: records.filter((record) => record.stepId === step.id),
    })),
    new Set(scrapped.map(({ lotId }) => lotId)),
  );
  const problem = (
    code: string,
    ids: string[],
    text: string,
  ): PostingProblem[] => {
    if (ids.length === 0) return [];
    const names = required
      .filter(({ id }) => ids.includes(id))
      .map(({ label }) => label)
      .join(", ");
    return [
      {
        code,
        severity: "block",
        message: `${text}: ${names}.`,
        values: { steps: names, count: ids.length },
        target: { type: "work_order_operation", id: operation.id },
      },
    ];
  };
  return [
    ...problem("steps_open", missing, "Required steps without an answer"),
    ...problem("steps_failed", failed, "Required steps that failed"),
  ];
}

/**
 * The checklist of an operation and its newest inspection. Null without one,
 * or when the order's project can't run it: checklists belong to a project.
 */
export async function operationInspection(
  executor: Executor,
  operation: Pick<WorkOrderOperationRow, "id" | "inspectionChecklistId">,
) {
  if (!operation.inspectionChecklistId) return null;
  const [checklist] = await executor
    .select({
      id: inspectionChecklistTable.id,
      name: inspectionChecklistTable.name,
      enabled: projectTable.inspectionsEnabled,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .innerJoin(
      inspectionChecklistTable,
      and(
        eq(inspectionChecklistTable.id, operation.inspectionChecklistId),
        eq(inspectionChecklistTable.projectId, taskTable.projectId),
      ),
    )
    .where(eq(workOrderOperationTable.id, operation.id))
    .limit(1);
  if (!checklist?.enabled) return null;
  const [run] = await executor
    .select({
      id: inspectionRunTable.id,
      status: inspectionRunTable.status,
      outcome: inspectionRunTable.outcome,
    })
    .from(inspectionRunTable)
    .where(
      and(
        eq(inspectionRunTable.operationId, operation.id),
        eq(inspectionRunTable.checklistId, checklist.id),
      ),
    )
    .orderBy(desc(inspectionRunTable.createdAt), desc(inspectionRunTable.id))
    .limit(1);
  return { id: checklist.id, name: checklist.name, run: run ?? null };
}

async function inspectionProblems(
  executor: Executor,
  operation: WorkOrderOperationRow,
): Promise<PostingProblem[]> {
  const inspection = await operationInspection(executor, operation);
  if (!inspection) return [];
  const { run, name } = inspection;
  const over = run?.status === "completed";
  if (over && run?.outcome !== "fail") return [];
  return [
    {
      code: over ? "inspection_failed" : "inspection_open",
      severity: "block",
      message: over
        ? `The inspection "${name}" failed.`
        : `The inspection "${name}" has to be done first.`,
      values: { name },
      target: { type: "work_order_operation", id: operation.id },
    },
  ];
}

/** Why the operation's steps or its inspection keep it open. */
export async function checkProblems(
  executor: Executor,
  operation: WorkOrderOperationRow,
): Promise<PostingProblem[]> {
  return [
    ...(await stepProblems(executor, operation)),
    ...(await inspectionProblems(executor, operation)),
  ];
}
