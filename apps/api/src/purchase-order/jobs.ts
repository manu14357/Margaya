import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import db from "../database";
import {
  purchaseOrderLineTable,
  purchaseOrderTable,
  supplierTable,
  workspaceAppTable,
} from "../database/schema";
import { PURCHASING_APP_KEY } from "../purchasing/types";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { workspaceToday } from "../utils/timezone";
import { settleStaleApprovals } from "./decision";
import { notifyOrderLate } from "./notify";
import { isOpenOrder, lineDueDate } from "./queries";

// Late lines, hourly, on one instance at a time (leader lease), with or
// without Redis. A day is over when it is over in the workspace's time
// zone. Each line is told about once per due date: the claim is a
// conditional update of overdue_notified_for, so a new promised date that
// passes tells the buyer again. The same pass settles approvals whose end
// no instance heard.

export const ORDER_WATCH_LEASE = "purchasing-order-watch";
const LEASE_MS = 10 * 60 * 1000;
const WORKSPACES = 500;
const LINES = 500;

export type OrderWatchOutcome = {
  degraded: boolean;
  notified: number;
  settled: number;
};

const lines = purchaseOrderLineTable;
const orders = purchaseOrderTable;

const lateLine = (workspaceId: string, today: string) =>
  and(
    eq(orders.workspaceId, workspaceId),
    isOpenOrder,
    sql`${lines.shortClosedAt} is null and ${lines.receivedQuantity} < ${lines.quantity}`,
    sql`${lineDueDate} < ${today}::date`,
    sql`${lines.overdueNotifiedFor} is distinct from ${lineDueDate}`,
  );

/** Tells the buyers of one workspace about lines that became late. */
async function notifyLateLines(workspaceId: string): Promise<number> {
  const today = await workspaceToday(workspaceId);
  const late = await db
    .select({
      lineId: lines.id,
      dueDate: sql<string>`${lineDueDate}::text`,
      orderId: orders.id,
      number: orders.number,
      buyerId: orders.buyerId,
      createdBy: orders.createdBy,
      projectId: orders.projectId,
      supplierName: supplierTable.name,
    })
    .from(lines)
    .innerJoin(orders, eq(orders.id, lines.orderId))
    .innerJoin(supplierTable, eq(supplierTable.id, orders.supplierId))
    .where(lateLine(workspaceId, today))
    .limit(LINES);
  const byOrder = new Map<string, typeof late>();
  for (const row of late) {
    byOrder.set(row.orderId, [...(byOrder.get(row.orderId) ?? []), row]);
  }
  let notified = 0;
  for (const [orderId, rows] of byOrder) {
    const [first] = rows;
    if (!first) continue;
    const claimed = await db
      .update(lines)
      .set({
        // Each line its own day.
        overdueNotifiedFor: sql`case ${sql.join(
          rows.map(
            (row) =>
              sql`when ${lines.id} = ${row.lineId} then ${row.dueDate}::date`,
          ),
          sql` `,
        )} end`,
      })
      .where(
        and(
          inArray(
            lines.id,
            rows.map((row) => row.lineId),
          ),
          sql`${lines.overdueNotifiedFor} is distinct from case ${sql.join(
            rows.map(
              (row) =>
                sql`when ${lines.id} = ${row.lineId} then ${row.dueDate}::date`,
            ),
            sql` `,
          )} end`,
        ),
      )
      .returning({ id: lines.id });
    if (claimed.length === 0) continue;
    await notifyOrderLate(
      {
        id: orderId,
        workspaceId,
        number: first.number,
        buyerId: first.buyerId,
        createdBy: first.createdBy,
        projectId: first.projectId,
        supplierName: first.supplierName,
      },
      claimed.length,
    );
    notified += 1;
  }
  return notified;
}

async function watchOrders(now: Date): Promise<OrderWatchOutcome> {
  let degraded = false;
  let notified = 0;
  const workspaces = await db
    .selectDistinct({ id: orders.workspaceId })
    .from(orders)
    .innerJoin(
      workspaceAppTable,
      and(
        eq(workspaceAppTable.workspaceId, orders.workspaceId),
        eq(workspaceAppTable.appKey, PURCHASING_APP_KEY),
        eq(workspaceAppTable.enabled, true),
      ),
    )
    .where(and(isOpenOrder, isNotNull(orders.releasedAt)))
    .limit(WORKSPACES);
  for (const { id } of workspaces) {
    try {
      notified += await notifyLateLines(id);
    } catch (error) {
      degraded = true;
      console.error("purchasing: failed to look for late lines", error);
    }
  }
  let settled = 0;
  try {
    settled = await settleStaleApprovals(now);
  } catch (error) {
    degraded = true;
    console.error("purchasing: failed to settle approvals", error);
  }
  return { degraded, notified, settled };
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export function runOrderWatch(now: Date = new Date()) {
  return withJobLease(
    ORDER_WATCH_LEASE,
    () => watchOrders(now),
    () => ({ degraded: false, notified: 0, settled: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}
