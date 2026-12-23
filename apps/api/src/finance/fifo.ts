import { addDecimal, compareDecimal, multiplyDecimal } from "@margaya/apps";
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { exchangeRateOn } from "../costing/exchange";
import {
  costLayerTable,
  costLayerUseTable,
  type InventorySourceType,
  inventoryBalanceTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  itemCostTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { companyCurrency } from "../item-cost/service";
import type { Transaction } from "../utils/posting";
import {
  type LayerTake,
  type OpenLayer,
  takeFromLayers,
  weightedCost,
} from "./fifo-math";
import { getFinanceSettings } from "./settings";

// First-in-first-out cost layers. The stock ledger stays
// the one record of quantities; this file only follows it, in the same
// transaction, while the workspace's costing method is "fifo":
//
// - a movement into stock opens a layer per item and site, at the cost the
//   caller knows (a purchase or a work order's output sets it right after,
//   through setReceiptLayerCost, and a work order's return through
//   setReturnLayerCost), else the cost that left in the same document (a
//   transfer) or for the same source line (parts coming back from a job),
//   else the item's cost. An item without a cost gets a layer without one:
//   it counts at the item's cost once somebody enters it, never at zero;
// - a movement out takes from the oldest layers; a reversal of a receipt
//   takes from that receipt's own layer first; a reversal of a movement out
//   gives back exactly what it took;
// - what is left in the layers of a place is what is on hand there. What
//   comes in after stock went below zero covers that shortfall first, and
//   only the rest stays in its layer;
// - bin moves inside one site leave the layers alone;
// - stock no layer stands for (from before the method changed) gets an
//   opening layer per site, at the cost the item had then. It is written at
//   the item's next movement, in or out, before a receipt moves that cost.
//
// Layers count only from `costingMethodSince`: switching away and back
// starts again from what is on hand. While the method is on, postStock locks
// the items so that postings of one item take turns: what is on hand and
// what is in the layers can't change in between. Amounts never leave through
// events; there are none here.

type LedgerRow = {
  id: string;
  entryNumber: number;
  postingDate: string;
  itemId: string;
  siteId: string;
  quantity: string;
  reversesId: string | null;
  documentId: string | null;
  documentLineId: string | null;
};

// An opening layer names the movement it was written at, not one that
// brought its stock in, so it has no entry number of its own.
const NOT_OPENING = sql`${costLayerTable.entryNumber} > 0`;

const placeKey = (row: { itemId: string; siteId: string }) =>
  `${row.itemId}|${row.siteId}`;

/** Whether the workspace values stock first in, first out, and since when. */
export async function fifoSince(
  executor: Executor,
  workspaceId: string,
): Promise<Date | null> {
  const settings = await getFinanceSettings(workspaceId, executor);
  if (settings.costingMethod !== "fifo") return null;
  return settings.costingMethodSince ?? new Date(0);
}

async function itemCosts(
  tx: Transaction,
  workspaceId: string,
  itemIds: readonly string[],
): Promise<Map<string, string>> {
  if (itemIds.length === 0) return new Map();
  const currency = await companyCurrency(tx, workspaceId);
  const rows = await tx
    .select({ itemId: itemCostTable.itemId, unitCost: itemCostTable.unitCost })
    .from(itemCostTable)
    .where(
      and(
        inArray(itemCostTable.itemId, [...new Set(itemIds)]),
        eq(itemCostTable.currency, currency),
      ),
    );
  return new Map(rows.map((row) => [row.itemId, row.unitCost]));
}

async function openLayers(
  tx: Transaction,
  place: { itemId: string; siteId: string },
  since: Date,
): Promise<OpenLayer[]> {
  return tx
    .select({
      id: costLayerTable.id,
      receivedOn: costLayerTable.receivedOn,
      entryNumber: costLayerTable.entryNumber,
      remaining: costLayerTable.remaining,
      unitCost: costLayerTable.unitCost,
    })
    .from(costLayerTable)
    .where(
      and(
        eq(costLayerTable.itemId, place.itemId),
        eq(costLayerTable.siteId, place.siteId),
        gte(costLayerTable.createdAt, since),
        sql`${costLayerTable.remaining} > 0`,
      ),
    )
    .orderBy(asc(costLayerTable.receivedOn), asc(costLayerTable.entryNumber))
    .for("update");
}

/**
 * Gives layers without a cost the item's, now that it has one: the stock
 * counted at that cost until now, and what comes in next may move it.
 */
async function costUncosted(
  tx: Transaction,
  costs: ReadonlyMap<string, string>,
): Promise<void> {
  for (const [itemId, unitCost] of costs) {
    await tx
      .update(costLayerTable)
      .set({ unitCost })
      .where(
        and(eq(costLayerTable.itemId, itemId), isNull(costLayerTable.unitCost)),
      );
  }
}

/** On hand per site of these items; the balances already hold the posting. */
async function onHandAt(tx: Transaction, itemIds: readonly string[]) {
  return tx
    .select({
      itemId: inventoryBalanceTable.itemId,
      siteId: inventoryBalanceTable.siteId,
      onHand: sql<string>`coalesce(sum(${inventoryBalanceTable.onHand}), 0)::text`,
    })
    .from(inventoryBalanceTable)
    .where(inArray(inventoryBalanceTable.itemId, [...itemIds]))
    .groupBy(inventoryBalanceTable.itemId, inventoryBalanceTable.siteId);
}

/**
 * An opening layer for each site where the items that move now had stock no
 * layer stands for: from before first-in-first-out started. All of an item's
 * sites at once: its cost is one, and a receipt at one site would move it
 * for the stock still lying at another.
 */
async function coverEarlierStock(
  tx: Transaction,
  workspaceId: string,
  moving: readonly LedgerRow[],
  net: ReadonlyMap<string, string>,
  places: Awaited<ReturnType<typeof onHandAt>>,
  costs: ReadonlyMap<string, string>,
  since: Date,
): Promise<void> {
  const firstRows = new Map<string, LedgerRow>();
  for (const row of moving) {
    if (!firstRows.has(row.itemId)) firstRows.set(row.itemId, row);
  }
  const itemIds = [...firstRows.keys()];
  const layered = new Map(
    (
      await tx
        .select({
          itemId: costLayerTable.itemId,
          siteId: costLayerTable.siteId,
          left: sql<string>`sum(${costLayerTable.remaining})::text`,
        })
        .from(costLayerTable)
        .where(
          and(
            inArray(costLayerTable.itemId, itemIds),
            gte(costLayerTable.createdAt, since),
          ),
        )
        .groupBy(costLayerTable.itemId, costLayerTable.siteId)
    ).map((row) => [placeKey(row), row.left]),
  );
  for (const place of places) {
    const key = placeKey(place);
    const row = firstRows.get(place.itemId);
    if (!row) continue;
    const before = addDecimal(
      place.onHand,
      multiplyDecimal(net.get(key) ?? "0", "-1"),
    );
    const missing = addDecimal(
      before,
      multiplyDecimal(layered.get(key) ?? "0", "-1"),
    );
    if (compareDecimal(missing, "0") <= 0) continue;
    await openLayer(
      tx,
      workspaceId,
      { ...row, siteId: place.siteId },
      missing,
      costs.get(place.itemId) ?? null,
      true,
    );
  }
}

async function writeTakes(
  tx: Transaction,
  workspaceId: string,
  row: LedgerRow,
  takes: readonly LayerTake[],
): Promise<void> {
  for (const take of takes) {
    await tx
      .update(costLayerTable)
      .set({
        remaining: sql`${costLayerTable.remaining} - ${take.quantity}::numeric`,
      })
      .where(eq(costLayerTable.id, take.layerId));
  }
  if (takes.length === 0) return;
  await tx.insert(costLayerUseTable).values(
    takes.map((take) => ({
      workspaceId,
      layerId: take.layerId,
      ledgerEntryId: row.id,
      postingDate: row.postingDate,
      quantity: take.quantity,
      unitCost: take.unitCost,
    })),
  );
}

async function openLayer(
  tx: Transaction,
  workspaceId: string,
  row: LedgerRow,
  quantity: string,
  unitCost: string | null,
  opening = false,
): Promise<OpenLayer> {
  const [layer] = await tx
    .insert(costLayerTable)
    .values({
      workspaceId,
      itemId: row.itemId,
      siteId: row.siteId,
      ledgerEntryId: row.id,
      // The opening layer is older than anything that came in since.
      receivedOn: opening ? "0001-01-01" : row.postingDate,
      entryNumber: opening ? 0 : row.entryNumber,
      quantity,
      remaining: quantity,
      unitCost,
    })
    .returning({
      id: costLayerTable.id,
      receivedOn: costLayerTable.receivedOn,
      entryNumber: costLayerTable.entryNumber,
      remaining: costLayerTable.remaining,
      unitCost: costLayerTable.unitCost,
    });
  if (!layer) throw new Error("cost layer was not written");
  return layer;
}

/** The weighted cost that left with the document's movements out of an item. */
async function costOutOfDocument(
  tx: Transaction,
  documentId: string,
  itemId: string,
): Promise<string | null> {
  const rows = await tx
    .select({
      quantity: costLayerUseTable.quantity,
      unitCost: costLayerUseTable.unitCost,
    })
    .from(costLayerUseTable)
    .innerJoin(
      inventoryLedgerTable,
      eq(inventoryLedgerTable.id, costLayerUseTable.ledgerEntryId),
    )
    .where(
      and(
        eq(inventoryLedgerTable.documentId, documentId),
        eq(inventoryLedgerTable.itemId, itemId),
        sql`${inventoryLedgerTable.quantity} < 0`,
        isNull(inventoryLedgerTable.reversesId),
      ),
    );
  return weightedCost(rows);
}

/**
 * For parts that come back from a source line (a work order's material, a
 * part on a service job or a maintenance order): what it holds cost.
 */
async function issuedCostOf(
  tx: Transaction,
  documentLineId: string,
): Promise<string | null> {
  const [line] = await tx
    .select({
      sourceLineId: inventoryDocumentLineTable.sourceLineId,
      itemId: inventoryDocumentLineTable.itemId,
      kind: inventoryDocumentTable.kind,
      sourceType: inventoryDocumentTable.sourceType,
      sourceId: inventoryDocumentTable.sourceId,
    })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .where(eq(inventoryDocumentLineTable.id, documentLineId))
    .limit(1);
  if (line?.kind !== "issue" || !line.itemId) return null;
  if (!line.sourceType || !line.sourceId || !line.sourceLineId) return null;
  return issuedCostOfSource(tx, {
    sourceType: line.sourceType,
    sourceId: line.sourceId,
    sourceLineId: line.sourceLineId,
    itemId: line.itemId,
  });
}

/**
 * What the stock a source line holds cost, per unit: what its issues took
 * from the layers, less what came back. Null: no layers (first in, first out
 * is off), nothing held, or no known cost.
 */
export async function issuedCostOfSource(
  tx: Transaction,
  source: {
    sourceType: InventorySourceType;
    sourceId: string;
    sourceLineId: string;
    itemId: string;
  },
): Promise<string | null> {
  const ofSource = and(
    eq(inventoryDocumentTable.kind, "issue"),
    eq(inventoryDocumentTable.sourceType, source.sourceType),
    eq(inventoryDocumentTable.sourceId, source.sourceId),
    eq(inventoryDocumentLineTable.sourceLineId, source.sourceLineId),
    eq(inventoryLedgerTable.itemId, source.itemId),
  );
  const taken = await tx
    .select({
      quantity: costLayerUseTable.quantity,
      unitCost: costLayerUseTable.unitCost,
    })
    .from(costLayerUseTable)
    .innerJoin(
      inventoryLedgerTable,
      eq(inventoryLedgerTable.id, costLayerUseTable.ledgerEntryId),
    )
    .innerJoin(
      inventoryDocumentLineTable,
      eq(inventoryDocumentLineTable.id, inventoryLedgerTable.documentLineId),
    )
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryLedgerTable.documentId),
    )
    .where(
      and(
        ofSource,
        // An issue, or the reversal of one that gave its layers back.
        or(
          and(
            sql`${inventoryLedgerTable.quantity} < 0`,
            isNull(inventoryLedgerTable.reversesId),
          ),
          and(
            sql`${inventoryLedgerTable.quantity} > 0`,
            isNotNull(inventoryLedgerTable.reversesId),
          ),
        ),
      ),
    );
  const reversal = alias(inventoryLedgerTable, "reversal");
  const back = await tx
    .select({
      quantity: sql<string>`(-${costLayerTable.quantity})::text`,
      unitCost: costLayerTable.unitCost,
    })
    .from(costLayerTable)
    .innerJoin(
      inventoryLedgerTable,
      eq(inventoryLedgerTable.id, costLayerTable.ledgerEntryId),
    )
    .innerJoin(
      inventoryDocumentLineTable,
      eq(inventoryDocumentLineTable.id, inventoryLedgerTable.documentLineId),
    )
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryLedgerTable.documentId),
    )
    .where(
      and(
        ofSource,
        NOT_OPENING,
        // A return that was voided never came back.
        isNull(inventoryLedgerTable.reversesId),
        notExists(
          tx
            .select({ id: reversal.id })
            .from(reversal)
            .where(eq(reversal.reversesId, inventoryLedgerTable.id)),
        ),
      ),
    );
  return weightedCost([...taken, ...back]);
}

