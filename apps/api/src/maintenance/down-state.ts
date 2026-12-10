import { and, eq, inArray, isNotNull, type SQL, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  columnTable,
  maintenanceOrderTable,
  maintenanceOrderWorkCenterTable,
  taskTable,
  workCenterTable,
} from "../database/schema";
import { publishEvent } from "../events";

// The down state (flag only; downtime windows in schedule capacity are 5+).
// A work center is down while any open order with impact "down" names it,
// as its own work center or one of its extra ones, from the moment the order
// is raised. "Open" means the order's task is live and not in a completed or
// cancelled column. Reads derive it; `work_center.down_since` is a cache
// that only dates the state and drives the down/up events.

/** SQL: the order's task (taskTable in scope) is live and still open. */
export const openOrderTaskSql: SQL = sql`(${taskTable.deletedAt} is null and not exists (
  select 1 from ${columnTable}
  where ${columnTable.projectId} = ${taskTable.projectId}
    and ${columnTable.slug} = ${taskTable.status}
    and ${columnTable.group} in ('completed', 'cancelled')
))`;

/** SQL: `workCenterIdSql` is held down by some open "down" order. */
export function heldDownSql(
  workCenterIdSql: SQL | typeof workCenterTable.id,
): SQL {
  return sql`exists (
    select 1 from ${maintenanceOrderTable}
    inner join ${taskTable} on ${taskTable.id} = ${maintenanceOrderTable.taskId}
    where ${maintenanceOrderTable.impact} = 'down'
      and ${openOrderTaskSql}
      and (
        ${maintenanceOrderTable.workCenterId} = ${workCenterIdSql}
        or exists (
          select 1 from ${maintenanceOrderWorkCenterTable}
          where ${maintenanceOrderWorkCenterTable.orderId} = ${maintenanceOrderTable.id}
            and ${maintenanceOrderWorkCenterTable.workCenterId} = ${workCenterIdSql}
        )
      )
  )`;
}

/** The ids of `workCenterIds` (or every one in the workspace) that are down. */
export async function downWorkCenterIds(
  workspaceId: string,
  workCenterIds?: readonly string[],
): Promise<Set<string>> {
  if (workCenterIds && workCenterIds.length === 0) return new Set();
  const rows = await db
    .select({ id: workCenterTable.id })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.workspaceId, workspaceId),
        workCenterIds
          ? inArray(workCenterTable.id, [...workCenterIds])
          : undefined,
        heldDownSql(workCenterTable.id),
      ),
    );
  return new Set(rows.map((row) => row.id));
}

/**
 * Refuses work on a down work center. Fails closed: when the state cannot be
 * read, the error propagates and the caller's action is refused, never
 * treated as "free". For the floor screens (phase 4) and any controller that
 * starts work on a work center.
 */
export async function assertWorkCenterAvailable(
  workspaceId: string,
  workCenterId: string,
): Promise<void> {
  const down = await downWorkCenterIds(workspaceId, [workCenterId]);
  if (down.has(workCenterId)) {
    throw new HTTPException(409, {
      message:
        "This work center is down for maintenance. Complete or cancel its down order first.",
    });
  }
}

/** The work centers an order names: its own and its extra ones. */
export async function workCentersOfOrders(
  orderIds: readonly string[],
): Promise<string[]> {
  if (orderIds.length === 0) return [];
  const [own, extra] = await Promise.all([
    db
      .select({ id: maintenanceOrderTable.workCenterId })
      .from(maintenanceOrderTable)
      .where(
        and(
          inArray(maintenanceOrderTable.id, [...orderIds]),
          isNotNull(maintenanceOrderTable.workCenterId),
        ),
      ),
    db
      .select({ id: maintenanceOrderWorkCenterTable.workCenterId })
      .from(maintenanceOrderWorkCenterTable)
      .where(inArray(maintenanceOrderWorkCenterTable.orderId, [...orderIds])),
  ]);
  return [
    ...new Set(
      [...own, ...extra]
        .map((row) => row.id)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
}

export type DownTransition = {
  workCenterId: string;
  down: boolean;
};

/** Pure: which cached states change given the derived ones. */
export function downTransitions(
  cached: readonly { id: string; downSince: Date | null }[],
  down: ReadonlySet<string>,
): DownTransition[] {
  const out: DownTransition[] = [];
  for (const row of cached) {
    const isDown = down.has(row.id);
    if (isDown && !row.downSince)
      out.push({ workCenterId: row.id, down: true });
    if (!isDown && row.downSince)
      out.push({ workCenterId: row.id, down: false });
  }
  return out;
}

/**
 * Brings the cached down state of `workCenterIds` in line with the orders,
 * under row locks, then publishes `maintenance.work_center_down` or
 * `maintenance.work_center_up` for each change. Called after every order
 * write and task status change that can move it.
 */
export async function refreshDownState(
  workspaceId: string,
  workCenterIds: readonly string[],
  actorId: string | null,
): Promise<DownTransition[]> {
  if (workCenterIds.length === 0) return [];
  const now = new Date();
  const transitions = await db.transaction(async (tx) => {
    const cached = await tx
      .select({ id: workCenterTable.id, downSince: workCenterTable.downSince })
      .from(workCenterTable)
      .where(
        and(
          eq(workCenterTable.workspaceId, workspaceId),
          inArray(workCenterTable.id, [...workCenterIds]),
        ),
      )
      .orderBy(workCenterTable.id)
      .for("update");
    const downRows = await tx
      .select({ id: workCenterTable.id })
      .from(workCenterTable)
      .where(
        and(
          inArray(
            workCenterTable.id,
            cached.map((row) => row.id),
          ),
          heldDownSql(workCenterTable.id),
        ),
      );
    const changes = downTransitions(
      cached,
      new Set(downRows.map((row) => row.id)),
    );
    for (const change of changes) {
      await tx
        .update(workCenterTable)
        .set({ downSince: change.down ? now : null })
        .where(eq(workCenterTable.id, change.workCenterId));
    }
    return changes;
  });
  for (const change of transitions) {
    // Ids only: names and order details stay out of the bus payload.
    if (change.down) {
      await publishEvent("maintenance.work_center_down", {
        workspaceId,
        workCenterId: change.workCenterId,
        userId: actorId,
      });
    } else {
      await publishEvent("maintenance.work_center_up", {
        workspaceId,
        workCenterId: change.workCenterId,
        userId: actorId,
      });
    }
  }
  return transitions;
}

/** Whether a register asset is down: a down order names it or its work center. */
export async function isAssetDown(
  workspaceId: string,
  assetId: string,
): Promise<boolean> {
  const [direct] = await db
    .select({ id: maintenanceOrderTable.id })
    .from(maintenanceOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
    .where(
      and(
        eq(maintenanceOrderTable.workspaceId, workspaceId),
        eq(maintenanceOrderTable.registerItemId, assetId),
        eq(maintenanceOrderTable.impact, "down"),
        openOrderTaskSql,
      ),
    )
    .limit(1);
  if (direct) return true;
  const [viaWorkCenter] = await db
    .select({ id: workCenterTable.id })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.workspaceId, workspaceId),
        eq(workCenterTable.registerItemId, assetId),
        heldDownSql(workCenterTable.id),
      ),
    )
    .limit(1);
  return Boolean(viaWorkCenter);
}
