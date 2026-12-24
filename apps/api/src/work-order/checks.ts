import { compareDecimal, roundDecimal } from "@margaya/apps";
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import {
  inspectionLotTable,
  itemMethodOperationTable,
  itemTable,
  projectTable,
  taskTable,
  timeEntryTable,
  workCenterTable,
  workInstructionTable,
  workInstructionVersionTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { checkProblems } from "../production-floor/checks";
import { subtract } from "../production-floor/progress";
import { loadOrderOperations } from "../production-floor/reports";
import type { PostingProblem } from "../utils/posting";
import {
  instructionFinishProblems,
  publishedVersions,
} from "../work-instruction/service";
import {
  recordCloseProblems,
  writeOffProblems,
} from "../work-order-cost/ledger";
import {
  materialNotIssued,
  materialOnOrder,
  materialReleaseProblems,
} from "../work-order-material/service";
import type { WorkOrderRow } from "./service";
import { loadProductionSettings } from "./settings";

// What speaks against moving an order on, from every part of Production in
// one list. Nothing is written here: the check route, the action itself and
// the bulk release all ask the same questions.

const aboutOrder = (id: string) => ({ type: WORK_ORDER_RECORD_TYPE, id });
const aboutOperation = (id: string) => ({ type: "work_order_operation", id });

export type InstructionVersion = { operationId: string; versionId: string };

/**
 * The instruction version each operation is released with: the one that is
 * published now, whatever it was when the method was copied.
 */
async function instructionsAtRelease(
  executor: Executor,
  order: WorkOrderRow,
): Promise<{ versions: InstructionVersion[]; problems: PostingProblem[] }> {
  const rows = await executor
    .select({
      id: workOrderOperationTable.id,
      name: workOrderOperationTable.name,
      required: workOrderOperationTable.instructionRequired,
      versionId: workOrderOperationTable.instructionVersionId,
      copiedFrom: workInstructionVersionTable.instructionId,
      fromMethod: itemMethodOperationTable.workInstructionId,
    })
    .from(workOrderOperationTable)
    .leftJoin(
      workInstructionVersionTable,
      eq(
        workInstructionVersionTable.id,
        workOrderOperationTable.instructionVersionId,
      ),
    )
    .leftJoin(
      itemMethodOperationTable,
      eq(
        itemMethodOperationTable.id,
        workOrderOperationTable.methodOperationId,
      ),
    )
    .where(eq(workOrderOperationTable.workOrderId, order.id));
  const wanted = rows.flatMap((row) => {
    // Nothing was published when the method was copied: the routing still
    // says which instruction is meant. Taken off by hand, nothing is meant.
    const instructionId =
      row.copiedFrom ?? (row.required ? row.fromMethod : null);
    return instructionId ? [{ ...row, instructionId }] : [];
  });
  const published = await publishedVersions(
    executor,
    order.workspaceId,
    wanted.map((row) => row.instructionId),
  );
  const versions: InstructionVersion[] = [];
  const missing: (typeof wanted)[number][] = [];
  for (const row of wanted) {
    const now = published.get(row.instructionId);
    if (!now) missing.push(row);
    else if (now.versionId !== row.versionId) {
      versions.push({ operationId: row.id, versionId: now.versionId });
    }
  }
  const named = rows.filter(
    (row) => row.required && !wanted.some((one) => one.id === row.id),
  );
  if (missing.length === 0 && named.length === 0) {
    return { versions, problems: [] };
  }
  const names = missing.length
    ? await executor
        .select({
          id: workInstructionTable.id,
          name: workInstructionTable.name,
        })
        .from(workInstructionTable)
        .where(
          inArray(
            workInstructionTable.id,
            missing.map((row) => row.instructionId),
          ),
        )
    : [];
  return {
    versions,
    problems: [
      ...missing.map((row): PostingProblem => {
        const instruction =
          names.find(({ id }) => id === row.instructionId)?.name ?? "";
        return {
          code: row.required
            ? "instruction_not_published"
            : "instruction_missing",
          severity: row.required ? "block" : "warn",
          message: `The work instruction "${instruction}" of "${row.name}" is not published.`,
          values: { operation: row.name, instruction },
          target: aboutOperation(row.id),
        };
      }),
      ...named.map(
        (row): PostingProblem => ({
          code: "instruction_not_chosen",
          severity: "block",
          message: `"${row.name}" needs a work instruction and has none.`,
          values: { operation: row.name },
          target: aboutOperation(row.id),
        }),
      ),
    ],
  };
}

/** What has to be right, or is worth a look, before the floor sees it. */
export async function releaseProblems(
  executor: Executor,
  order: WorkOrderRow,
): Promise<{ problems: PostingProblem[]; versions: InstructionVersion[] }> {
  const [[item], closedCenters, instructions, material] = await Promise.all([
    executor
      .select({
        number: itemTable.number,
        active: itemTable.active,
        revisionStatus: itemTable.revisionStatus,
      })
      .from(itemTable)
      .where(eq(itemTable.id, order.itemId)),
    executor
      .select({
        id: workOrderOperationTable.id,
        operation: workOrderOperationTable.name,
        workCenter: workCenterTable.name,
      })
      .from(workOrderOperationTable)
      .innerJoin(
        workCenterTable,
        eq(workCenterTable.id, workOrderOperationTable.workCenterId),
      )
      .where(
        and(
          eq(workOrderOperationTable.workOrderId, order.id),
          eq(workCenterTable.active, false),
        ),
      ),
    instructionsAtRelease(executor, order),
    materialReleaseProblems(executor, order),
  ]);
  const problems: PostingProblem[] = [...instructions.problems, ...material];
  if (item && (!item.active || item.revisionStatus === "obsolete")) {
    problems.push({
      code: "item_not_in_use",
      severity: "warn",
      message: `${item.number} is not in use any more.`,
      values: { item: item.number },
      target: aboutOrder(order.id),
    });
  } else if (item?.revisionStatus === "draft") {
    problems.push({
      code: "item_not_released",
      severity: "warn",
      message: `${item.number} is still a draft revision.`,
      values: { item: item.number },
      target: aboutOrder(order.id),
    });
  }
  for (const row of closedCenters) {
    problems.push({
      code: "work_center_inactive",
      severity: "warn",
      message: `"${row.operation}" is planned at ${row.workCenter}, which is not in use.`,
      values: { operation: row.operation, workCenter: row.workCenter },
      target: aboutOperation(row.id),
    });
  }
  return { problems, versions: instructions.versions };
}

/** Somebody is timing work on the order; ending the order ends that too. */
async function runningProblems(
  executor: Executor,
  order: WorkOrderRow,
): Promise<PostingProblem[]> {
  const [running] = await executor
    .select({ value: count() })
    .from(timeEntryTable)
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, timeEntryTable.operationId),
    )
    .where(
      and(
        eq(workOrderOperationTable.workOrderId, order.id),
        isNull(timeEntryTable.endTime),
      ),
    );
  if (!running || running.value === 0) return [];
  return [
    {
      code: "operations_running",
      severity: "warn",
      message: "Work is still running on this order. Going ahead stops it.",
      values: { count: running.value },
      target: aboutOrder(order.id),
    },
  ];
}