/**
 * Takes what is in a place's layers beyond what is on hand there: the part
 * of what came in that went to stock below zero. Each layer opened now
 * carries its own use, so the cost set on its receipt still reaches it.
 */
async function coverShortfall(
  tx: Transaction,
  workspaceId: string,
  row: LedgerRow,
  onHand: string,
  opened: ReadonlyMap<string, LedgerRow>,
  since: Date,
): Promise<void> {
  const layers = await openLayers(tx, row, since);
  let excess = compareDecimal(onHand, "0") > 0 ? `-${onHand}` : "0";
  for (const layer of layers) excess = addDecimal(excess, layer.remaining);
  if (compareDecimal(excess, "0") <= 0) return;
  for (const take of takeFromLayers(layers, excess).takes) {
    await writeTakes(tx, workspaceId, opened.get(take.layerId) ?? row, [take]);
  }
}

/**
 * Follows freshly written ledger rows with cost layers. Called once from
 * postStock, inside its transaction, after the rows and balances are
 * written. Does nothing unless the workspace uses first-in-first-out.
 */
export async function recordCostLayers(
  tx: Transaction,
  workspaceId: string,
  ledgerEntryIds: readonly string[],
): Promise<void> {
  if (ledgerEntryIds.length === 0) return;
  const since = await fifoSince(tx, workspaceId);
  if (!since) return;
  const rows: LedgerRow[] = await tx
    .select({
      id: inventoryLedgerTable.id,
      entryNumber: inventoryLedgerTable.entryNumber,
      postingDate: inventoryLedgerTable.postingDate,
      itemId: inventoryLedgerTable.itemId,
      siteId: inventoryLedgerTable.siteId,
      quantity: inventoryLedgerTable.quantity,
      reversesId: inventoryLedgerTable.reversesId,
      documentId: inventoryLedgerTable.documentId,
      documentLineId: inventoryLedgerTable.documentLineId,
    })
    .from(inventoryLedgerTable)
    .where(inArray(inventoryLedgerTable.id, [...ledgerEntryIds]))
    .orderBy(asc(inventoryLedgerTable.entryNumber));

  // Bin moves inside a site net to zero there: the layers stay as they are.
  const net = new Map<string, string>();
  for (const row of rows) {
    net.set(
      placeKey(row),
      addDecimal(net.get(placeKey(row)) ?? "0", row.quantity),
    );
  }
  const moving = rows.filter(
    (row) => compareDecimal(net.get(placeKey(row)) ?? "0", "0") !== 0,
  );
  if (moving.length === 0) return;
  const costs = await itemCosts(
    tx,
    workspaceId,
    moving.map((row) => row.itemId),
  );

  const places = await onHandAt(tx, [
    ...new Set(moving.map((row) => row.itemId)),
  ]);
  await costUncosted(tx, costs);
  await coverEarlierStock(tx, workspaceId, moving, net, places, costs, since);

  const isOut = (row: LedgerRow) => compareDecimal(row.quantity, "0") < 0;
  /** The layers opened now, with the movement that opened each. */
  const opened = new Map<string, LedgerRow>();
  const open = async (
    row: LedgerRow,
    quantity: string,
    unitCost: string | null,
  ) => {
    const layer = await openLayer(tx, workspaceId, row, quantity, unitCost);
    opened.set(layer.id, row);
  };

  // What is given back first: a corrected issue takes it again right away.
  for (const row of moving) {
    if (isOut(row) || !row.reversesId) continue;
    // Gives back exactly what the movement out took.
    const taken = await tx
      .select({
        layerId: costLayerUseTable.layerId,
        quantity: costLayerUseTable.quantity,
        unitCost: costLayerUseTable.unitCost,
      })
      .from(costLayerUseTable)
      .where(eq(costLayerUseTable.ledgerEntryId, row.reversesId));
    let left = row.quantity;
    const back: LayerTake[] = [];
    for (const take of taken) {
      if (compareDecimal(left, "0") <= 0) break;
      if (compareDecimal(take.quantity, "0") <= 0) continue;
      const quantity =
        compareDecimal(take.quantity, left) <= 0 ? take.quantity : left;
      back.push({
        layerId: take.layerId,
        quantity: multiplyDecimal(quantity, "-1"),
        unitCost: take.unitCost,
      });
      left = addDecimal(left, `-${quantity}`);
    }
    await writeTakes(tx, workspaceId, row, back);
    if (compareDecimal(left, "0") > 0) {
      await open(
        row,
        left,
        weightedCost(taken) ?? costs.get(row.itemId) ?? null,
      );
    }
  }

  // Then out, so what comes in within the same document can take its cost.
  /** What a corrected receipt line's stock cost, per document line. */
  const takenBack = new Map<string, LayerTake[]>();
  for (const row of moving) {
    if (!isOut(row)) continue;
    const quantity = multiplyDecimal(row.quantity, "-1");
    let firstLayerId: string | null = null;
    if (row.reversesId) {
      const [own] = await tx
        .select({ id: costLayerTable.id })
        .from(costLayerTable)
        .where(
          and(eq(costLayerTable.ledgerEntryId, row.reversesId), NOT_OPENING),
        )
        .limit(1);
      firstLayerId = own?.id ?? null;
    }
    const { takes } = takeFromLayers(
      await openLayers(tx, row, since),
      quantity,
      firstLayerId,
    );
    await writeTakes(tx, workspaceId, row, takes);
    if (row.reversesId && row.documentLineId) {
      takenBack.set(row.documentLineId, [
        ...(takenBack.get(row.documentLineId) ?? []),
        ...takes,
      ]);
    }
  }

  for (const row of moving) {
    if (isOut(row) || row.reversesId) continue;
    const line = row.documentLineId;
    const carried =
      (line ? weightedCost(takenBack.get(line) ?? []) : null) ??
      (row.documentId
        ? await costOutOfDocument(tx, row.documentId, row.itemId)
        : null) ??
      (line ? await issuedCostOf(tx, line) : null);
    await open(row, row.quantity, carried ?? costs.get(row.itemId) ?? null);
  }

  const onHand = new Map(
    places.map((place) => [placeKey(place), place.onHand]),
  );
  const lastIn = new Map(
    moving.filter((row) => !isOut(row)).map((row) => [placeKey(row), row]),
  );
  for (const [key, row] of lastIn) {
    await coverShortfall(
      tx,
      workspaceId,
      row,
      onHand.get(key) ?? "0",
      opened,
      since,
    );
  }
}

