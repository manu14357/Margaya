import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, eq, ilike, inArray, lte, or, sql } from "drizzle-orm";
import { workspaceTimezone } from "../costing/settings";
import db from "../database";
import {
  type CostingMethod,
  costLayerTable,
  costLayerUseTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  itemCostEntryTable,
  itemCostTable,
  itemTable,
  siteTable,
} from "../database/schema";
import { replayAverage } from "../item-cost/average";
import { companyCurrency } from "../item-cost/service";
import { currencyDigits } from "../purchase-order/money";
import { escapeLikePattern } from "../search/like-pattern";
import { localDateString } from "../utils/zoned-date";
import { type DatedCostEntry, entriesOn } from "./cost-history";
import { getFinanceSettings } from "./settings";

// Stock value by item and site on a day, in the company currency, under the
// workspace's costing method:
//
// - average: what was on hand that day times the item's moving average as
//   it stood at the end of that day, replayed from its cost history. Both
//   go by the posting date, so a receipt booked late counts with its stock;
// - first in, first out: what was left of each layer that day. Stock the
//   layers do not cover (an item that has not moved since the method
//   started) or that has a layer without a cost counts at the item's cost
//   now, and without one it has no value: the missing cost is counted.
//
// A day before first-in-first-out started is valued at the average. Reads
// need cost:read; nothing here is published.

export const MAX_VALUATION_ROWS = 2000;

export type ValuationRow = {
  itemId: string;
  itemNumber: string;
  itemRevision: string;
  itemName: string;
  siteId: string;
  siteCode: string;
  siteName: string;
  onHand: string;
  unitCost: string | null;
  value: string | null;
};

/** Value of `onHand` at `unitCost`; nothing for none or less on hand. */
export function lineValue(
  onHand: string,
  unitCost: string | null,
  digits: number,
): string | null {
  if (unitCost === null) return null;
  if (compareDecimal(onHand, "0") <= 0) return roundDecimal("0", digits);
  return roundDecimal(multiplyDecimal(onHand, unitCost, 12), digits);
}

/**
 * First in, first out: the layers' value, and the rest of what is on hand
 * at `fallbackCost` (null: that part has no cost).
 */
export function fifoLineValue(input: {
  onHand: string;
  layered: string;
  layeredValue: string;
  fallbackCost: string | null;
  digits: number;
}): { value: string | null; unitCost: string | null } {
  const { onHand, layered, layeredValue, fallbackCost, digits } = input;
  if (compareDecimal(onHand, "0") <= 0) {
    return { value: roundDecimal("0", digits), unitCost: null };
  }
  const covered = compareDecimal(layered, onHand) > 0 ? onHand : layered;
  // What comes in after stock below zero covers the shortfall first, so the
  // layers never hold more than is on hand now. On a past day they can, when
  // movements were booked later with an earlier date.
  let value =
    compareDecimal(layered, "0") > 0
      ? multiplyDecimal(divideDecimal(layeredValue, layered, 12), covered, 12)
      : "0";
  const rest = addDecimal(onHand, `-${covered}`);
  if (compareDecimal(rest, "0") > 0) {
    if (fallbackCost === null) return { value: null, unitCost: null };
    value = addDecimal(value, multiplyDecimal(rest, fallbackCost, 12), 12);
  }
  return {
    value: roundDecimal(value, digits),
    unitCost: roundDecimal(divideDecimal(value, onHand, 12), 6),
  };
}

