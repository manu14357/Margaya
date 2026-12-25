import { addDecimal, compareDecimal, roundDecimal } from "@margaya/apps";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  notInArray,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type HandlingUnitKind,
  handlingUnitContentTable,
  handlingUnitSettingsTable,
  handlingUnitTable,
  inventoryBalanceTable,
  inventoryDocumentTable,
  lotTable,
  siteTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { type Executor, loadBins, loadStockItems } from "../inventory/catalog";
import { postSourceDocument } from "../inventory-document/post-source";
import { registerDocumentSource } from "../inventory-document/sources";
import { recordEvent } from "../record-event";
import { escapeLikePattern } from "../search/like-pattern";
import { assertQuantityFitsItem } from "../unit/service";
import {
  type PostingContext,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  buildSscc,
  COMPANY_PREFIX_PATTERN,
  DEFAULT_COMPANY_PREFIX,
  serialCapacity,
} from "./sscc";
import {
  HANDLING_UNIT_NOT_FOUND,
  HANDLING_UNIT_RECORD_TYPE,
  type HandlingUnitEvent,
  type HandlingUnitEventData,
  MAX_CONTENT_LINES,
  MAX_DEPTH,
} from "./types";

// Handling units: boxes and pallets goods are packed into. Packing records
// what is in a unit; the stock stays where it is, in the unit's bin, so it
// moves nothing and needs no posting. Moving a unit is one transfer through
// Inventory of everything in it and in the units nested inside, and every
// one of them takes the new bin. A unit put on a shipment counts as shipped
// once that shipment is posted; it reads as packed again when it is voided.

type UnitRow = typeof handlingUnitTable.$inferSelect;
type Actor = { workspaceId: string; userId: string };

const notFound = () =>
  new HTTPException(404, { message: HANDLING_UNIT_NOT_FOUND });
const conflict = (message: string) => new HTTPException(409, { message });
const bad = (message: string) => new HTTPException(400, { message });

/** A unit's shipment is out once posted (or on its way between sites). */
const SHIPPED_STATUSES = ["posted", "in_transit"] as const;

// --- settings ----------------------------------------------------------

