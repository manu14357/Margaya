import { asc, eq, inArray } from "drizzle-orm";
import db from "../database";
import {
  projectTable,
  scheduleOrderTable,
  taskTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { notifySystem } from "../notification/system";
import type { WorkOrderEvent } from "../production/types";
import { usersWhoCanSeeProject } from "../project/visibility";
import { assigneesOfTasks } from "../task/assignees";
import { memberIdsWith } from "../utils/member-ids-with";
import { group, inChunks } from "./group";
import { SCHEDULE_EVENTS } from "./types";

// Tells once when the plan says an order will be late, and once when it will
// be on time again. Rules and webhooks hear about each order; a person gets
// one notice per plan, however many of their orders turned.

export const ORDERS_LATE_TYPE = "work_orders_late";
export const ORDERS_ON_TIME_TYPE = "work_orders_back_on_time";

/** Days and times only: no cost and no reason. */
export type LatenessEvent = WorkOrderEvent & {
  schedule: { dueDate: string | null; projectedEnd: string | null };
};

type TurnedOrder = {
  id: string;
  number: string;
  status: string;
  dueDate: string | null;
  projectedEnd: Date | null;
  taskId: string;
  projectId: string;
};

function loadTurned(ids: readonly string[]): Promise<TurnedOrder[]> {
  return inChunks(ids, (chunk) =>
    db
      .select({
        id: workOrderTable.id,
        number: workOrderTable.number,
        status: workOrderTable.status,
        dueDate: workOrderTable.dueDate,
        projectedEnd: scheduleOrderTable.projectedEndAt,
        taskId: taskTable.id,
        projectId: projectTable.id,
      })
      .from(workOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .innerJoin(
        scheduleOrderTable,
        eq(scheduleOrderTable.workOrderId, workOrderTable.id),
      )
      .where(inArray(workOrderTable.id, chunk))
      .orderBy(asc(workOrderTable.dueDate), asc(workOrderTable.number)),
  );
}

/**
 * Who hears about which orders: the people the order's task is given to, or
 * the planners when it is given to nobody. Only who may read the plan and
 * sees the project.
 */
async function recipients(
  workspaceId: string,
  orders: readonly TurnedOrder[],
): Promise<Map<string, TurnedOrder[]>> {
  const readers = new Set(
    await memberIdsWith(workspaceId, {
      schedule: ["read"],
      work_order: ["read"],
    }),
  );
  const planners = await memberIdsWith(workspaceId, {
    schedule: ["update"],
    work_order: ["read"],
  });
  const assignees = await assigneesOfTasks(orders.map(({ taskId }) => taskId));
  const told = new Map<string, TurnedOrder[]>();
  for (const [projectId, ofProject] of group(
    orders,
    (order) => order.projectId,
  )) {
    const seeing = new Set(
      await usersWhoCanSeeProject(projectId, [...readers]),
    );
    for (const order of ofProject) {
      const own = (assignees.get(order.taskId) ?? []).filter((id) =>
        seeing.has(id),
      );
      for (const userId of own.length > 0
        ? own
        : planners.filter((id) => seeing.has(id))) {
        told.set(userId, [...(told.get(userId) ?? []), order]);
      }
    }
  }
  return told;
}

async function tell(
  workspaceId: string,
  ids: readonly string[],
  late: boolean,
): Promise<void> {
  const orders = await loadTurned(ids);
  if (orders.length === 0) return;
  for (const order of orders) {
    const event: LatenessEvent = {
      workspaceId,
      projectId: order.projectId,
      taskId: order.taskId,
      userId: null,
      workOrder: { id: order.id, number: order.number, status: order.status },
      schedule: {
        dueDate: order.dueDate,
        projectedEnd: order.projectedEnd?.toISOString() ?? null,
      },
    };
    await publishEvent(
      late ? SCHEDULE_EVENTS.orderLate : SCHEDULE_EVENTS.orderBackOnTime,
      event,
    );
  }
  for (const [userId, own] of await recipients(workspaceId, orders)) {
    const [first] = own;
    if (!first) continue;
    const one = own.length === 1;
    await notifySystem({
      userId,
      type: late ? ORDERS_LATE_TYPE : ORDERS_ON_TIME_TYPE,
      // English fallbacks for email and digests; the web renders the type.
      title: late
        ? one
          ? `${first.number} is going to be late`
          : `${own.length} work orders are going to be late`
        : one
          ? `${first.number} is back on time`
          : `${own.length} work orders are back on time`,
      content: late
        ? one
          ? `The plan finishes it after its due date, ${first.dueDate}.`
          : `The first is ${first.number}, due ${first.dueDate}.`
        : "The plan finishes in time again.",
      eventData: {
        workspaceId,
        workOrderId: one ? first.id : null,
        orderNumber: first.number,
        dueDate: first.dueDate,
        count: own.length,
      },
      resourceId: workspaceId,
      resourceType: "workspace",
      actorId: null,
    });
  }
}

export async function announceLateness(
  workspaceId: string,
  turned: { turnedLate: readonly string[]; backOnTime: readonly string[] },
): Promise<void> {
  await tell(workspaceId, turned.turnedLate, true);
  await tell(workspaceId, turned.backOnTime, false);
}
