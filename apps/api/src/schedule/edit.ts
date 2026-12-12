import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type ScheduleDeadline,
  scheduleOperationTable,
  scheduleOrderTable,
  scheduleSettingsTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  HORIZON_DAYS,
  loadScheduleSettings,
  type ScheduleSettings,
} from "./load";
import { publishScheduleChange } from "./platform";
import { requestReplan } from "./service";
import { SCHEDULE_SETTINGS_EVENT, type ScheduleSettingsEvent } from "./types";

// What people tell the plan: the settings, how much a due date matters, a
// pinned start and a target. None of it is written on the work order.

const FINISHED = ["completed", "closed", "cancelled"];
const DAY_MS = 86_400_000;
/** Between choosing a time and sending it, the clock moves on. */
const JUST_NOW_MS = 10 * 60_000;

export async function saveScheduleSettings(
  workspaceId: string,
  userId: string,
  input: Partial<ScheduleSettings>,
): Promise<ScheduleSettings> {
  const before = await loadScheduleSettings(db, workspaceId);
  const changed = (Object.keys(input) as (keyof ScheduleSettings)[]).filter(
    (key) => input[key] !== undefined && input[key] !== before[key],
  );
  if (changed.length === 0) return before;
  const set = Object.fromEntries(changed.map((key) => [key, input[key]]));
  await db
    .insert(scheduleSettingsTable)
    .values({ workspaceId, updatedBy: userId, ...set })
    .onConflictDoUpdate({
      target: scheduleSettingsTable.workspaceId,
      set: { ...set, updatedBy: userId, updatedAt: new Date() },
    });
  const event: ScheduleSettingsEvent = { workspaceId, userId, changed };
  await publishEvent(SCHEDULE_SETTINGS_EVENT, event);
  await publishScheduleChange({
    workspaceId,
    recordType: "schedule",
    recordId: workspaceId,
  });
  await requestReplan(null, workspaceId, { reason: "settings" });
  return loadScheduleSettings(db, workspaceId);
}

export async function updatePlannedOperation(
  workspaceId: string,
  operationId: string,
  input: { needBy?: Date | null; pinnedStart?: Date | null },
): Promise<void> {
  const [row] = await db
    .select({
      status: workOrderOperationTable.status,
      orderId: workOrderTable.id,
      orderStatus: workOrderTable.status,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .where(
      and(
        eq(workOrderOperationTable.id, operationId),
        eq(workOrderOperationTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Operation not found" });
  if (
    row.status === "done" ||
    row.status === "cancelled" ||
    FINISHED.includes(row.orderStatus)
  ) {
    throw new HTTPException(409, { message: "This operation is finished." });
  }
  const { needBy, pinnedStart } = input;
  const now = Date.now();
  const last = now + HORIZON_DAYS * DAY_MS;
  if (pinnedStart) {
    if (pinnedStart.getTime() < now - JUST_NOW_MS) {
      throw new HTTPException(400, {
        message: "pinnedStart: choose a time that is still to come",
      });
    }
    if (pinnedStart.getTime() > last) {
      throw new HTTPException(400, {
        message: `pinnedStart: at most ${HORIZON_DAYS} days ahead`,
      });
    }
  }
  const set = {
    ...(needBy !== undefined && { needBy, needByPinned: needBy !== null }),
    ...(pinnedStart !== undefined && { pinnedStartAt: pinnedStart }),
  };
  await db
    .insert(scheduleOperationTable)
    .values({ operationId, workspaceId, workOrderId: row.orderId, ...set })
    .onConflictDoUpdate({
      target: scheduleOperationTable.operationId,
      set: { ...set, updatedAt: new Date() },
    });
  await requestReplan(null, workspaceId, {
    reason: "order",
    workOrderId: row.orderId,
  });
  await publishScheduleChange({
    workspaceId,
    recordType: "schedule",
    recordId: row.orderId,
  });
}

export async function updatePlannedOrder(
  workspaceId: string,
  orderId: string,
  input: { deadline: ScheduleDeadline },
): Promise<void> {
  const [row] = await db
    .select({ status: workOrderTable.status })
    .from(workOrderTable)
    .where(
      and(
        eq(workOrderTable.id, orderId),
        eq(workOrderTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Work order not found" });
  if (FINISHED.includes(row.status)) {
    throw new HTTPException(409, { message: "This order is finished." });
  }
  await db
    .insert(scheduleOrderTable)
    .values({ workOrderId: orderId, workspaceId, deadline: input.deadline })
    .onConflictDoUpdate({
      target: scheduleOrderTable.workOrderId,
      set: { deadline: input.deadline, updatedAt: new Date() },
    });
  await requestReplan(null, workspaceId, {
    reason: "order",
    workOrderId: orderId,
  });
  await publishScheduleChange({
    workspaceId,
    recordType: "schedule",
    recordId: orderId,
  });
}
