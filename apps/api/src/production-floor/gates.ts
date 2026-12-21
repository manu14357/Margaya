import { and, eq, inArray, ne, sql } from "drizzle-orm";
import {
  lotTable,
  maintenanceOrderTable,
  maintenanceOrderWorkCenterTable,
  supplierTable,
  taskTable,
  workCenterTable,
  workOrderDependencyTable,
  workOrderOperationTable,
  workOrderOutsideTable,
  workOrderUnitTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { heldDownSql, openOrderTaskSql } from "../maintenance/down-state";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import type { PostingProblem } from "../utils/posting";
import type {
  WorkOrderOperationRow,
  WorkOrderRow,
} from "../work-order/service";
import type { ProductionSettings } from "../work-order/settings";
import { isRunning } from "../work-order/status";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";

// Why work at an operation can't start or go on. The floor screens show the
// same list before anyone presses a button.

export type Place = { order: WorkOrderRow; operation: WorkOrderOperationRow };

const about = (operation: { id: string }) => ({
  type: "work_order_operation",
  id: operation.id,
});

function orderProblem(
  order: Pick<WorkOrderRow, "id" | "number" | "status">,
): PostingProblem | null {
  if (isRunning(order.status)) return null;
  const base = {
    severity: "block" as const,
    values: { number: order.number, status: order.status },
    target: { type: "work_order", id: order.id },
  };
  if (order.status === "draft") {
    return {
      ...base,
      code: "order_not_released",
      message: `${order.number} is not released yet.`,
    };
  }
  if (order.status === "paused") {
    return {
      ...base,
      code: "order_paused",
      message: `${order.number} is paused. Resume it first.`,
    };
  }
  return {
    ...base,
    code: "order_finished",
    message: `${order.number} is ${order.status}.`,
  };
}

/** The order is on the floor and the operation is not over. */
export function stateProblems({ order, operation }: Place): PostingProblem[] {
  const ofOrder = orderProblem(order);
  const problems = ofOrder ? [ofOrder] : [];
  if (operation.status === "done" || operation.status === "cancelled") {
    const done = operation.status === "done";
    problems.push({
      code: done ? "operation_finished" : "operation_cancelled",
      severity: "block",
      message: `"${operation.name}" is ${done ? "finished" : "cancelled"}.`,
      values: { operation: operation.name },
      target: about(operation),
    });
  }
  return problems;
}

/** The operations before this one that are not done. */
export async function waitingProblems(
  executor: Executor,
  { operation }: Place,
  settings: Pick<ProductionSettings, "startEarly">,
): Promise<PostingProblem[]> {
  if (operation.status !== "waiting") return [];
  const before = await executor
    .select({ name: workOrderOperationTable.name })
    .from(workOrderDependencyTable)
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, workOrderDependencyTable.dependsOnId),
    )
    .where(
      and(
        eq(workOrderDependencyTable.operationId, operation.id),
        ne(workOrderOperationTable.status, "done"),
        ne(workOrderOperationTable.status, "cancelled"),
      ),
    )
    .orderBy(workOrderOperationTable.position);
  if (before.length === 0) return [];
  const names = before.map(({ name }) => name).join(", ");
  return [
    {
      code: "operation_waiting",
      severity: settings.startEarly,
      message: `Not done yet before "${operation.name}": ${names}.`,
      values: { operation: operation.name, before: names },
      target: about(operation),
    },
  ];
}

/** SQL: the work center of the query is down. */
export const downSql = sql<boolean>`${heldDownSql(workCenterTable.id)}`;

const plannedWorkRuns = sql`exists (
  select 1 from ${maintenanceOrderTable}
  inner join ${taskTable} on ${taskTable.id} = ${maintenanceOrderTable.taskId}
  where ${maintenanceOrderTable.impact} = 'planned'
    and ${maintenanceOrderTable.actualStart} is not null
    and ${maintenanceOrderTable.actualEnd} is null
    and ${openOrderTaskSql}
    and (
      ${maintenanceOrderTable.workCenterId} = ${workCenterTable.id}
      or exists (
        select 1 from ${maintenanceOrderWorkCenterTable}
        where ${maintenanceOrderWorkCenterTable.orderId} = ${maintenanceOrderTable.id}
          and ${maintenanceOrderWorkCenterTable.workCenterId} = ${workCenterTable.id}
      )
    )
)`;

