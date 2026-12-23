import { compareDecimal } from "@margaya/apps";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import {
  timeEntryTable,
  workOrderOperationTable,
  workspaceTable,
} from "../database/schema";
import { correctedSeconds, notCorrection } from "../time-entry/corrections";
import type { Transaction } from "../utils/posting";
import { localDateString } from "../utils/timezone";
import { AMOUNT_SCALE, hoursOf, timeAmount, uncoveredSeconds } from "./amounts";
import { orderCurrency, rateReader, timePricing } from "./rates";
import {
  type CostOrder,
  type CostRow,
  insertCosts,
  type NewCost,
  standingRows,
  writeReversals,
} from "./rows";

// Time on an order's operations as cost: the hours at the work center's rate
// of the entry's own day, and overhead once per hour of work.

export type WorkedEntry = {
  id: string;
  workOrderId: string;
  operationId: string;
  workCenterId: string | null;
  processId: string | null;
  workKind: "setup" | "labour" | "machine";
  startTime: Date;
  seconds: number;
  /** The day it started, in the workspace's time zone. */
  day: string;
};

/** Stopped production time, by entry or by operation. */
export async function loadWorkedTime(
  tx: Transaction,
  by: { timeEntryId: string } | { operationIds: readonly string[] },
): Promise<WorkedEntry[]> {
  if ("operationIds" in by && by.operationIds.length === 0) return [];
  const rows = await tx
    .select({
      id: timeEntryTable.id,
      workOrderId: workOrderOperationTable.workOrderId,
      operationId: workOrderOperationTable.id,
      entryCenterId: timeEntryTable.workCenterId,
      operationCenterId: workOrderOperationTable.workCenterId,
      processId: workOrderOperationTable.processId,
      workKind: timeEntryTable.workKind,
      startTime: timeEntryTable.startTime,
      seconds: correctedSeconds,
      timezone: workspaceTable.timezone,
    })
    .from(timeEntryTable)
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, timeEntryTable.operationId),
    )
    .innerJoin(
      workspaceTable,
      eq(workspaceTable.id, workOrderOperationTable.workspaceId),
    )
    .where(
      and(
        isNotNull(timeEntryTable.endTime),
        notCorrection,
        "timeEntryId" in by
          ? eq(timeEntryTable.id, by.timeEntryId)
          : inArray(timeEntryTable.operationId, [...by.operationIds]),
      ),
    );
  return rows.map((row) => ({
    id: row.id,
    workOrderId: row.workOrderId,
    operationId: row.operationId,
    workCenterId: row.entryCenterId ?? row.operationCenterId,
    processId: row.processId,
    workKind: row.workKind ?? "labour",
    startTime: row.startTime,
    seconds: Math.max(0, row.seconds),
    day: localDateString(row.startTime, row.timezone),
  }));
}

/** Posts `next` for a source unless the standing row already says it. */
async function replaceCost(
  tx: Transaction,
  input: {
    order: CostOrder;
    currency: string;
    old: readonly CostRow[];
    next: NewCost | null;
    userId: string | null;
  },
): Promise<boolean> {
  const { old, next } = input;
  const [only] = old;
  if (!next && !only) return false;
  if (
    next &&
    only &&
    old.length === 1 &&
    only.workOrderId === input.order.id &&
    only.operationId === next.operationId &&
    only.kind === next.kind &&
    only.entryDate === next.entryDate &&
    compareDecimal(only.amount, next.amount, AMOUNT_SCALE) === 0 &&
    compareDecimal(only.quantity ?? "0", next.quantity ?? "0") === 0
  ) {
    return false;
  }
  await writeReversals(tx, old, input.userId);
  if (next) await insertCosts(tx, input.order, input.currency, [next]);
  return true;
}

/**
 * Brings an entry's labour or machine row, and the overhead of every
 * operation it touches, in line with the time that stands now. Entries in
 * `gone` count as deleted. Returns whether anything was written.
 */
export async function syncTimeCosts(
  tx: Transaction,
  input: {
    /** Locked by the caller. */
    orders: ReadonlyMap<string, CostOrder>;
    /** The entry to price; left out when time only went away. */
    entryId?: string;
    /** Operations whose overhead is shared out again. */
    operationIds: ReadonlySet<string>;
    gone?: ReadonlySet<string>;
    userId: string | null;
  },
): Promise<boolean> {
  const worked = (
    await loadWorkedTime(tx, { operationIds: [...input.operationIds] })
  ).filter((entry) => !input.gone?.has(entry.id));
  const posted = await standingRows(
    tx,
    "time_entry",
    worked.map((entry) => entry.id),
  );
  let changed = false;
  for (const order of input.orders.values()) {
    const entries = worked.filter((entry) => entry.workOrderId === order.id);
    if (entries.length === 0) continue;
    const currency = await orderCurrency(tx, order);
    const pricing = await timePricing(tx, order.workspaceId, currency);
    // Another currency: nothing is priced, and nothing priced is touched.
    if (pricing === "other_currency") continue;
    const rates = rateReader(tx, order.workspaceId, currency);

    const post = async (
      entry: WorkedEntry,
      kind: "labour" | "machine" | "overhead",
      seconds: number,
    ) => {
      const old = posted.filter(
        (row) =>
          row.sourceId === entry.id &&
          (row.kind === "overhead") === (kind === "overhead"),
      );
      // With Costing off only what was priced before stays up to date.
      if (pricing === "costing_off" && old.length === 0) return;
      const dayRates = await rates(entry.day, entry);
      const rate = dayRates[kind];
      const done = await replaceCost(tx, {
        order,
        currency,
        old,
        next:
          rate === null || seconds <= 0
            ? null
            : {
                operationId: entry.operationId,
                kind,
                entryDate: entry.day,
                amount: timeAmount(seconds, rate),
                quantity: hoursOf(seconds),
                unitCost: rate,
                exchangeRate: dayRates.exchangeRate ?? null,
                sourceType: "time_entry",
                sourceId: entry.id,
                createdBy: input.userId,
              },
        userId: input.userId,
      });
      changed = changed || done;
    };

    const own = entries.find((entry) => entry.id === input.entryId);
    if (own) {
      await post(
        own,
        own.workKind === "machine" ? "machine" : "labour",
        own.seconds,
      );
    }
    const places = new Map<string, WorkedEntry[]>();
    for (const entry of entries) {
      const place = `${entry.operationId}:${entry.workCenterId ?? ""}`;
      places.set(place, [...(places.get(place) ?? []), entry]);
    }
    for (const together of places.values()) {
      const seconds = uncoveredSeconds(
        together.map((entry) => ({
          id: entry.id,
          startMs: entry.startTime.getTime(),
          seconds: entry.seconds,
        })),
      );
      for (const entry of together) {
        await post(entry, "overhead", seconds.get(entry.id) ?? 0);
      }
    }
  }
  return changed;
}