/** Why an order can't be called finished, or what is odd about it. */
export async function completeProblems(
  executor: Executor,
  order: WorkOrderRow,
  input: { overrideReason?: string | null; shortReason?: string | null },
): Promise<PostingProblem[]> {
  const settings = await loadProductionSettings(executor, order.workspaceId);
  const { operations } = await loadOrderOperations(executor, order.id);
  const values = {
    completed: roundDecimal(order.completedQuantity),
    quantity: roundDecimal(order.quantity),
  };
  if (compareDecimal(order.completedQuantity, "0") <= 0) {
    return [
      {
        code: "nothing_completed",
        severity: "block",
        message:
          "No good pieces were reported. Report them first, or cancel the order.",
        values,
        target: aboutOrder(order.id),
      },
    ];
  }
  const problems = await runningProblems(executor, order);
  const open = operations.filter(
    ({ status }) => status !== "done" && status !== "cancelled",
  );
  // Someone who may edit the order passes an open instruction by saying why.
  // What else would stop them becomes a warning, so they still see it.
  const passed = Boolean(input.overrideReason?.trim());
  const rest: PostingProblem[] = [];
  const short = subtract(order.quantity, order.completedQuantity);
  if (compareDecimal(short, "0") > 0) {
    rest.push({
      code: "complete_short",
      severity: settings.finishShort,
      message: `${values.completed} of ${values.quantity} pieces are finished.`,
      values: { ...values, short },
      target: aboutOrder(order.id),
    });
  }
  for (const operation of open) {
    rest.push(
      ...(await checkProblems(executor, operation)),
      ...(passed
        ? []
        : await instructionFinishProblems(executor, operation.id)),
    );
  }
  return [
    ...problems,
    ...rest.map((problem) =>
      passed ? { ...problem, severity: "warn" as const } : problem,
    ),
  ];
}