export async function getUnitSettings(
  workspaceId: string,
  executor: Executor = db,
) {
  const [row] = await executor
    .select()
    .from(handlingUnitSettingsTable)
    .where(eq(handlingUnitSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return {
    companyPrefix: row?.companyPrefix ?? null,
    nextSerial: row?.nextSerial ?? 1,
  };
}

export async function updateUnitSettings(
  context: PostingContext,
  input: Actor & { companyPrefix: string | null },
) {
  const prefix = input.companyPrefix?.trim() || null;
  if (prefix !== null && !COMPANY_PREFIX_PATTERN.test(prefix)) {
    throw bad("companyPrefix: 6 to 12 digits");
  }
  const { tx } = context;
  const [before] = await tx
    .select({ companyPrefix: handlingUnitSettingsTable.companyPrefix })
    .from(handlingUnitSettingsTable)
    .where(eq(handlingUnitSettingsTable.workspaceId, input.workspaceId))
    .for("update");
  await tx
    .insert(handlingUnitSettingsTable)
    .values({
      workspaceId: input.workspaceId,
      companyPrefix: prefix,
      updatedBy: input.userId,
    })
    .onConflictDoUpdate({
      target: handlingUnitSettingsTable.workspaceId,
      set: { companyPrefix: prefix, updatedBy: input.userId },
    });
  if ((before?.companyPrefix ?? null) !== prefix) {
    context.afterCommit(() =>
      publishEvent("handling_unit.settings_changed", {
        workspaceId: input.workspaceId,
        userId: input.userId,
        fields: ["companyPrefix"],
      }),
    );
  }
  return getUnitSettings(input.workspaceId, tx);
}

/** The next number, taken under the settings row's lock. */
async function takeNumber(tx: Transaction, workspaceId: string) {
  await tx
    .insert(handlingUnitSettingsTable)
    .values({ workspaceId })
    .onConflictDoNothing();
  const [row] = await tx
    .select()
    .from(handlingUnitSettingsTable)
    .where(eq(handlingUnitSettingsTable.workspaceId, workspaceId))
    .for("update");
  if (!row) throw new Error("No handling unit settings");
  const prefix = row.companyPrefix ?? DEFAULT_COMPANY_PREFIX;
  // Numbers typed elsewhere, or made before a prefix change, are skipped.
  let serial = row.nextSerial;
  for (let tries = 0; tries < 50; tries += 1) {
    if (serial >= serialCapacity(prefix)) {
      throw conflict(
        "Every number of this company prefix is used; set another one in the Inventory settings",
      );
    }
    const number = buildSscc(prefix, serial);
    serial += 1;
    const [taken] = await tx
      .select({ id: handlingUnitTable.id })
      .from(handlingUnitTable)
      .where(
        and(
          eq(handlingUnitTable.workspaceId, workspaceId),
          eq(handlingUnitTable.number, number),
        ),
      )
      .limit(1);
    if (taken) continue;
    await tx
      .update(handlingUnitSettingsTable)
      .set({ nextSerial: serial })
      .where(eq(handlingUnitSettingsTable.workspaceId, workspaceId));
    return number;
  }
  throw conflict("No free handling unit number was found");
}

// --- reading -----------------------------------------------------------

/** Units whose shipment is out; one query for many. */
async function shippedIds(
  executor: Executor,
  units: readonly Pick<UnitRow, "id" | "shipmentDocumentId">[],
): Promise<Set<string>> {
  const docIds = [
    ...new Set(units.flatMap((unit) => unit.shipmentDocumentId ?? [])),
  ];
  if (docIds.length === 0) return new Set();
  const rows = await executor
    .select({ id: inventoryDocumentTable.id })
    .from(inventoryDocumentTable)
    .where(
      and(
        inArray(inventoryDocumentTable.id, docIds),
        inArray(inventoryDocumentTable.status, [...SHIPPED_STATUSES]),
      ),
    );
  const out = new Set(rows.map((row) => row.id));
  return new Set(
    units
      .filter(
        (unit) => unit.shipmentDocumentId && out.has(unit.shipmentDocumentId),
      )
      .map((unit) => unit.id),
  );
}

export async function lockUnit(
  tx: Transaction,
  workspaceId: string,
  unitId: string,
): Promise<UnitRow | undefined> {
  const [row] = await tx
    .select()
    .from(handlingUnitTable)
    .where(
      and(
        eq(handlingUnitTable.id, unitId),
        eq(handlingUnitTable.workspaceId, workspaceId),
      ),
    )
    .for("update");
  return row;
}

async function lockEditable(tx: Transaction, workspaceId: string, id: string) {
  const unit = await lockUnit(tx, workspaceId, id);
  if (!unit) throw notFound();
  if ((await shippedIds(tx, [unit])).has(unit.id)) {
    throw conflict("This unit is shipped");
  }
  return unit;
}

/** A unit and every unit nested inside it, the unit first. */
async function withDescendants(
  executor: Executor,
  unit: UnitRow,
): Promise<UnitRow[]> {
  const out = [unit];
  let level = [unit.id];
  for (let depth = 0; depth < MAX_DEPTH + 1 && level.length > 0; depth += 1) {
    const children = await executor
      .select()
      .from(handlingUnitTable)
      .where(inArray(handlingUnitTable.parentId, level));
    out.push(...children);
    level = children.map((child) => child.id);
  }
  return out;
}

async function depthOf(executor: Executor, unit: UnitRow): Promise<number> {
  let depth = 1;
  let parentId = unit.parentId;
  while (parentId && depth <= MAX_DEPTH + 1) {
    const [parent] = await executor
      .select({ parentId: handlingUnitTable.parentId })
      .from(handlingUnitTable)
      .where(eq(handlingUnitTable.id, parentId))
      .limit(1);
    depth += 1;
    parentId = parent?.parentId ?? null;
  }
  return depth;
}

export async function listUnits(
  workspaceId: string,
  query: {
    siteId?: string;
    view?: "packing" | "closed" | "shipped" | "all";
    q?: string;
    documentId?: string;
    topLevel?: boolean;
    outerFor?: string;
    limit: number;
    offset: number;
  },
) {
  const inner = query.outerFor
    ? await loadUnit(db, workspaceId, query.outerFor)
    : null;
  const inside = inner ? await withDescendants(db, inner) : [];
  const text = query.q?.trim();
  const shipped = sql`exists (select 1 from ${inventoryDocumentTable} where ${inventoryDocumentTable.id} = ${handlingUnitTable.shipmentDocumentId} and ${inventoryDocumentTable.status} in ('posted', 'in_transit'))`;
  const view = query.view ?? "all";
  const where: SQL | undefined = and(
    eq(handlingUnitTable.workspaceId, workspaceId),
    query.siteId ? eq(handlingUnitTable.siteId, query.siteId) : undefined,
    query.documentId
      ? eq(handlingUnitTable.shipmentDocumentId, query.documentId)
      : undefined,
    query.topLevel ? isNull(handlingUnitTable.parentId) : undefined,
    // What nestUnit takes: open units at the same bin, none of them inside
    // the unit. The one it is in already says nothing new.
    inner
      ? and(
          eq(handlingUnitTable.siteId, inner.siteId),
          inner.binId
            ? eq(handlingUnitTable.binId, inner.binId)
            : isNull(handlingUnitTable.binId),
          eq(handlingUnitTable.status, "open"),
          sql`not ${shipped}`,
          notInArray(handlingUnitTable.id, [
            ...inside.map((unit) => unit.id),
            ...(inner.parentId ? [inner.parentId] : []),
          ]),
        )
      : undefined,
    text
      ? ilike(handlingUnitTable.number, `%${escapeLikePattern(text)}%`)
      : undefined,
    view === "shipped" ? shipped : undefined,
    view === "packing"
      ? and(eq(handlingUnitTable.status, "open"), sql`not ${shipped}`)
      : undefined,
    view === "closed"
      ? and(eq(handlingUnitTable.status, "closed"), sql`not ${shipped}`)
      : undefined,
  );
  const rows = await db
    .select()
    .from(handlingUnitTable)
    .where(where)
    .orderBy(desc(handlingUnitTable.createdAt), desc(handlingUnitTable.id))
    .limit(query.limit + 1)
    .offset(query.offset);
  const page = rows.slice(0, query.limit);
  return {
    units: await summaries(db, page),
    hasMore: rows.length > query.limit,
  };
}

async function summaries(executor: Executor, units: readonly UnitRow[]) {
  if (units.length === 0) return [];
  const ids = units.map((unit) => unit.id);
  const shipped = await shippedIds(executor, units);
  const counts = await executor
    .select({
      unitId: handlingUnitContentTable.unitId,
      lines: sql<number>`count(*)::int`,
    })
    .from(handlingUnitContentTable)
    .where(inArray(handlingUnitContentTable.unitId, ids))
    .groupBy(handlingUnitContentTable.unitId);
  const children = await executor
    .select({
      parentId: handlingUnitTable.parentId,
      count: sql<number>`count(*)::int`,
    })
    .from(handlingUnitTable)
    .where(inArray(handlingUnitTable.parentId, ids))
    .groupBy(handlingUnitTable.parentId);
  const parentIds = units.flatMap((unit) => unit.parentId ?? []);
  const parents = parentIds.length
    ? await executor
        .select({ id: handlingUnitTable.id, number: handlingUnitTable.number })
        .from(handlingUnitTable)
        .where(inArray(handlingUnitTable.id, parentIds))
    : [];
  const docIds = units.flatMap((unit) => unit.shipmentDocumentId ?? []);
  const docs = docIds.length
    ? await executor
        .select({
          id: inventoryDocumentTable.id,
          number: inventoryDocumentTable.number,
          status: inventoryDocumentTable.status,
        })
        .from(inventoryDocumentTable)
        .where(inArray(inventoryDocumentTable.id, docIds))
    : [];
  const siteIds = [...new Set(units.map((unit) => unit.siteId))];
  const sites = await executor
    .select({ id: siteTable.id, name: siteTable.name })
    .from(siteTable)
    .where(inArray(siteTable.id, siteIds));
  const bins = await loadBins(
    executor,
    units[0]?.workspaceId ?? "",
    units.flatMap((unit) => unit.binId ?? []),
  );
  const lineCount = new Map(counts.map((row) => [row.unitId, row.lines]));
  const childCount = new Map(children.map((row) => [row.parentId, row.count]));
  const parentNumber = new Map(parents.map((row) => [row.id, row.number]));
  const docById = new Map(docs.map((row) => [row.id, row]));
  const siteName = new Map(sites.map((row) => [row.id, row.name]));
  return units.map((unit) => {
    const doc = unit.shipmentDocumentId
      ? docById.get(unit.shipmentDocumentId)
      : undefined;
    return {
      id: unit.id,
      number: unit.number,
      kind: unit.kind,
      status: shipped.has(unit.id) ? ("shipped" as const) : unit.status,
      siteId: unit.siteId,
      siteName: siteName.get(unit.siteId) ?? "",
      binId: unit.binId,
      binCode: unit.binId ? (bins.get(unit.binId)?.code ?? null) : null,
      parentId: unit.parentId,
      parentNumber: unit.parentId
        ? (parentNumber.get(unit.parentId) ?? null)
        : null,
      shipment: doc
        ? { id: doc.id, number: doc.number, status: doc.status }
        : null,
      lineCount: lineCount.get(unit.id) ?? 0,
      childCount: childCount.get(unit.id) ?? 0,
      note: unit.note,
      closedAt: unit.closedAt,
      createdAt: unit.createdAt,
    };
  });
}

async function loadUnit(
  executor: Executor,
  workspaceId: string,
  unitId: string,
): Promise<UnitRow> {
  const [unit] = await executor
    .select()
    .from(handlingUnitTable)
    .where(
      and(
        eq(handlingUnitTable.id, unitId),
        eq(handlingUnitTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!unit) throw notFound();
  return unit;
}

export async function getUnit(workspaceId: string, unitId: string) {
  const unit = await loadUnit(db, workspaceId, unitId);
  const [summary] = await summaries(db, [unit]);
  if (!summary) throw notFound();
  const contents = await db
    .select({
      id: handlingUnitContentTable.id,
      itemId: handlingUnitContentTable.itemId,
      lotId: handlingUnitContentTable.lotId,
      lotNumber: lotTable.number,
      quantity: handlingUnitContentTable.quantity,
    })
    .from(handlingUnitContentTable)
    .leftJoin(lotTable, eq(lotTable.id, handlingUnitContentTable.lotId))
    .where(eq(handlingUnitContentTable.unitId, unit.id))
    .orderBy(asc(handlingUnitContentTable.createdAt));
  const items = await loadStockItems(
    db,
    workspaceId,
    contents.map((row) => row.itemId),
  );
  const children = await db
    .select()
    .from(handlingUnitTable)
    .where(eq(handlingUnitTable.parentId, unit.id))
    .orderBy(asc(handlingUnitTable.createdAt));
  return {
    ...summary,
    contents: contents.map((row) => {
      const item = items.get(row.itemId);
      return {
        id: row.id,
        itemId: row.itemId,
        itemNumber: item?.number ?? "",
        itemName: item?.name ?? "",
        unitCode: item?.unitCode ?? null,
        lotId: row.lotId,
        lotNumber: row.lotNumber ?? null,
        quantity: roundDecimal(row.quantity),
      };
    }),
    children: await summaries(db, children),
  };
}

/** Text for the label: "40 × P-1001, 2 more". */
export async function labelFields(workspaceId: string, unitId: string) {
  const unit = await getUnit(workspaceId, unitId).catch(() => null);
  if (!unit) return null;
  const parts = unit.contents
    .slice(0, 2)
    .map((row) => `${roundDecimal(row.quantity)} × ${row.itemNumber}`);
  const more = unit.contents.length - parts.length + unit.childCount;
  return {
    number: unit.number,
    kind: unit.kind,
    contents: [...parts, ...(more > 0 ? [`+${more}`] : [])].join(", "),
    destination: unit.shipment?.number ?? unit.binCode ?? unit.siteName,
  };
}

// --- events ------------------------------------------------------------

function announce(
  context: PostingContext,
  event: HandlingUnitEvent,
  unit: UnitRow,
  userId: string | null,
  status?: string,
) {
  const data: HandlingUnitEventData = {
    workspaceId: unit.workspaceId,
    unitId: unit.id,
    number: unit.number,
    siteId: unit.siteId,
    status: status ?? unit.status,
    shipmentDocumentId: unit.shipmentDocumentId,
    userId,
  };
  context.afterCommit(() => publishEvent(event, data));
}

function history(
  tx: Transaction,
  unit: UnitRow,
  action: string,
  userId: string | null,
  changes: Record<string, unknown> = {},
) {
  return recordEvent(tx, {
    workspaceId: unit.workspaceId,
    recordType: HANDLING_UNIT_RECORD_TYPE,
    recordId: unit.id,
    action,
    actorId: userId,
    changes,
  });
}

// --- writes ------------------------------------------------------------

export async function createUnit(
  context: PostingContext,
  input: Actor & {
    kind: HandlingUnitKind;
    siteId?: string | null;
    binId?: string | null;
    parentId?: string | null;
    note?: string | null;
  },
): Promise<UnitRow> {
  const { tx } = context;
  let siteId = input.siteId ?? null;
  let binId = input.binId ?? null;
  let parentId: string | null = null;
  if (input.parentId) {
    const parent = await lockEditable(tx, input.workspaceId, input.parentId);
    if (parent.status !== "open") {
      throw conflict("Reopen the outer unit before packing into it");
    }
    if ((await depthOf(tx, parent)) >= MAX_DEPTH) {
      throw bad(`Units nest at most ${MAX_DEPTH} deep`);
    }
    siteId = parent.siteId;
    binId = parent.binId;
    parentId = parent.id;
  }
  if (!siteId) throw bad("siteId: choose a site");
  if (!binId) throw bad("binId: choose the bin it is packed at");
  const bins = await loadBins(tx, input.workspaceId, [binId]);
  const bin = bins.get(binId);
  if (!bin || bin.siteId !== siteId) {
    throw bad("binId: a bin of the unit's site");
  }
  const number = await takeNumber(tx, input.workspaceId);
  const [unit] = await tx
    .insert(handlingUnitTable)
    .values({
      workspaceId: input.workspaceId,
      number,
      kind: input.kind,
      parentId,
      siteId,
      binId,
      note: input.note?.trim() || null,
      createdBy: input.userId,
    })
    .returning();
  if (!unit) throw new Error("The unit was not saved");
  await history(tx, unit, "created", input.userId);
  announce(context, "handling_unit.created", unit, input.userId);
  return unit;
}

export async function updateUnit(
  context: PostingContext,
  input: Actor & {
    unitId: string;
    kind?: HandlingUnitKind;
    note?: string | null;
  },
) {
  const { tx } = context;
  const unit = await lockEditable(tx, input.workspaceId, input.unitId);
  const set: Partial<UnitRow> = {};
  if (input.kind && input.kind !== unit.kind) set.kind = input.kind;
  if (input.note !== undefined) {
    const note = input.note?.trim() || null;
    if (note !== unit.note) set.note = note;
  }
  if (Object.keys(set).length === 0) return unit;
  const [saved] = await tx
    .update(handlingUnitTable)
    .set(set)
    .where(eq(handlingUnitTable.id, unit.id))
    .returning();
  if (!saved) throw notFound();
  await history(tx, saved, "updated", input.userId, {
    fields: Object.keys(set),
  });
  announce(context, "handling_unit.contents_changed", saved, input.userId);
  return saved;
}

/** On hand at a bin for an item (and lot), less what other units hold. */
async function freeToPack(
  tx: Transaction,
  unit: UnitRow,
  itemId: string,
  lotId: string | null,
): Promise<string> {
  const [balance] = await tx
    .select({
      onHand: sql<string>`coalesce(trim_scale(sum(${inventoryBalanceTable.onHand})), 0)::text`,
    })
    .from(inventoryBalanceTable)
    .where(
      and(
        eq(inventoryBalanceTable.workspaceId, unit.workspaceId),
        eq(inventoryBalanceTable.siteId, unit.siteId),
        unit.binId
          ? eq(inventoryBalanceTable.binId, unit.binId)
          : isNull(inventoryBalanceTable.binId),
        eq(inventoryBalanceTable.itemId, itemId),
        lotId
          ? eq(inventoryBalanceTable.lotId, lotId)
          : isNull(inventoryBalanceTable.lotId),
      ),
    );
  const [packed] = await tx
    .select({
      quantity: sql<string>`coalesce(trim_scale(sum(${handlingUnitContentTable.quantity})), 0)::text`,
    })
    .from(handlingUnitContentTable)
    .innerJoin(
      handlingUnitTable,
      eq(handlingUnitTable.id, handlingUnitContentTable.unitId),
    )
    .where(
      and(
        eq(handlingUnitTable.workspaceId, unit.workspaceId),
        eq(handlingUnitTable.siteId, unit.siteId),
        unit.binId
          ? eq(handlingUnitTable.binId, unit.binId)
          : isNull(handlingUnitTable.binId),
        eq(handlingUnitContentTable.itemId, itemId),
        lotId
          ? eq(handlingUnitContentTable.lotId, lotId)
          : isNull(handlingUnitContentTable.lotId),
        sql`not exists (select 1 from ${inventoryDocumentTable} where ${inventoryDocumentTable.id} = ${handlingUnitTable.shipmentDocumentId} and ${inventoryDocumentTable.status} in ('posted', 'in_transit'))`,
      ),
    );
  return addDecimal(balance?.onHand ?? "0", `-${packed?.quantity ?? "0"}`);
}

/** Packs stock that is in the unit's bin; nothing moves. */
export async function packUnit(
  context: PostingContext,
  input: Actor & {
    unitId: string;
    itemId: string;
    lotId?: string | null;
    quantity: string;
  },
) {
  const { tx } = context;
  const unit = await lockEditable(tx, input.workspaceId, input.unitId);
  if (unit.status !== "open") throw conflict("Reopen the unit to pack it");
  const quantity = roundDecimal(input.quantity);
  if (compareDecimal(quantity, "0") <= 0) {
    throw bad("quantity: a number above zero");
  }
  const items = await loadStockItems(tx, input.workspaceId, [input.itemId]);
  const item = items.get(input.itemId);
  if (!item) throw new HTTPException(404, { message: "Item not found" });
  assertQuantityFitsItem(quantity, item);
  const lotId = input.lotId ?? null;
  const hasLots = item.tracking === "batch" || item.tracking === "serial";
  if (hasLots !== Boolean(lotId)) {
    throw bad(
      hasLots
        ? `${item.number}: choose the batch or serial`
        : `${item.number}: has no batches or serials`,
    );
  }
  if (lotId) {
    const [lot] = await tx
      .select({ id: lotTable.id, itemId: lotTable.itemId })
      .from(lotTable)
      .where(
        and(
          eq(lotTable.id, lotId),
          eq(lotTable.workspaceId, input.workspaceId),
        ),
      )
      .limit(1);
    if (!lot || lot.itemId !== item.id) {
      throw new HTTPException(404, { message: "Lot not found" });
    }
  }
  // Two people packing the same bin take turns on its balance rows.
  await tx
    .select({ id: inventoryBalanceTable.id })
    .from(inventoryBalanceTable)
    .where(
      and(
        eq(inventoryBalanceTable.workspaceId, unit.workspaceId),
        eq(inventoryBalanceTable.siteId, unit.siteId),
        eq(inventoryBalanceTable.itemId, item.id),
      ),
    )
    .for("update");
  const free = await freeToPack(tx, unit, item.id, lotId);
  if (compareDecimal(quantity, free) > 0) {
    throw new HTTPException(422, {
      message: `${item.number}: only ${compareDecimal(free, "0") > 0 ? roundDecimal(free) : "0"} ${item.unitCode} in this bin is not packed yet`,
    });
  }
  const [lines] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(handlingUnitContentTable)
    .where(eq(handlingUnitContentTable.unitId, unit.id));
  const [existing] = await tx
    .select()
    .from(handlingUnitContentTable)
    .where(
      and(
        eq(handlingUnitContentTable.unitId, unit.id),
        eq(handlingUnitContentTable.itemId, item.id),
        lotId
          ? eq(handlingUnitContentTable.lotId, lotId)
          : isNull(handlingUnitContentTable.lotId),
      ),
    )
    .limit(1);
  if (existing) {
    await tx
      .update(handlingUnitContentTable)
      .set({ quantity: addDecimal(existing.quantity, quantity) })
      .where(eq(handlingUnitContentTable.id, existing.id));
  } else {
    if ((lines?.count ?? 0) >= MAX_CONTENT_LINES) {
      throw bad(`A unit holds at most ${MAX_CONTENT_LINES} lines`);
    }
    await tx.insert(handlingUnitContentTable).values({
      workspaceId: unit.workspaceId,
      unitId: unit.id,
      itemId: item.id,
      lotId,
      quantity,
    });
  }
  await history(tx, unit, "packed", input.userId, { item: item.number });
  announce(context, "handling_unit.contents_changed", unit, input.userId);
  return unit;
}

/** Takes a line out of the unit, all or `quantity` of it. */
export async function unpackUnit(
  context: PostingContext,
  input: Actor & {
    unitId: string;
    contentId: string;
    quantity?: string | null;
  },
) {
  const { tx } = context;
  const unit = await lockEditable(tx, input.workspaceId, input.unitId);
  if (unit.status !== "open") throw conflict("Reopen the unit to unpack it");
  const [line] = await tx
    .select()
    .from(handlingUnitContentTable)
    .where(
      and(
        eq(handlingUnitContentTable.id, input.contentId),
        eq(handlingUnitContentTable.unitId, unit.id),
      ),
    )
    .limit(1);
  if (!line) throw new HTTPException(404, { message: "Line not found" });
  const take = input.quantity ? roundDecimal(input.quantity) : line.quantity;
  if (compareDecimal(take, "0") <= 0) throw bad("quantity: above zero");
  const left = addDecimal(line.quantity, `-${take}`);
  if (compareDecimal(left, "0") < 0) {
    throw bad("quantity: more than the unit holds");
  }
  if (compareDecimal(left, "0") > 0) {
    const items = await loadStockItems(tx, input.workspaceId, [line.itemId]);
    const item = items.get(line.itemId);
    if (item) assertQuantityFitsItem(take, item);
  }
  if (compareDecimal(left, "0") === 0) {
    await tx
      .delete(handlingUnitContentTable)
      .where(eq(handlingUnitContentTable.id, line.id));
  } else {
    await tx
      .update(handlingUnitContentTable)
      .set({ quantity: left })
      .where(eq(handlingUnitContentTable.id, line.id));
  }
  await history(tx, unit, "unpacked", input.userId);
  announce(context, "handling_unit.contents_changed", unit, input.userId);
  return unit;
}

export async function setUnitStatus(
  context: PostingContext,
  input: Actor & { unitId: string; status: "open" | "closed" },
) {
  const { tx } = context;
  const unit = await lockEditable(tx, input.workspaceId, input.unitId);
  if (unit.status === input.status) return unit;
  if (input.status === "open" && unit.shipmentDocumentId) {
    throw conflict("Take the unit off its shipment first");
  }
  const [saved] = await tx
    .update(handlingUnitTable)
    .set(
      input.status === "closed"
        ? { status: "closed", closedBy: input.userId, closedAt: new Date() }
        : { status: "open", closedBy: null, closedAt: null },
    )
    .where(eq(handlingUnitTable.id, unit.id))
    .returning();
  if (!saved) throw notFound();
  await history(
    tx,
    saved,
    input.status === "closed" ? "closed" : "reopened",
    input.userId,
  );
  announce(
    context,
    input.status === "closed"
      ? "handling_unit.closed"
      : "handling_unit.reopened",
    saved,
    input.userId,
  );
  return saved;
}

/** Puts a unit inside another at the same bin, or takes it out (null). */
export async function nestUnit(
  context: PostingContext,
  input: Actor & { unitId: string; parentId: string | null },
) {
  const { tx } = context;
  const unit = await lockEditable(tx, input.workspaceId, input.unitId);
  if (unit.shipmentDocumentId) {
    throw conflict("Take the unit off its shipment first");
  }
  if (input.parentId === unit.parentId) return unit;
  if (input.parentId) {
    const parent = await lockEditable(tx, input.workspaceId, input.parentId);
    if (parent.status !== "open") {
      throw conflict("Reopen the outer unit before packing into it");
    }
    if (parent.siteId !== unit.siteId || parent.binId !== unit.binId) {
      throw conflict("Move the unit to the outer unit's bin first");
    }
    const inside = await withDescendants(tx, unit);
    if (inside.some((row) => row.id === parent.id)) {
      throw bad("A unit can't go inside itself");
    }
    const below = Math.max(
      ...(await Promise.all(inside.map((row) => depthOf(tx, row)))),
    );
    const own = await depthOf(tx, unit);
    if ((await depthOf(tx, parent)) + (below - own) + 1 > MAX_DEPTH) {
      throw bad(`Units nest at most ${MAX_DEPTH} deep`);
    }
  }
  const [saved] = await tx
    .update(handlingUnitTable)
    .set({ parentId: input.parentId })
    .where(eq(handlingUnitTable.id, unit.id))
    .returning();
  if (!saved) throw notFound();
  await history(
    tx,
    saved,
    input.parentId ? "nested" : "unnested",
    input.userId,
  );
  announce(context, "handling_unit.contents_changed", saved, input.userId);
  return saved;
}

/**
 * Moves an outer unit and everything in it to another bin of its site: one
 * transfer through Inventory, then every unit inside takes the new bin.
 */
export async function moveUnit(input: {
  workspaceId: string;
  userId: string;
  unitId: string;
  toBinId: string;
  postingDate?: string | null;
  acknowledgedWarnings?: readonly string[];
  idempotencyKey?: string | null;
}) {
  const { result } = await withSafePosting(
    {
      workspaceId: input.workspaceId,
      userId: input.userId,
      scope: "handling_unit_move",
      recordType: HANDLING_UNIT_RECORD_TYPE,
      recordId: input.unitId,
      idempotencyKey: input.idempotencyKey,
      lock: (tx) => lockUnit(tx, input.workspaceId, input.unitId),
      notFoundMessage: HANDLING_UNIT_NOT_FOUND,
    },
    async (unit, context) => {
      const { tx } = context;
      if ((await shippedIds(tx, [unit])).has(unit.id)) {
        throw conflict("This unit is shipped");
      }
      if (unit.parentId) {
        throw conflict("Move the outer unit: this one moves with it");
      }
      if (unit.binId === input.toBinId) {
        return { documentId: null, number: null };
      }
      const bins = await loadBins(tx, input.workspaceId, [input.toBinId]);
      const bin = bins.get(input.toBinId);
      if (!bin || bin.siteId !== unit.siteId) {
        throw bad("toBinId: a bin of the unit's site");
      }
      const units = await withDescendants(tx, unit);
      const contents = await tx
        .select()
        .from(handlingUnitContentTable)
        .where(
          inArray(
            handlingUnitContentTable.unitId,
            units.map((row) => row.id),
          ),
        )
        .orderBy(asc(handlingUnitContentTable.id));
      let posted: { documentId: string; number: string } | null = null;
      if (contents.length > 0) {
        const doc = await postSourceDocument(context, {
          workspaceId: input.workspaceId,
          userId: input.userId,
          kind: "transfer",
          siteId: unit.siteId,
          postingDate:
            input.postingDate ?? (await workspaceToday(input.workspaceId, tx)),
          source: { type: HANDLING_UNIT_RECORD_TYPE, id: unit.id },
          reference: unit.number,
          postStock: true,
          acknowledgedWarnings: input.acknowledgedWarnings,
          lines: contents.map((line) => ({
            itemId: line.itemId,
            quantity: line.quantity,
            binId: unit.binId,
            toBinId: input.toBinId,
            sourceLineId: line.id,
            lots: line.lotId
              ? [{ lotId: line.lotId, quantity: line.quantity }]
              : undefined,
          })),
        });
        posted = { documentId: doc.documentId, number: doc.number };
      }
      await tx
        .update(handlingUnitTable)
        .set({ binId: input.toBinId })
        .where(
          inArray(
            handlingUnitTable.id,
            units.map((row) => row.id),
          ),
        );
      await history(tx, unit, "moved", input.userId, {
        to: bin.code,
        document: posted?.number ?? null,
      });
      announce(context, "handling_unit.moved", unit, input.userId);
      return posted ?? { documentId: null, number: null };
    },
  );
  return result;
}

/**
 * Puts a closed outer unit on a shipment of its site, or takes it off
 * (null). Units nested inside go with it. A posted shipment only takes
 * units on; taking one off a shipment that is out is refused.
 */
export async function setUnitShipment(
  context: PostingContext,
  input: Actor & { unitId: string; documentId: string | null },
) {
  const { tx } = context;
  const unit = await lockEditable(tx, input.workspaceId, input.unitId);
  if (unit.parentId) {
    throw conflict("Put the outer unit on the shipment: this one goes with it");
  }
  if (input.documentId === unit.shipmentDocumentId) return unit;
  if (input.documentId) {
    if (unit.status !== "closed") throw conflict("Close the unit first");
    const [doc] = await tx
      .select({
        id: inventoryDocumentTable.id,
        kind: inventoryDocumentTable.kind,
        status: inventoryDocumentTable.status,
        siteId: inventoryDocumentTable.siteId,
      })
      .from(inventoryDocumentTable)
      .where(
        and(
          eq(inventoryDocumentTable.id, input.documentId),
          eq(inventoryDocumentTable.workspaceId, input.workspaceId),
        ),
      )
      .limit(1);
    if (doc?.kind !== "shipment") {
      throw new HTTPException(404, { message: "Shipment not found" });
    }
    if (doc.status === "voided") throw conflict("The shipment is voided");
    if (doc.siteId && doc.siteId !== unit.siteId) {
      throw conflict("The shipment leaves from another site");
    }
  }
  const units = await withDescendants(tx, unit);
  await tx
    .update(handlingUnitTable)
    .set({ shipmentDocumentId: input.documentId })
    .where(
      inArray(
        handlingUnitTable.id,
        units.map((row) => row.id),
      ),
    );
  const saved = { ...unit, shipmentDocumentId: input.documentId };
  await history(
    tx,
    saved,
    input.documentId ? "put_on_shipment" : "taken_off_shipment",
    input.userId,
  );
  announce(context, "handling_unit.shipment_changed", saved, input.userId);
  return saved;
}

export async function deleteUnit(
  context: PostingContext,
  input: Actor & { unitId: string },
) {
  const { tx } = context;
  const unit = await lockEditable(tx, input.workspaceId, input.unitId);
  if (unit.shipmentDocumentId) {
    throw conflict("Take the unit off its shipment first");
  }
  // Units inside come out at the same bin; contents go with the unit.
  await tx
    .update(handlingUnitTable)
    .set({ parentId: unit.parentId })
    .where(eq(handlingUnitTable.parentId, unit.id));
  await tx.delete(handlingUnitTable).where(eq(handlingUnitTable.id, unit.id));
  announce(context, "handling_unit.deleted", unit, input.userId);
}

/** Closed outer units of a site that are not on a shipment yet. */
export async function unitsForShipment(
  workspaceId: string,
  siteId: string,
  page: { limit: number; offset: number },
) {
  const rows = await db
    .select()
    .from(handlingUnitTable)
    .where(
      and(
        eq(handlingUnitTable.workspaceId, workspaceId),
        eq(handlingUnitTable.siteId, siteId),
        eq(handlingUnitTable.status, "closed"),
        isNull(handlingUnitTable.parentId),
        isNull(handlingUnitTable.shipmentDocumentId),
      ),
    )
    .orderBy(desc(handlingUnitTable.createdAt), desc(handlingUnitTable.id))
    .limit(page.limit + 1)
    .offset(page.offset);
  return {
    units: await summaries(db, rows.slice(0, page.limit)),
    hasMore: rows.length > page.limit,
  };
}

// A unit's move is undone by moving it back, not by voiding the transfer:
// the void would put the stock back while the unit kept its new bin.
registerDocumentSource(HANDLING_UNIT_RECORD_TYPE, {
  read: { stock: ["read"] },
  async onReversed() {
    throw conflict(
      "This transfer moved a handling unit: move the unit back instead",
    );
  },
  async label(workspaceId, sourceIds) {
    if (sourceIds.length === 0) return new Map();
    const rows = await db
      .select({ id: handlingUnitTable.id, number: handlingUnitTable.number })
      .from(handlingUnitTable)
      .where(
        and(
          eq(handlingUnitTable.workspaceId, workspaceId),
          inArray(handlingUnitTable.id, sourceIds),
        ),
      );
    return new Map(
      rows.map((row) => [row.id, { number: row.number, projectId: null }]),
    );
  },
});