/**
 * SQL: planned maintenance of it has started and not ended. Nested, so that
 * a select from work centers alone keeps the table names in it.
 */
export const maintainedSql = sql<boolean>`${plannedWorkRuns}`;

/** The machine is down, or someone is maintaining it now. */
export async function workCenterProblems(
  executor: Executor,
  workspaceId: string,
  workCenterId: string | null,
): Promise<PostingProblem[]> {
  if (
    !workCenterId ||
    !(await isWorkspaceAppEnabled(workspaceId, MAINTENANCE_APP_KEY))
  ) {
    return [];
  }
  const [row] = await executor
    .select({
      name: workCenterTable.name,
      down: downSql,
      maintained: maintainedSql,
    })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.id, workCenterId),
        eq(workCenterTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row || (!row.down && !row.maintained)) return [];
  return [
    {
      code: row.down ? "work_center_down" : "work_center_in_maintenance",
      severity: row.down ? "block" : "warn",
      message: row.down
        ? `${row.name} is down for maintenance.`
        : `${row.name} is being maintained now.`,
      values: { workCenter: row.name },
      target: { type: "work_center", id: workCenterId },
    },
  ];
}

/**
 * Lots the order makes that are held or rejected. Work stops only when no
 * unit is left to work on; a report on a held unit is refused by itself.
 */
export async function heldUnitProblems(
  executor: Executor,
  order: Pick<WorkOrderRow, "id">,
): Promise<PostingProblem[]> {
  const units = await executor
    .select({ number: lotTable.number, status: lotTable.status })
    .from(workOrderUnitTable)
    .innerJoin(lotTable, eq(lotTable.id, workOrderUnitTable.lotId))
    .where(
      and(
        eq(workOrderUnitTable.workOrderId, order.id),
        inArray(workOrderUnitTable.status, ["planned", "in_progress"]),
      ),
    );
  const held = units.filter((unit) => unit.status !== "available");
  if (held.length === 0 || held.length < units.length) return [];
  const numbers = held
    .slice(0, 5)
    .map((unit) => unit.number)
    .join(", ");
  return [
    {
      code: "lot_on_hold",
      severity: "block",
      message: `On hold: ${numbers}.`,
      values: { numbers, count: held.length },
      target: { type: "work_order", id: order.id },
    },
  ];
}

/** Everything that keeps a timer at the operation from starting. */
export async function startProblems(
  executor: Executor,
  place: Place,
  settings: Pick<ProductionSettings, "startEarly">,
): Promise<PostingProblem[]> {
  const state = stateProblems(place);
  if (state.length > 0) return state;
  return [
    ...(await waitingProblems(executor, place, settings)),
    ...(await workCenterProblems(
      executor,
      place.order.workspaceId,
      place.operation.workCenterId,
    )),
    ...(await heldUnitProblems(executor, place.order)),
    ...(await outsideProblems(executor, place.operation)),
  ];
}

/**
 * Work a supplier has can't start in house; receiving its purchase
 * order reports the pieces. Taking it back in house frees it.
 */
export async function outsideProblems(
  executor: Executor,
  operation: Pick<WorkOrderOperationRow, "id">,
): Promise<PostingProblem[]> {
  const [out] = await executor
    .select({ supplier: supplierTable.name })
    .from(workOrderOutsideTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, workOrderOutsideTable.supplierId),
    )
    .where(
      and(
        eq(workOrderOutsideTable.operationId, operation.id),
        eq(workOrderOutsideTable.status, "ordered"),
      ),
    )
    .limit(1);
  if (!out) return [];
  return [
    {
      code: "operation_outside",
      severity: "block",
      message: `${out.supplier} does this work. Receiving the purchase order reports the pieces.`,
      values: { supplier: out.supplier },
      target: about(operation),
    },
  ];
}
