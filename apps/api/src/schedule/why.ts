import { roundDecimal } from "@margaya/apps";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { workCenterHours } from "../calendar/service";
import db from "../database";
import {
  projectTable,
  scheduleOperationTable,
  taskTable,
  userTable,
  workOrderDependencyTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { loadStockItems } from "../inventory/catalog";
import { notHiddenProject } from "../project/visibility";
import { qualifiedFor } from "./compute";
import { loadScheduleFacts } from "./load";
import {
  operationRow,
  type PlanReader,
  planOrder,
  shapeOperations,
} from "./plan-view";

// Everything one operation's place in the plan comes from.

const operations = workOrderOperationTable;
const orders = workOrderTable;

/** The steps it waits for: its own order's, and orders that make its parts. */
async function stepsBefore(
  reader: PlanReader,
  operation: { id: string; workOrderId: string },
  dependsOn: readonly string[],
) {
  const own = await db
    .select({ id: workOrderDependencyTable.dependsOnId })
    .from(workOrderDependencyTable)
    .where(eq(workOrderDependencyTable.operationId, operation.id));
  const ids = [...new Set([...own.map(({ id }) => id), ...dependsOn])];
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: operations.id,
      name: operations.name,
      status: operations.status,
      finishedAt: operations.finishedAt,
      end: scheduleOperationTable.projectedEndAt,
      orderId: orders.id,
      number: orders.number,
    })
    .from(operations)
    .innerJoin(orders, eq(orders.id, operations.workOrderId))
    .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(
      scheduleOperationTable,
      eq(scheduleOperationTable.operationId, operations.id),
    )
    .where(
      and(
        inArray(operations.id, ids),
        isNull(projectTable.deletedAt),
        notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
      ),
    )
    .orderBy(asc(orders.number), asc(operations.position), asc(operations.id));
  return rows
    .filter(({ status }) => status !== "cancelled")
    .map((row) => ({
      id: row.id,
      name: row.name,
      end: row.status === "done" ? row.finishedAt : row.end,
      done: row.status === "done",
      order:
        row.orderId === operation.workOrderId
          ? null
          : { id: row.orderId, number: row.number },
    }));
}

export async function operationWhy(
  reader: PlanReader & { stock: boolean },
  operationId: string,
) {
  const { workspaceId } = reader;
  const row = await operationRow(workspaceId, operationId);
  const order = row && (await planOrder(workspaceId, row.row.workOrderId));
  if (!row || !order) {
    throw new HTTPException(404, { message: "Operation not found" });
  }
  const now = Date.now();
  const [shaped] = await shapeOperations(reader, [row], now);
  if (!shaped) throw new HTTPException(404, { message: "Operation not found" });
  // The same reading the plan makes, so the sheet never tells another story.
  const facts = await loadScheduleFacts(db, {
    workspaceId,
    now,
    alsoOrderId: order.id,
  });
  const fact = facts.operations.find(({ id }) => id === operationId);
  const workCenterId = shaped.workCenterId;
  const center = workCenterId
    ? (
        await workCenterHours(db, {
          workspaceId,
          workCenterIds: [workCenterId],
        })
      ).get(workCenterId)
    : undefined;
  const able =
    fact && workCenterId
      ? qualifiedFor(facts, fact, workCenterId, shaped.start?.getTime() ?? now)
      : null;
  const gaps = reader.stock
    ? facts.gaps.filter((gap) => gap.operationId === operationId)
    : [];
  const items = await loadStockItems(
    db,
    workspaceId,
    gaps.map(({ itemId }) => itemId),
  );
  const setup = Number(row.row.setupMinutes);
  const run = Number(row.row.runMinutes) * Number(row.row.targetQuantity);
  return {
    ...shaped,
    order,
    workCenter: center
      ? {
          id: center.id,
          name: center.name,
          hoursFrom: center.from,
          hours:
            center.shifts.length > 0
              ? center.shifts.map(({ name, start, end, days }) => ({
                  name,
                  start,
                  end,
                  days: [...days],
                }))
              : center.hours.map(({ start, end, days }) => ({
                  name: null,
                  start,
                  end,
                  days: [...days],
                })),
        }
      : null,
    setupMinutes: Math.round(setup),
    runMinutes: Math.round(run),
    workMinutes: Math.round(setup + run),
    before: await stepsBefore(reader, row.row, fact?.dependsOn ?? []),
    qualified: able
      ? able.length > 0
        ? await db
            .select({ id: userTable.id, name: userTable.name })
            .from(userTable)
            .where(inArray(userTable.id, able))
            .orderBy(asc(userTable.name))
        : []
      : null,
    material: gaps.flatMap((gap) => {
      const item = items.get(gap.itemId);
      return item
        ? {
            item: { id: item.id, number: item.number, name: item.name },
            short: roundDecimal(gap.short),
            unit: item.unitCode,
            expectedOn: gap.expectedOn,
          }
        : [];
    }),
  };
}
