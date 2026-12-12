import { and, eq, sql } from "drizzle-orm";
import db from "../database";
import {
  customerTable,
  salesOrderLineTable,
  salesOrderTable,
  workspaceAppTable,
} from "../database/schema";
import { SALES_APP_KEY, SALES_EVENTS } from "../sales/types";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { workspaceToday } from "../utils/timezone";
import { tellOrder } from "./action";
import { settleStaleApprovals } from "./decision";
import { notifyOrderLate } from "./notify";
import { isLateLine, isOpenOrder, linePromised } from "./queries";

// Late lines, hourly, on one instance at a time (leader lease), with or
// without Redis. A day is over when it is over in the workspace's time zone.
// Each line is told about once per promised day: the claim is a conditional
// update of late_notified_for, so a new promise that passes tells the owner
// again. The same pass settles approvals whose end no instance heard.

export const SALES_ORDER_WATCH_LEASE = "sales-order-watch";
const LEASE_MS = 10 * 60 * 1000;
const WORKSPACES = 500;
const LINES = 500;

export type SalesOrderWatchOutcome = {
  degraded: boolean;
  notified: number;
  settled: number;
};

const lines = salesOrderLineTable;
const orders = salesOrderTable;

/** Tells the owners of one workspace's orders about lines that became late. */
async function notifyLateLines(workspaceId: string): Promise<number> {
  const today = await workspaceToday(workspaceId);
  const late = await db
    .select({
      lineId: lines.id,
      promised: sql<string>`${linePromised}::text`,
      order: orders,
      customerName: customerTable.name,
    })
    .from(lines)
    .innerJoin(orders, eq(orders.id, lines.orderId))
    .innerJoin(customerTable, eq(customerTable.id, orders.customerId))
    .where(
      and(
        eq(orders.workspaceId, workspaceId),
        isLateLine(today),
        sql`${lines.lateNotifiedFor} is distinct from ${linePromised}`,
      ),
    )
    .limit(LINES);
  const byOrder = new Map<string, typeof late>();
  for (const row of late) {
    byOrder.set(row.order.id, [...(byOrder.get(row.order.id) ?? []), row]);
  }
  let notified = 0;
  for (const rows of byOrder.values()) {
    const [first] = rows;
    if (!first) continue;
    let claimed = 0;
    for (const row of rows) {
      const [told] = await db
        .update(lines)
        .set({ lateNotifiedFor: row.promised })
        .where(
          and(
            eq(lines.id, row.lineId),
            sql`${lines.lateNotifiedFor} is distinct from ${row.promised}::date`,
          ),
        )
        .returning({ id: lines.id });
      if (told) claimed += 1;
    }
    if (claimed === 0) continue;
    await notifyOrderLate(
      { ...first.order, customerName: first.customerName },
      claimed,
    );
    const after: (() => unknown)[] = [];
    tellOrder(
      { afterCommit: (run) => after.push(run) },
      SALES_EVENTS.orderLate,
      first.order,
      null,
    );
    for (const run of after) await run();
    notified += 1;
  }
  return notified;
}

async function watchOrders(now: Date): Promise<SalesOrderWatchOutcome> {
  let degraded = false;
  let notified = 0;
  const workspaces = await db
    .selectDistinct({ id: orders.workspaceId })
    .from(orders)
    .innerJoin(
      workspaceAppTable,
      and(
        eq(workspaceAppTable.workspaceId, orders.workspaceId),
        eq(workspaceAppTable.appKey, SALES_APP_KEY),
        eq(workspaceAppTable.enabled, true),
      ),
    )
    .where(isOpenOrder)
    .limit(WORKSPACES);
  for (const { id } of workspaces) {
    try {
      notified += await notifyLateLines(id);
    } catch (error) {
      degraded = true;
      console.error("sales: failed to look for late lines", error);
    }
  }
  let settled = 0;
  try {
    settled = await settleStaleApprovals(now);
  } catch (error) {
    degraded = true;
    console.error("sales: failed to settle approvals", error);
  }
  return { degraded, notified, settled };
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export function runSalesOrderWatch(now: Date = new Date()) {
  return withJobLease(
    SALES_ORDER_WATCH_LEASE,
    () => watchOrders(now),
    () => ({ degraded: false, notified: 0, settled: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}