/**
 * The price a purchase or a work order's output came in at, put on the
 * layers its receipt opened (in the same transaction, before anything
 * took from them). `receiptKey` is the stock document of a purchase or the
 * document line of an output, as item-cost/service.ts names it.
 */
export async function setReceiptLayerCost(
  tx: Transaction,
  input: {
    workspaceId: string;
    itemId: string;
    unitCost: string;
    currency: string;
    receiptKey?: string | null;
    source: "purchase" | "production";
  },
): Promise<void> {
  if (!input.receiptKey) return;
  await setLayerCosts(tx, {
    ...input,
    where:
      input.source === "purchase"
        ? eq(inventoryLedgerTable.documentId, input.receiptKey)
        : or(
            eq(inventoryLedgerTable.documentLineId, input.receiptKey),
            eq(inventoryLedgerTable.documentId, input.receiptKey),
          ),
  });
}

/**
 * Puts the cost a work order was credited for returned material on the
 * layers that return opened, so the stock gains exactly what the order lost.
 * Only part of it may have been charged: `credited` pieces come back at
 * `unitCost`, the rest at the item's cost.
 */
export async function setReturnLayerCost(
  tx: Transaction,
  input: {
    workspaceId: string;
    itemId: string;
    documentLineId: string;
    quantity: string;
    credited: string;
    unitCost: string;
    currency: string;
  },
): Promise<void> {
  const { credited, quantity, ...rest } = input;
  if (!(await fifoSince(tx, input.workspaceId))) return;
  let { unitCost } = input;
  const uncharged = addDecimal(quantity, `-${credited}`);
  if (
    compareDecimal(uncharged, "0") > 0 &&
    input.currency === (await companyCurrency(tx, input.workspaceId))
  ) {
    const cost = (await itemCosts(tx, input.workspaceId, [input.itemId])).get(
      input.itemId,
    );
    unitCost =
      weightedCost([
        { quantity: credited, unitCost },
        { quantity: uncharged, unitCost: cost ?? null },
      ]) ?? unitCost;
  }
  await setLayerCosts(tx, {
    ...rest,
    unitCost,
    where: eq(inventoryLedgerTable.documentLineId, input.documentLineId),
  });
}

