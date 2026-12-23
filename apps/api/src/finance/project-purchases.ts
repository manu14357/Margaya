import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { exchangeRateOn } from "../costing/exchange";
import { currencyDecimals } from "../costing/money";
import { workspaceTimezone } from "../costing/settings";
import db from "../database";
import { purchaseOrderLineTable, purchaseOrderTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { localDateString } from "../utils/zoned-date";

// Purchase orders as a project's cost: what is committed
// (the totals of released orders, closed ones included) and what of it
// arrived (received quantity at the order price). In Costing's currency,
// converted at today's workspace rate; an order whose currency has no rate
// is counted in `unconverted` and left out of the amounts. Read only by
// callers with cost:read, never published.

export const COMMITTED_STATUSES = [
  "released",
  "partially_received",
  "received",
  "closed",
] as const;

export type ProjectPurchases = {
  committedMinor: number;
  receivedMinor: number;
  unconverted: number;
};

const empty = (): ProjectPurchases => ({
  committedMinor: 0,
  receivedMinor: 0,
  unconverted: 0,
});

/** Turns an amount in `from` into minor units of `to`, or null without a rate. */
export async function toMinorIn(
  executor: Executor,
  input: {
    workspaceId: string;
    amount: string;
    from: string;
    to: string;
    date: string;
    rates?: Map<string, string | null>;
  },
): Promise<number | null> {
  let rate = input.rates?.get(input.from);
  if (rate === undefined) {
    rate = await exchangeRateOn(executor, {
      workspaceId: input.workspaceId,
      from: input.from,
      to: input.to,
      date: input.date,
    });
    input.rates?.set(input.from, rate);
  }
  if (rate === null) return null;
  return Math.round(
    Number(input.amount) * Number(rate) * 10 ** currencyDecimals(input.to),
  );
}

/**
 * Committed and received purchase orders per project. `projectIds` limits
 * it; `exceptOrderId` leaves one order out (the one being checked).
 */
export async function purchasesByProject(
  workspaceId: string,
  currency: string,
  options: {
    projectIds?: readonly string[];
    exceptOrderId?: string;
    executor?: Executor;
  } = {},
): Promise<Map<string, ProjectPurchases>> {
  const executor = options.executor ?? db;
  if (options.projectIds && options.projectIds.length === 0) return new Map();
  const received = executor
    .select({
      orderId: purchaseOrderLineTable.orderId,
      value:
        sql<string>`sum(${purchaseOrderLineTable.receivedQuantity} * ${purchaseOrderLineTable.unitPrice})`.as(
          "value",
        ),
    })
    .from(purchaseOrderLineTable)
    .where(eq(purchaseOrderLineTable.workspaceId, workspaceId))
    .groupBy(purchaseOrderLineTable.orderId)
    .as("received");
  const rows = await executor
    .select({
      id: purchaseOrderTable.id,
      projectId: purchaseOrderTable.projectId,
      currency: purchaseOrderTable.currency,
      total: purchaseOrderTable.total,
      received: sql<string>`coalesce(${received.value}, 0)::text`,
    })
    .from(purchaseOrderTable)
    .leftJoin(received, eq(received.orderId, purchaseOrderTable.id))
    .where(
      and(
        eq(purchaseOrderTable.workspaceId, workspaceId),
        isNotNull(purchaseOrderTable.projectId),
        inArray(purchaseOrderTable.status, [...COMMITTED_STATUSES]),
        options.projectIds
          ? inArray(purchaseOrderTable.projectId, [...options.projectIds])
          : undefined,
        options.exceptOrderId
          ? sql`${purchaseOrderTable.id} <> ${options.exceptOrderId}`
          : undefined,
      ),
    );
  const result = new Map<string, ProjectPurchases>();
  if (rows.length === 0) return result;
  const today = localDateString(
    new Date(),
    await workspaceTimezone(workspaceId, executor),
  );
  const rates = new Map<string, string | null>();
  for (const row of rows) {
    if (!row.projectId) continue;
    const totals = result.get(row.projectId) ?? empty();
    const committed = await toMinorIn(executor, {
      workspaceId,
      amount: row.total,
      from: row.currency,
      to: currency,
      date: today,
      rates,
    });
    const arrived = await toMinorIn(executor, {
      workspaceId,
      amount: row.received,
      from: row.currency,
      to: currency,
      date: today,
      rates,
    });
    if (committed === null || arrived === null) totals.unconverted += 1;
    else {
      totals.committedMinor += committed;
      totals.receivedMinor += arrived;
    }
    result.set(row.projectId, totals);
  }
  return result;
}

export async function projectPurchases(
  workspaceId: string,
  projectId: string,
  currency: string,
): Promise<ProjectPurchases> {
  return (
    (
      await purchasesByProject(workspaceId, currency, {
        projectIds: [projectId],
      })
    ).get(projectId) ?? empty()
  );
}