/** What closing for good leaves behind. */
export async function closeProblems(
  executor: Executor,
  order: WorkOrderRow,
): Promise<PostingProblem[]> {
  const problems = await recordCloseProblems(executor, order);
  const waiting = subtract(order.completedQuantity, order.receivedQuantity);
  if (compareDecimal(waiting, "0") > 0) {
    problems.push({
      code: "output_not_received",
      severity: "warn",
      message: `${waiting} finished pieces are not received yet. They can't be received once the order is closed.`,
      values: { quantity: waiting },
      target: aboutOrder(order.id),
    });
  }
  const unissued = await materialNotIssued(executor, order);
  if (unissued > 0) {
    problems.push({
      code: "material_not_issued",
      severity: "warn",
      message:
        "Less material is issued than the finished pieces used. Nothing can be issued once the order is closed.",
      values: { count: unissued },
      target: aboutOrder(order.id),
    });
  }
  // Closing decides nothing about the goods: they go on waiting for it.
  const lot = await openFinalLot(executor, order.id);
  if (lot) {
    problems.push({
      code: "final_inspection_open",
      severity: "warn",
      message: `The final inspection ${lot.number} is still open. The finished goods wait for it, also after the order is closed.`,
      values: { lot: lot.number },
      target: { type: "inspection_lot", id: lot.id },
    });
  }
  return problems;
}

async function openFinalLot(executor: Executor, orderId: string) {
  const [lot] = await executor
    .select({ id: inspectionLotTable.id, number: inspectionLotTable.number })
    .from(inspectionLotTable)
    .where(
      and(
        eq(inspectionLotTable.workOrderId, orderId),
        eq(inspectionLotTable.source, "final"),
        inArray(inspectionLotTable.status, [
          "pending",
          "in_progress",
          "in_review",
        ]),
      ),
    )
    .limit(1);
  return lot ?? null;
}

/** What cancelling leaves behind. A draft leaves nothing. */
export async function cancelProblems(
  executor: Executor,
  order: WorkOrderRow,
): Promise<PostingProblem[]> {
  if (order.status === "draft") return [];
  const [running, material, [children], writtenOff] = await Promise.all([
    runningProblems(executor, order),
    materialOnOrder(executor, order.id),
    executor
      .select({ value: count() })
      .from(workOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(
        and(
          eq(workOrderTable.parentWorkOrderId, order.id),
          inArray(workOrderTable.status, [
            "draft",
            "released",
            "in_progress",
            "paused",
          ]),
          isNull(taskTable.deletedAt),
          isNull(projectTable.deletedAt),
        ),
      ),
    writeOffProblems(executor, order),
  ]);
  const problems = [...running, ...writtenOff];
  if (material.length > 0) {
    problems.push({
      code: "material_still_out",
      severity: "warn",
      message:
        "Material is still out on this order. Return what is left first, or it counts as used.",
      values: { count: material.length },
      target: aboutOrder(order.id),
    });
  }
  if (compareDecimal(order.receivedQuantity, "0") > 0) {
    const received = roundDecimal(order.receivedQuantity);
    problems.push({
      code: "output_already_received",
      severity: "warn",
      message: `${received} finished pieces were received and stay in stock.`,
      values: { quantity: received },
      target: aboutOrder(order.id),
    });
  }
  if (children && children.value > 0) {
    problems.push({
      code: "child_orders_open",
      severity: "warn",
      message: "Orders made for this one are still open. They go on.",
      values: { count: children.value },
      target: aboutOrder(order.id),
    });
  }
  return problems;
}