/** Sets the cost of the layers these movements in opened. */
async function setLayerCosts(
  tx: Transaction,
  input: {
    workspaceId: string;
    itemId: string;
    unitCost: string;
    currency: string;
    where: SQL | undefined;
  },
): Promise<void> {
  if (!(await fifoSince(tx, input.workspaceId))) return;
  const layers = await tx
    .select({
      id: costLayerTable.id,
      receivedOn: costLayerTable.receivedOn,
      ledgerEntryId: costLayerTable.ledgerEntryId,
    })
    .from(costLayerTable)
    .innerJoin(
      inventoryLedgerTable,
      eq(inventoryLedgerTable.id, costLayerTable.ledgerEntryId),
    )
    .where(
      and(
        eq(costLayerTable.itemId, input.itemId),
        isNull(inventoryLedgerTable.reversesId),
        sql`${inventoryLedgerTable.quantity} > 0`,
        input.where,
        NOT_OPENING,
        // No other movement took from it yet. Its own use covers stock that
        // was below zero, and gets the same cost.
        notExists(
          tx
            .select({ id: costLayerUseTable.id })
            .from(costLayerUseTable)
            .where(
              and(
                eq(costLayerUseTable.layerId, costLayerTable.id),
                ne(
                  costLayerUseTable.ledgerEntryId,
                  costLayerTable.ledgerEntryId,
                ),
              ),
            ),
        ),
      ),
    );
  if (layers.length === 0) return;
  const company = await companyCurrency(tx, input.workspaceId);
  for (const layer of layers) {
    const rate =
      input.currency === company
        ? "1"
        : await exchangeRateOn(tx, {
            workspaceId: input.workspaceId,
            from: input.currency,
            to: company,
            date: layer.receivedOn,
          });
    // No rate that day: the layer keeps the item's cost it opened with.
    if (rate === null) continue;
    const unitCost = multiplyDecimal(input.unitCost, rate, 6);
    await tx
      .update(costLayerTable)
      .set({ unitCost })
      .where(eq(costLayerTable.id, layer.id));
    await tx
      .update(costLayerUseTable)
      .set({ unitCost })
      .where(
        and(
          eq(costLayerUseTable.layerId, layer.id),
          eq(costLayerUseTable.ledgerEntryId, layer.ledgerEntryId),
        ),
      );
  }
}

