import { and, eq, inArray, isNull, or } from "drizzle-orm";
import {
  maintenanceOrderTable,
  maintenanceOrderWorkCenterTable,
  projectTable,
  taskTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { openOrderTaskSql } from "../maintenance/down-state";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { group } from "./group";

// When maintenance takes a work center out of use: while a fault holds it
// down, while planned work on it goes on, and in the planned window of work
// that needs it stopped.

export type Closure = {
  workCenterId: string;
  /** Milliseconds. */
  start: number;
  end: number;
  kind: "down" | "maintenance";
  /** Nobody said when it ends: it lasts to the end of what is planned. */
  openEnded: boolean;
  orderId: string;
  number: string;
  projectId: string;
};

type ClosingOrder = Pick<
  typeof maintenanceOrderTable.$inferSelect,
  | "impact"
  | "takesOffline"
  | "plannedStart"
  | "plannedEnd"
  | "actualStart"
  | "actualEnd"
  | "createdAt"
>;

/** Pure: the stretch an open order closes; null when it closes nothing. */
export function closedBy(
  order: ClosingOrder,
  now: number,
  horizon: number,
): Pick<Closure, "start" | "end" | "kind" | "openEnded"> | null {
  const down = order.impact === "down";
  const plannedEnd = order.plannedEnd?.getTime() ?? null;
  const endsLater = plannedEnd !== null && plannedEnd > now;
  // The same cases in which the floor refuses to start work.
  const goesOn =
    down ||
    (order.impact === "planned" &&
      order.actualStart !== null &&
      order.actualEnd === null);
  if (goesOn) {
    const since = order.actualStart ?? order.createdAt;
    return {
      start: Math.min(since.getTime(), now),
      end: endsLater ? plannedEnd : horizon,
      kind: down ? "down" : "maintenance",
      openEnded: !endsLater,
    };
  }
  if (!order.takesOffline || order.actualEnd || !order.plannedStart) {
    return null;
  }
  return endsLater
    ? {
        start: order.plannedStart.getTime(),
        end: plannedEnd,
        kind: "maintenance",
        openEnded: false,
      }
    : null;
}

/** Per work center, by start. Nothing while the Maintenance app is off. */
export async function loadClosures(
  executor: Executor,
  input: { workspaceId: string; now: number; horizon: number },
): Promise<Map<string, Closure[]>> {
  const { workspaceId, now, horizon } = input;
  if (!(await isWorkspaceAppEnabled(workspaceId, MAINTENANCE_APP_KEY))) {
    return new Map();
  }
  const orders = maintenanceOrderTable;
  const rows = await executor
    .select({ order: orders, projectId: taskTable.projectId })
    .from(orders)
    .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(orders.workspaceId, workspaceId),
        or(
          inArray(orders.impact, ["down", "planned"]),
          eq(orders.takesOffline, true),
        ),
        openOrderTaskSql,
        isNull(projectTable.deletedAt),
      ),
    );
  const closing = rows.flatMap(({ order, projectId }) => {
    const closed = closedBy(order, now, horizon);
    return closed && closed.start < horizon
      ? [{ order, projectId, closed }]
      : [];
  });
  if (closing.length === 0) return new Map();
  const more = maintenanceOrderWorkCenterTable;
  const extra = group(
    await executor
      .select()
      .from(more)
      .where(
        inArray(
          more.orderId,
          closing.map(({ order }) => order.id),
        ),
      ),
    ({ orderId }) => orderId,
  );
  const closures = closing.flatMap(({ order, projectId, closed }) => {
    const places = (extra.get(order.id) ?? []).map((row) => row.workCenterId);
    if (order.workCenterId) places.push(order.workCenterId);
    return [...new Set(places)].map((workCenterId) => ({
      workCenterId,
      orderId: order.id,
      number: order.number,
      projectId,
      ...closed,
    }));
  });
  closures.sort(
    (a, b) =>
      a.start - b.start || b.end - a.end || (a.orderId < b.orderId ? -1 : 1),
  );
  return group(closures, ({ workCenterId }) => workCenterId);
}
