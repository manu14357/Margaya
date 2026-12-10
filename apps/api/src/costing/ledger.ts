import { createId } from "@paralleldrive/cuid2";
import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { costEntryTable } from "../database/schema";
import { publishEvent } from "../events";
import type { Transaction } from "./db";
import { isLocked } from "./money";

// The append-only project cost ledger. Nothing here updates or deletes a
// row: a correction is a reversal (negated amounts, the original's date and
// keys, `reversesId`) followed by a new row. The unique index on
// `reverses_id` refuses a second reversal of one row.

export type CostEntryRow = typeof costEntryTable.$inferSelect;
export type NewCostEntry = Omit<
  typeof costEntryTable.$inferInsert,
  "id" | "reversesId" | "createdAt"
>;

/** What a write changed, published once its transaction has committed. */
export type LedgerChange = {
  workspaceId: string;
  projectIds: Set<string>;
  created: string[];
  reversed: string[];
};

export function emptyChange(workspaceId: string): LedgerChange {
  return { workspaceId, projectIds: new Set(), created: [], reversed: [] };
}

export function lockedMessage(date: string, lockDate: string): string {
  return `Costs up to ${lockDate} are locked (exported), so nothing dated ${date} can change. Ask someone who manages costing to move the lock date.`;
}

/** Refuses a cost row dated on or before the lock date (422). */
export function assertOpen(date: string, lockDate: string | null) {
  if (lockDate && isLocked(date, lockDate)) {
    throw new HTTPException(422, { message: lockedMessage(date, lockDate) });
  }
}

export async function postCostEntry(
  tx: Transaction,
  entry: NewCostEntry,
  change: LedgerChange,
  lockDate: string | null,
): Promise<CostEntryRow> {
  assertOpen(entry.entryDate, lockDate);
  const [row] = await tx
    .insert(costEntryTable)
    .values({ ...entry, id: createId() })
    .returning();
  if (!row)
    throw new HTTPException(500, { message: "Failed to post the cost" });
  change.projectIds.add(row.projectId);
  change.created.push(row.id);
  return row;
}

/** Writes the exact opposite of `original`, on its own date. */
export async function reverseCostEntry(
  tx: Transaction,
  original: CostEntryRow,
  actorId: string | null,
  change: LedgerChange,
  lockDate: string | null,
): Promise<CostEntryRow> {
  assertOpen(original.entryDate, lockDate);
  const [already] = await tx
    .select({ id: costEntryTable.id })
    .from(costEntryTable)
    .where(eq(costEntryTable.reversesId, original.id))
    .limit(1);
  if (already) {
    throw new HTTPException(409, { message: "This cost is already reversed" });
  }
  const [row] = await tx
    .insert(costEntryTable)
    .values({
      id: createId(),
      workspaceId: original.workspaceId,
      projectId: original.projectId,
      taskId: original.taskId,
      kind: original.kind,
      sourceType: original.sourceType,
      sourceId: original.sourceId,
      userId: original.userId,
      entryDate: original.entryDate,
      seconds: original.seconds === null ? null : -original.seconds,
      rateMinor: original.rateMinor,
      rateId: original.rateId,
      amountMinor: -original.amountMinor,
      billable: original.billable,
      billRateMinor: original.billRateMinor,
      billRateId: original.billRateId,
      billAmountMinor:
        original.billAmountMinor === null ? null : -original.billAmountMinor,
      description: original.description,
      reversesId: original.id,
      createdBy: actorId,
    })
    .returning();
  if (!row)
    throw new HTTPException(500, { message: "Failed to reverse the cost" });
  change.projectIds.add(row.projectId);
  change.reversed.push(original.id);
  change.created.push(row.id);
  return row;
}

/**
 * Publishes a committed ledger change: ids only, never amounts, rates or
 * hours (D4). The WebSocket hint built from it tells clients to refetch
 * through the permission-checked routes.
 */
export async function publishLedgerChange(
  change: LedgerChange | null,
  userId: string | null,
) {
  if (!change || change.created.length === 0) return;
  for (const projectId of change.projectIds) {
    if (change.reversed.length) {
      await publishEvent("costing.cost_entry_reversed", {
        workspaceId: change.workspaceId,
        projectId,
        userId,
        costEntryIds: change.reversed,
      });
    }
    await publishEvent("costing.cost_entry_created", {
      workspaceId: change.workspaceId,
      projectId,
      userId,
      costEntryIds: change.created,
    });
  }
}