/**
 * What each stock document line's movements out cost first in, first out:
 * the weighted cost of the layers they took, per unit, and the item's cost
 * for what took stock below zero. Layers are in the company currency, so
 * another `currency` gets nothing. Lines with no layer use, or with a part
 * nobody knows a cost for, are left out, so the caller keeps its own cost.
 */
export async function fifoCostsOfLines(
  executor: Transaction,
  workspaceId: string,
  documentLineIds: readonly string[],
  currency: string,
): Promise<Map<string, string>> {
  if (documentLineIds.length === 0) return new Map();
  if (!(await fifoSince(executor, workspaceId))) return new Map();
  if (currency !== (await companyCurrency(executor, workspaceId))) {
    return new Map();
  }
  const rows = await executor
    .select({
      documentLineId: inventoryLedgerTable.documentLineId,
      itemId: inventoryLedgerTable.itemId,
      entryId: inventoryLedgerTable.id,
      moved: inventoryLedgerTable.quantity,
      quantity: costLayerUseTable.quantity,
      unitCost: costLayerUseTable.unitCost,
    })
    .from(inventoryLedgerTable)
    .leftJoin(
      costLayerUseTable,
      eq(costLayerUseTable.ledgerEntryId, inventoryLedgerTable.id),
    )
    .where(
      and(
        eq(inventoryLedgerTable.workspaceId, workspaceId),
        inArray(inventoryLedgerTable.documentLineId, [...documentLineIds]),
        sql`${inventoryLedgerTable.quantity} < 0`,
      ),
    );
  const costs = await itemCosts(
    executor,
    workspaceId,
    rows.map((row) => row.itemId),
  );
  type Part = { quantity: string; unitCost: string | null };
  const byLine = new Map<string, { used: boolean; parts: Part[] }>();
  const uncovered = new Map<string, { line: Part[] } & Part>();
  for (const row of rows) {
    if (!row.documentLineId) continue;
    const line = byLine.get(row.documentLineId) ?? { used: false, parts: [] };
    byLine.set(row.documentLineId, line);
    const cost = costs.get(row.itemId) ?? null;
    const rest = uncovered.get(row.entryId) ?? {
      line: line.parts,
      quantity: multiplyDecimal(row.moved, "-1"),
      unitCost: cost,
    };
    uncovered.set(row.entryId, rest);
    if (row.quantity === null) continue;
    line.used = true;
    line.parts.push({
      quantity: row.quantity,
      unitCost: row.unitCost ?? cost,
    });
    rest.quantity = addDecimal(rest.quantity, `-${row.quantity}`);
  }
  for (const { line, quantity, unitCost } of uncovered.values()) {
    if (compareDecimal(quantity, "0") > 0) line.push({ quantity, unitCost });
  }
  const result = new Map<string, string>();
  for (const [lineId, { used, parts }] of byLine) {
    const cost = used ? weightedCost(parts) : null;
    if (cost !== null) result.set(lineId, cost);
  }
  return result;
}
