import { addDecimal, multiplyDecimal, roundDecimal } from "@margaya/apps";
import { and, eq, sql } from "drizzle-orm";
import { currencyDecimals, toMajor } from "../costing/money";
import { getCostingSettings } from "../costing/settings";
import db from "../database";
import {
  costEntryTable,
  timeEntryCostTable,
  timeEntryTable,
} from "../database/schema";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { loadJobLines } from "./lines";
import type { ServiceJobRow } from "./service";

// What a job costs the company. Labour is priced by the Costing app, each
// time entry at the rate it had when it was logged; parts at what they cost
// when they were used. For people with cost:read only.

export async function jobCosts(
  job: Pick<ServiceJobRow, "id" | "workspaceId" | "taskId">,
) {
  const { workspaceId, taskId } = job;
  const [costingOn, { currency }, used] = await Promise.all([
    isWorkspaceAppEnabled(workspaceId, "costing"),
    getCostingSettings(workspaceId),
    loadJobLines(db, job.id, "used"),
  ]);
  let labour: { amount: string; unpricedSeconds: number } | null = null;
  if (costingOn) {
    const [[cost], [open]] = await Promise.all([
      db
        .select({
          minor: sql<string>`coalesce(sum(${costEntryTable.amountMinor}), 0)::bigint`,
        })
        .from(costEntryTable)
        .where(
          and(
            eq(costEntryTable.workspaceId, workspaceId),
            eq(costEntryTable.taskId, taskId),
            eq(costEntryTable.kind, "labour"),
          ),
        ),
      db
        .select({
          seconds: sql<string>`coalesce(sum(${timeEntryTable.duration}), 0)::bigint`,
        })
        .from(timeEntryTable)
        .leftJoin(
          timeEntryCostTable,
          eq(timeEntryCostTable.timeEntryId, timeEntryTable.id),
        )
        .where(
          and(
            eq(timeEntryTable.taskId, taskId),
            sql`${timeEntryTable.endTime} is not null`,
            sql`${timeEntryCostTable.costEntryId} is null`,
          ),
        ),
    ]);
    labour = {
      amount: String(
        toMajor(Number(cost?.minor ?? 0), currencyDecimals(currency)),
      ),
      unpricedSeconds: Number(open?.seconds ?? 0),
    };
  }
  const lines = used.map((line) => ({
    lineId: line.id,
    unitCost: line.unitCost === null ? null : roundDecimal(line.unitCost),
    amount:
      line.unitCost === null
        ? null
        : multiplyDecimal(line.quantity, line.unitCost),
  }));
  const parts = lines.reduce(
    (sum, line) => addDecimal(sum, line.amount ?? "0"),
    "0",
  );
  return {
    currency,
    labour,
    parts,
    /** Used parts nobody knows a cost for; they are not in the sum. */
    partsWithoutCost: used.filter(
      (line) => line.kind === "part" && line.unitCost === null,
    ).length,
    lines,
    total: addDecimal(labour?.amount ?? "0", parts),
  };
}
