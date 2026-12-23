import { and, asc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  scheduleOperationTable,
  scheduleRunTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { publishProductionChange } from "../production/platform";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { SCHEDULE_PUBLISHED_EVENT, type SchedulePublishedEvent } from "./types";

// The one time the schedule reaches the floor: a person gives the queues the
// plan's sequence. It writes the same ranks a supervisor sets by hand, under
// the same lock (production-floor/dispatch.ts), and nothing else.

const RANK_STEP = 1024;
const operations = workOrderOperationTable;
const planned = scheduleOperationTable;

export async function publishPlan(
  workspaceId: string,
  userId: string,
  only?: readonly string[],
): Promise<{ workCenters: number; operations: number }> {
  const centers = await db
    .select({ id: workCenterTable.id })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.workspaceId, workspaceId),
        only ? inArray(workCenterTable.id, [...only]) : undefined,
      ),
    )
    .orderBy(asc(workCenterTable.id));
  if (only && centers.length !== new Set(only).size) {
    throw new HTTPException(400, {
      message: "workCenterIds: unknown work center",
    });
  }
  const [run] = await db
    .select({ id: scheduleRunTable.id })
    .from(scheduleRunTable)
    .where(
      and(
        eq(scheduleRunTable.workspaceId, workspaceId),
        eq(scheduleRunTable.outcome, "done"),
      ),
    )
    .limit(1);
  if (!run) {
    throw new HTTPException(409, { message: "There is no plan yet." });
  }

  const changed = new Map<string, { orderId: string; count: number }>();
  for (const { id } of centers) {
    // One queue at a time, so nobody on the floor waits for all of them.
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`dispatch:${workspaceId}:${id}`}))`,
      );
      const queue = await tx
        .select({
          id: operations.id,
          orderId: operations.workOrderId,
          rank: operations.dispatchRank,
          suggested: planned.suggestedRank,
        })
        .from(operations)
        .innerJoin(
          workOrderTable,
          eq(workOrderTable.id, operations.workOrderId),
        )
        .leftJoin(
          planned,
          and(
            eq(planned.operationId, operations.id),
            eq(planned.workCenterId, operations.workCenterId),
          ),
        )
        .where(
          and(
            eq(operations.workspaceId, workspaceId),
            eq(operations.workCenterId, id),
            inArray(operations.status, [
              "waiting",
              "ready",
              "in_progress",
              "paused",
            ]),
            inArray(workOrderTable.status, [
              "released",
              "in_progress",
              "paused",
            ]),
            or(
              isNotNull(planned.suggestedRank),
              isNotNull(operations.dispatchRank),
            ),
          ),
        )
        .orderBy(asc(operations.id));
      // What has no place in the plan (a paused order) comes after the rest.
      const moved = queue
        .map((row) => ({
          ...row,
          next: row.suggested === null ? null : row.suggested * RANK_STEP,
        }))
        .filter(({ rank, next }) => rank !== next);
      for (const row of moved) {
        await tx
          .update(operations)
          // A place in the queue is not an edit of the operation.
          .set({
            dispatchRank: row.next,
            updatedAt: sql`${operations.updatedAt}`,
          })
          .where(eq(operations.id, row.id));
      }
      const [first] = moved;
      if (first) {
        changed.set(id, { orderId: first.orderId, count: moved.length });
      }
    });
  }
  for (const [workCenterId, { orderId }] of changed) {
    // One hint per queue is enough for the screens that show it.
    await publishProductionChange({
      workspaceId,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: orderId,
      workCenterId,
    });
  }
  const total = [...changed.values()].reduce(
    (sum, { count }) => sum + count,
    0,
  );
  if (changed.size > 0) {
    const event: SchedulePublishedEvent = {
      workspaceId,
      userId,
      workCenters: changed.size,
      operations: total,
    };
    await publishEvent(SCHEDULE_PUBLISHED_EVENT, event);
  }
  return { workCenters: changed.size, operations: total };
}