export async function stockValuation(input: {
  workspaceId: string;
  /** YYYY-MM-DD; the workspace's today when left out. */
  date?: string | null;
  siteId?: string | null;
  itemId?: string | null;
  search?: string | null;
}) {
  const { workspaceId } = input;
  const [settings, timezone, currency] = await Promise.all([
    getFinanceSettings(workspaceId),
    workspaceTimezone(workspaceId),
    companyCurrency(db, workspaceId),
  ]);
  const date = input.date ?? localDateString(new Date(), timezone);
  const digits = currencyDigits(currency);
  const since = settings.costingMethodSince;
  const method: CostingMethod =
    settings.costingMethod === "fifo" &&
    (!since || localDateString(since, timezone) <= date)
      ? "fifo"
      : "average";

  const search = input.search?.trim();
  const onHandRows = await db
    .select({
      itemId: inventoryLedgerTable.itemId,
      siteId: inventoryLedgerTable.siteId,
      onHand: sql<string>`sum(${inventoryLedgerTable.quantity})::text`,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      itemName: itemTable.name,
      siteCode: siteTable.code,
      siteName: siteTable.name,
    })
    .from(inventoryLedgerTable)
    .innerJoin(itemTable, eq(itemTable.id, inventoryLedgerTable.itemId))
    .innerJoin(siteTable, eq(siteTable.id, inventoryLedgerTable.siteId))
    .where(
      and(
        eq(inventoryLedgerTable.workspaceId, workspaceId),
        lte(inventoryLedgerTable.postingDate, date),
        input.siteId
          ? eq(inventoryLedgerTable.siteId, input.siteId)
          : undefined,
        input.itemId
          ? eq(inventoryLedgerTable.itemId, input.itemId)
          : undefined,
        search
          ? or(
              ilike(itemTable.number, `%${escapeLikePattern(search)}%`),
              ilike(itemTable.name, `%${escapeLikePattern(search)}%`),
            )
          : undefined,
      ),
    )
    .groupBy(
      inventoryLedgerTable.itemId,
      inventoryLedgerTable.siteId,
      itemTable.number,
      itemTable.revision,
      itemTable.name,
      siteTable.code,
      siteTable.name,
    )
    .having(sql`sum(${inventoryLedgerTable.quantity}) <> 0`)
    .orderBy(
      asc(itemTable.number),
      asc(itemTable.revision),
      asc(siteTable.code),
    )
    .limit(MAX_VALUATION_ROWS + 1);
  const truncated = onHandRows.length > MAX_VALUATION_ROWS;
  const places = onHandRows.slice(0, MAX_VALUATION_ROWS);
  const itemIds = [...new Set(places.map((row) => row.itemId))];

  const current = await currentCosts(itemIds, currency);
  const averages = await averagesAt(
    itemIds,
    currency,
    { date, timezone },
    current,
  );
  const layers =
    method === "fifo" && since
      ? await layersAt(workspaceId, itemIds, date, since)
      : new Map<string, { quantity: string; value: string }>();

  let total = "0";
  let missing = 0;
  const rows: ValuationRow[] = places.map((place) => {
    let unitCost: string | null;
    let value: string | null;
    if (method === "fifo") {
      const layered = layers.get(`${place.itemId}|${place.siteId}`) ?? {
        quantity: "0",
        value: "0",
      };
      ({ value, unitCost } = fifoLineValue({
        onHand: place.onHand,
        layered: layered.quantity,
        layeredValue: layered.value,
        fallbackCost: current.get(place.itemId)?.unitCost ?? null,
        digits,
      }));
    } else {
      unitCost = averages.get(place.itemId) ?? null;
      value = lineValue(place.onHand, unitCost, digits);
    }
    if (value === null) missing += 1;
    else total = addDecimal(total, value);
    return { ...place, unitCost, value };
  });
  return {
    date,
    method,
    currency,
    totalValue: roundDecimal(total, digits),
    missingCost: missing,
    truncated,
    rows,
  };
}

async function currentCosts(itemIds: readonly string[], currency: string) {
  if (itemIds.length === 0) return new Map();
  const rows = await db
    .select({
      itemId: itemCostTable.itemId,
      unitCost: itemCostTable.unitCost,
      updatedAt: itemCostTable.updatedAt,
    })
    .from(itemCostTable)
    .where(
      and(
        inArray(itemCostTable.itemId, [...itemIds]),
        eq(itemCostTable.currency, currency),
      ),
    );
  return new Map(rows.map((row) => [row.itemId, row]));
}

/**
 * Each item's moving average as it stood at the end of a day. A receipt
 * counts from its document's posting date, as its stock does; what a person
 * set counts from the day it was set. A correction of a receipt is dated as
 * the receipt, a void on the day it was made.
 */
