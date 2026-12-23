import { and, eq, inArray, isNull, ne, notInArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type db from "../database";
import {
  taskTable,
  type WorkOrderStatus,
  workOrderTable,
} from "../database/schema";

// A task that carries a work order carries its materials, its time and its
// record. Only a draft's or a cancelled order's task may go to the trash.
// The trash modules import this file; keep it free of other imports.

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function refuse(order: { number: string; status: string }, project: boolean) {
  const done = order.status === "completed" || order.status === "closed";
  return new HTTPException(409, {
    message: done
      ? `This task belongs to work order ${order.number}, which is finished. Its materials, time and record stay with the task.`
      : `Work order ${order.number} ${project ? "in this project" : "of this task"} is released or running. Cancel the order first.`,
  });
}

const HELD: readonly WorkOrderStatus[] = ["released", "in_progress", "paused"];

/**
 * 409 when one of `orders` has a status in `held`. Each is locked first, so
 * a draft can't be released while its task goes. One somebody else is
 * changing right now is refused instead of waited for: that change may be
 * waiting for the task.
 */
async function assertFree(
  tx: Transaction,
  orders: readonly { id: string; number: string }[],
  held: readonly WorkOrderStatus[],
  project: boolean,
): Promise<void> {
  if (orders.length === 0) return;
  const locked = await tx
    .select({
      id: workOrderTable.id,
      number: workOrderTable.number,
      status: workOrderTable.status,
    })
    .from(workOrderTable)
    .where(
      inArray(
        workOrderTable.id,
        orders.map(({ id }) => id),
      ),
    )
    .for("update", { skipLocked: true });
  const order = locked.find(({ status }) => held.includes(status));
  if (order) throw refuse(order, project);
  const free = new Set(locked.map(({ id }) => id));
  const busy = orders.find(({ id }) => !free.has(id));
  if (busy) {
    throw new HTTPException(409, {
      message: `Work order ${busy.number} is being changed right now. Try again.`,
    });
  }
}

/** 409 when one of the tasks belongs to an order that was released. */
export async function assertTasksFreeOfOrders(
  tx: Transaction,
  taskIds: readonly string[],
): Promise<void> {
  if (taskIds.length === 0) return;
  const orders = await tx
    .select({ id: workOrderTable.id, number: workOrderTable.number })
    .from(workOrderTable)
    .where(
      and(
        inArray(workOrderTable.taskId, [...taskIds]),
        ne(workOrderTable.status, "cancelled"),
      ),
    );
  await assertFree(tx, orders, [...HELD, "completed", "closed"], false);
}

/**
 * 409 while an order of the project is being made. Finished orders may go
 * to the trash with their project, and come back with it.
 */
export async function assertProjectFreeOfOrders(
  tx: Transaction,
  projectId: string,
): Promise<void> {
  const orders = await tx
    .select({ id: workOrderTable.id, number: workOrderTable.number })
    .from(workOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(
      and(
        eq(taskTable.projectId, projectId),
        isNull(taskTable.deletedAt),
        notInArray(workOrderTable.status, ["cancelled", "closed"]),
      ),
    );
  await assertFree(tx, orders, HELD, true);
}
