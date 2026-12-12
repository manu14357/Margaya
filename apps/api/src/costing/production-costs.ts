import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import db from "../database";
import {
  taskTable,
  timeEntryCostTable,
  workOrderCostTable,
  workOrderTable,
} from "../database/schema";
import { currencyDecimals } from "./money";

// Production time as Costing sees it (P4-8): setup, labour, machine time and
// overhead on work orders are priced once, in each order's own ledger
// (work-order-cost), and Costing reads them from there instead of pricing
// the same hours again. Read in Costing's currency: a row in it counts as
// is; a row priced from Costing rates through an exchange rate goes back by
// the very rate it kept; any other row is left out, never converted with
// today's rate. Time that still has a live row in Costing's own ledger
// (posted there before this rule, on an existing install) is counted from
// that row alone, so no hour counts twice.

const TIME_KINDS = ["labour", "machine", "overhead"] as const;

const timeRows = and(
  inArray(workOrderCostTable.kind, [...TIME_KINDS]),
  eq(workOrderCostTable.sourceType, "time_entry"),
  sql`not exists (select 1 from ${timeEntryCostTable}
    where ${timeEntryCostTable.timeEntryId} = ${workOrderCostTable.sourceId}
    and ${timeEntryCostTable.costEntryId} is not null)`,
);

const inCurrency = (currency: string) => sql<string | null>`sum(case
  when ${workOrderCostTable.currency} = ${currency} then ${workOrderCostTable.amount}
  when ${workOrderCostTable.exchangeRate} is not null then ${workOrderCostTable.amount} / ${workOrderCostTable.exchangeRate}
  else 0 end)::text`;

const toMinor = (amount: string | null | undefined, currency: string) =>
  Math.round(Number(amount ?? 0) * 10 ** currencyDecimals(currency));

/**
 * What production time cost on the work orders whose task matches `where`,
 * in minor units of `currency`.
 */
async function productionMinor(currency: string, where: SQL): Promise<number> {
  const [row] = await db
    .select({ amount: inCurrency(currency) })
    .from(workOrderCostTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderCostTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(and(where, timeRows));
  return toMinor(row?.amount, currency);
}

/** Production time per project of the workspace, in minor units. */
export async function productionByProject(
  workspaceId: string,
  currency: string,
): Promise<Map<string, number>> {
  const rows = await db
    .select({ projectId: taskTable.projectId, amount: inCurrency(currency) })
    .from(workOrderCostTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderCostTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(and(eq(workOrderCostTable.workspaceId, workspaceId), timeRows))
    .groupBy(taskTable.projectId);
  return new Map(
    rows.map((row) => [row.projectId, toMinor(row.amount, currency)]),
  );
}

export function projectProductionMinor(projectId: string, currency: string) {
  return productionMinor(currency, eq(taskTable.projectId, projectId));
}

export function tasksProductionMinor(
  taskIds: readonly string[],
  currency: string,
) {
  if (taskIds.length === 0) return Promise.resolve(0);
  return productionMinor(currency, inArray(taskTable.id, [...taskIds]));
}