async function averagesAt(
  itemIds: readonly string[],
  currency: string,
  { date, timezone }: { date: string; timezone: string },
  current: Map<string, { unitCost: string; updatedAt: Date }>,
): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  if (itemIds.length === 0) return result;
  const written = sql`(${itemCostEntryTable.createdAt} at time zone ${timezone})::date`;
  const rows = await db
    .select({
      itemId: itemCostEntryTable.itemId,
      entryNumber: itemCostEntryTable.entryNumber,
      kind: itemCostEntryTable.kind,
      quantity: itemCostEntryTable.quantity,
      unitCost: itemCostEntryTable.unitCost,
      currency: itemCostEntryTable.currency,
      onHandBefore: itemCostEntryTable.onHandBefore,
      reversesEntry: itemCostEntryTable.reversesEntry,
      day: sql<string>`(case when ${itemCostEntryTable.kind} = 'takeback' and ${inventoryDocumentTable.status} = 'voided' then ${written} else coalesce(${inventoryDocumentTable.postingDate}, ${written}) end)::text`,
    })
    .from(itemCostEntryTable)
    // The receipt: a purchase names its document, an output its line.
    .leftJoin(
      inventoryDocumentLineTable,
      eq(inventoryDocumentLineTable.id, itemCostEntryTable.receiptKey),
    )
    .leftJoin(
      inventoryDocumentTable,
      sql`${inventoryDocumentTable.id} = coalesce(${inventoryDocumentLineTable.documentId}, ${itemCostEntryTable.receiptKey})`,
    )
    .where(inArray(itemCostEntryTable.itemId, [...itemIds]))
    .orderBy(asc(itemCostEntryTable.entryNumber));
  const byItem = new Map<string, DatedCostEntry[]>();
  for (const row of rows) {
    if (row.currency !== null && row.currency !== currency) continue;
    const list = byItem.get(row.itemId) ?? [];
    list.push(row);
    byItem.set(row.itemId, list);
  }
  for (const itemId of itemIds) {
    const history = entriesOn(byItem.get(itemId) ?? [], date);
    if (history.length > 0) {
      result.set(itemId, replayAverage(history));
      continue;
    }
    // No history kept by then: today's cost, if it already stood.
    const now = current.get(itemId);
    result.set(
      itemId,
      now && localDateString(now.updatedAt, timezone) <= date
        ? now.unitCost
        : null,
    );
  }
  return result;
}

/** What was left of the layers on `date`, per item and site. */
async function layersAt(
  workspaceId: string,
  itemIds: readonly string[],
  date: string,
  since: Date,
) {
  const result = new Map<string, { quantity: string; value: string }>();
  if (itemIds.length === 0) return result;
  const used = db
    .select({
      layerId: costLayerUseTable.layerId,
      used: sql<string>`sum(${costLayerUseTable.quantity})`.as("used"),
    })
    .from(costLayerUseTable)
    .where(
      and(
        eq(costLayerUseTable.workspaceId, workspaceId),
        lte(costLayerUseTable.postingDate, date),
      ),
    )
    .groupBy(costLayerUseTable.layerId)
    .as("used");
  const left = sql`greatest(${costLayerTable.quantity} - coalesce(${used.used}, 0), 0)`;
  const rows = await db
    .select({
      itemId: costLayerTable.itemId,
      siteId: costLayerTable.siteId,
      // A layer without a cost is left to the item's cost.
      quantity: sql<string>`sum(${left}) filter (where ${costLayerTable.unitCost} is not null)::text`,
      value: sql<string>`sum(${left} * ${costLayerTable.unitCost})::text`,
    })
    .from(costLayerTable)
    .leftJoin(used, eq(used.layerId, costLayerTable.id))
    .where(
      and(
        eq(costLayerTable.workspaceId, workspaceId),
        inArray(costLayerTable.itemId, [...itemIds]),
        sql`${costLayerTable.createdAt} >= ${since.toISOString()}`,
        lte(costLayerTable.receivedOn, date),
      ),
    )
    .groupBy(costLayerTable.itemId, costLayerTable.siteId);
  for (const row of rows) {
    result.set(`${row.itemId}|${row.siteId}`, {
      quantity: row.quantity ?? "0",
      value: row.value ?? "0",
    });
  }
  return result;
}
