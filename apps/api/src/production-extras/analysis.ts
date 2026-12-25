import { and, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import {
  itemTable,
  processTable,
  projectTable,
  taskTable,
  timeEntryTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { notHiddenProject } from "../project/visibility";

// How long operations take against plan, across finished orders. Per
// operation (its process, else its name): the spread of actual minutes as a
// box plot, and planned against actual per order. Hours only; no person,
// no rate, no cost.

export type BoxStats = {
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
};

const round = (value: number) => Math.round(value * 10) / 10;

/** Quartiles by linear interpolation; null for no values. */
export function boxStats(values: readonly number[]): BoxStats | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => {
    const index = (sorted.length - 1) * p;
    const low = Math.floor(index);
    const high = Math.ceil(index);
    const lowValue = sorted[low] ?? 0;
    const highValue = sorted[high] ?? lowValue;
    return lowValue + (highValue - lowValue) * (index - low);
  };
  return {
    min: round(sorted[0] ?? 0),
    q1: round(at(0.25)),
    median: round(at(0.5)),
    q3: round(at(0.75)),
    max: round(sorted[sorted.length - 1] ?? 0),
  };
}

export const MAX_ANALYSIS_ORDERS = 50;

export async function timeAnalysis(
  executor: Executor,
  reader: { workspaceId: string; hiddenProjectIds: readonly string[] },
  filter: { itemId?: string; days: number },
) {
  const since = new Date(Date.now() - filter.days * 86_400_000);
  // Setup, then the longer of the people's and the machine's time: somebody
  // attending a running machine is not twice as long, and a machine that runs
  // alone still took its time.
  const secondsOf = (kind: "setup" | "labour" | "machine") =>
    sql`coalesce(sum(${timeEntryTable.duration}) filter (where ${timeEntryTable.workKind} = ${kind}), 0)`;
  const actual = sql<number>`(select ${secondsOf("setup")} + greatest(${secondsOf("labour")}, ${secondsOf("machine")}) from ${timeEntryTable} where ${timeEntryTable.operationId} = ${workOrderOperationTable.id})::float / 60`;
  const rows = await executor
    .select({
      key: sql<string>`coalesce(${workOrderOperationTable.processId}, lower(trim(${workOrderOperationTable.name})))`,
      name: sql<string>`coalesce(${processTable.name}, ${workOrderOperationTable.name})`,
      workOrderId: workOrderTable.id,
      workOrderNumber: workOrderTable.number,
      itemNumber: itemTable.number,
      planned: sql<number>`(coalesce(${workOrderOperationTable.setupMinutes}, 0) + coalesce(${workOrderOperationTable.runMinutes}, 0) * ${workOrderOperationTable.targetQuantity})::float`,
      actual,
      finishedAt: workOrderOperationTable.finishedAt,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .innerJoin(itemTable, eq(itemTable.id, workOrderTable.itemId))
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(
      processTable,
      eq(processTable.id, workOrderOperationTable.processId),
    )
    .where(
      and(
        eq(workOrderTable.workspaceId, reader.workspaceId),
        inArray(workOrderOperationTable.status, ["done"]),
        gte(workOrderOperationTable.finishedAt, since),
        isNull(workOrderOperationTable.reworkOfId),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
        notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
        filter.itemId ? eq(workOrderTable.itemId, filter.itemId) : undefined,
      ),
    )
    .orderBy(workOrderOperationTable.finishedAt)
    .limit(5000);
  const groups = new Map<string, { name: string; orders: typeof rows }>();
  for (const row of rows) {
    const group = groups.get(row.key) ?? { name: row.name, orders: [] };
    group.orders.push(row);
    groups.set(row.key, group);
  }
  return {
    operations: [...groups.entries()]
      .map(([key, group]) => {
        const actuals = group.orders.map((o) => Number(o.actual));
        const planned = group.orders.map((o) => Number(o.planned));
        const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
        return {
          key,
          name: group.name,
          count: group.orders.length,
          box: boxStats(actuals),
          plannedTotal: round(sum(planned)),
          actualTotal: round(sum(actuals)),
          orders: group.orders.slice(-MAX_ANALYSIS_ORDERS).map((o) => ({
            workOrderId: o.workOrderId,
            workOrderNumber: o.workOrderNumber,
            itemNumber: o.itemNumber,
            planned: round(Number(o.planned)),
            actual: round(Number(o.actual)),
            finishedAt: o.finishedAt?.toISOString() ?? null,
          })),
        };
      })
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}
