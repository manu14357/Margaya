import { addDecimal, compareDecimal } from "@margaya/apps";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryBalanceTable,
  inventoryDocumentTable,
  inventoryLocationTable,
  itemLotSettingsTable,
  itemTable,
  type LotKind,
  type LotStatus,
  lotHoldTable,
  lotRecallLotTable,
  lotRecallTable,
  lotTable,
  projectTable,
  qualityIssueTable,
  registerItemTable,
  siteTable,
  taskTable,
  unitTable,
  userTable,
  workOrderTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { decodeCursor, encodeCursor } from "../inventory-stock/cursor";
import { subtreeIds } from "../inventory-stock/locations";
import { numberCell } from "../inventory-stock/movements";
import { itemTextMatch } from "../inventory-stock/options";
import { notHiddenProject } from "../project/visibility";
import { escapeLikePattern } from "../search/like-pattern";
import type { CellValue } from "../task-export/encoders/cell";
import { workspaceToday } from "../utils/timezone";
import type { LotReader } from "./reader";
import {
  addDays,
  isExpired,
  loadItemLotRules,
  loadLotProperties,
  loadLotSettings,
} from "./rules";

// Reading lots: the list, one lot, and the short form other screens show.
// Where a lot is and how much of it there is comes from the balances; people
// without stock:read get null there.

export const LOT_NOT_FOUND = "Lot not found";
export const LOT_VIEWS = [
  "all",
  "in_stock",
  "expiring",
  "expired",
  "used_up",
] as const;
export type LotView = (typeof LOT_VIEWS)[number];

/** Held and rejected stock is on hand but never available. */
const lotAvailable = (status: LotStatus, available: string) =>
  status === "available" ? available : "0";

const onHandOf = sql<string>`coalesce(sum(${inventoryBalanceTable.onHand}), 0)`;
const nettableOf = sql<string>`coalesce(sum(${inventoryBalanceTable.onHand}) filter (where ${inventoryLocationTable.nettable} is not false), 0)`;

export type LotAmounts = { onHand: string; available: string; places: number };

/** What each lot has in stock; lots without any are missing. */
export async function lotAmounts(
  executor: Executor,
  lotIds: readonly string[],
): Promise<Map<string, LotAmounts>> {
  if (lotIds.length === 0) return new Map();
  const rows = await executor
    .select({
      lotId: inventoryBalanceTable.lotId,
      onHand: onHandOf,
      available: nettableOf,
      places: sql<number>`count(*) filter (where ${inventoryBalanceTable.onHand} <> 0)::int`,
    })
    .from(inventoryBalanceTable)
    .leftJoin(
      inventoryLocationTable,
      eq(inventoryLocationTable.registerItemId, inventoryBalanceTable.binId),
    )
    .where(inArray(inventoryBalanceTable.lotId, [...lotIds]))
    .groupBy(inventoryBalanceTable.lotId);
  return new Map(
    rows.map((row) => [
      row.lotId ?? "",
      {
        onHand: addDecimal(row.onHand, "0"),
        available: addDecimal(row.available, "0"),
        places: row.places,
      },
    ]),
  );
}

const lotColumns = {
  id: lotTable.id,
  number: lotTable.number,
  kind: lotTable.kind,
  status: lotTable.status,
  expiresOn: lotTable.expiresOn,
  manufacturedOn: lotTable.manufacturedOn,
  supplierLot: lotTable.supplierLot,
  supplierName: lotTable.supplierName,
  createdAt: lotTable.createdAt,
  itemId: itemTable.id,
  itemNumber: itemTable.number,
  itemRevision: itemTable.revision,
  itemName: itemTable.name,
  unitCode: unitTable.code,
  nearDays: itemLotSettingsTable.nearExpiryDays,
};

const selectLots = (executor: Executor) =>
  executor
    .select({
      ...lotColumns,
      createdKey: sql<string>`${lotTable.createdAt}::text`,
    })
    .from(lotTable)
    .innerJoin(itemTable, eq(itemTable.id, lotTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .leftJoin(
      itemLotSettingsTable,
      eq(itemLotSettingsTable.itemId, lotTable.itemId),
    )
    .$dynamic();

type LotRowSummary = Awaited<ReturnType<typeof selectLots>>[number];

export type ExpiryState = "expired" | "soon" | null;

export type LotSummary = {
  id: string;
  number: string;
  kind: LotKind;
  status: LotStatus;
  item: {
    id: string;
    number: string;
    revision: string;
    name: string;
    unitCode: string;
  };
  expiresOn: string | null;
  expiry: ExpiryState;
  manufacturedOn: string | null;
  supplierLot: string | null;
  supplierName: string | null;
  createdAt: Date;
  /** Null without stock:read. */
  onHand: string | null;
  available: string | null;
  places: number | null;
};

async function summaries(
  executor: Executor,
  reader: Pick<LotReader, "workspaceId" | "stock">,
  rows: readonly LotRowSummary[],
): Promise<LotSummary[]> {
  const [amounts, settings, today] = await Promise.all([
    reader.stock
      ? lotAmounts(
          executor,
          rows.map((row) => row.id),
        )
      : null,
    loadLotSettings(executor, reader.workspaceId),
    workspaceToday(reader.workspaceId, executor),
  ]);
  return rows.map((row) => {
    const own = amounts?.get(row.id) ?? {
      onHand: "0",
      available: "0",
      places: 0,
    };
    const soon = addDays(today, row.nearDays ?? settings.nearExpiryDays);
    return {
      id: row.id,
      number: row.number,
      kind: row.kind,
      status: row.status,
      item: {
        id: row.itemId,
        number: row.itemNumber,
        revision: row.itemRevision,
        name: row.itemName,
        unitCode: row.unitCode,
      },
      expiresOn: row.expiresOn,
      expiry: isExpired(row.expiresOn, today)
        ? "expired"
        : row.expiresOn && row.expiresOn <= soon
          ? "soon"
          : null,
      manufacturedOn: row.manufacturedOn,
      supplierLot: row.supplierLot,
      supplierName: row.supplierName,
      createdAt: row.createdAt,
      onHand: amounts ? own.onHand : null,
      // Past its expiry date nothing of it is available (P4-5).
      available: amounts
        ? isExpired(row.expiresOn, today)
          ? "0"
          : lotAvailable(row.status, own.available)
        : null,
      places: amounts ? own.places : null,
    };
  });
}

/** Short forms by id; ids of other workspaces are left out. */
export async function loadLotSummaries(
  executor: Executor,
  reader: Pick<LotReader, "workspaceId" | "stock">,
  lotIds: readonly string[],
): Promise<Map<string, LotSummary>> {
  if (lotIds.length === 0) return new Map();
  const rows = await selectLots(executor).where(
    and(
      eq(lotTable.workspaceId, reader.workspaceId),
      inArray(lotTable.id, [...lotIds]),
    ),
  );
  return new Map(
    (await summaries(executor, reader, rows)).map((lot) => [lot.id, lot]),
  );
}

export type LotFilters = {
  q?: string;
  itemId?: string;
  status?: LotStatus;
  kind?: LotKind;
  siteId?: string;
  binId?: string;
  view?: LotView;
};

/** A place with some of the lot, at this site or inside this location. */
const heldAt = (filters: LotFilters) => sql`exists (
  select 1 from ${inventoryBalanceTable}
  where ${inventoryBalanceTable.lotId} = ${lotTable.id}
    and ${inventoryBalanceTable.onHand} <> 0
    ${filters.siteId ? sql`and ${inventoryBalanceTable.siteId} = ${filters.siteId}` : sql``}
    ${filters.binId ? sql`and ${inventoryBalanceTable.binId} in ${subtreeIds(filters.binId)}` : sql``}
)`;

/** The lot's number, its supplier's, or its item, holds the text. */
function textMatch(text: string): SQL | undefined {
  const pattern = `%${escapeLikePattern(text)}%`;
  return sql`(${lotTable.number} ilike ${pattern} or ${lotTable.supplierLot} ilike ${pattern} or ${itemTextMatch(text) ?? sql`false`})`;
}

async function conditionsOf(
  reader: Pick<LotReader, "workspaceId" | "stock">,
  filters: LotFilters,
): Promise<(SQL | undefined)[]> {
  const view = filters.view ?? "all";
  const expiring = view === "expiring" || view === "expired";
  const asksStock =
    view !== "all" || Boolean(filters.siteId) || Boolean(filters.binId);
  if (asksStock && !reader.stock) {
    throw new HTTPException(403, {
      message: "Missing stock:read for a list by stock",
    });
  }
  const conditions: (SQL | undefined)[] = [
    eq(lotTable.workspaceId, reader.workspaceId),
    filters.itemId ? eq(lotTable.itemId, filters.itemId) : undefined,
    filters.status ? eq(lotTable.status, filters.status) : undefined,
    filters.kind ? eq(lotTable.kind, filters.kind) : undefined,
    filters.q?.trim() ? textMatch(filters.q.trim()) : undefined,
  ];
  if (view === "used_up") {
    conditions.push(sql`not ${heldAt({})}`);
  } else if (asksStock) {
    conditions.push(heldAt(filters));
  }
  if (expiring) {
    const [today, settings] = await Promise.all([
      workspaceToday(reader.workspaceId),
      loadLotSettings(db, reader.workspaceId),
    ]);
    conditions.push(
      view === "expired"
        ? sql`${lotTable.expiresOn} < ${today}::date`
        : sql`${lotTable.expiresOn} >= ${today}::date and ${lotTable.expiresOn} <= ${today}::date + coalesce(${itemLotSettingsTable.nearExpiryDays}, ${settings.nearExpiryDays})::int`,
    );
  }
  return conditions;
}

/** Newest first; by expiry date, earliest first, in the expiry views. */
export async function listLots(
  reader: LotReader,
  input: LotFilters & { cursor?: string; limit: number },
): Promise<{ lots: LotSummary[]; nextCursor: string | null }> {
  const byExpiry = input.view === "expiring" || input.view === "expired";
  const after = input.cursor ? decodeCursor(input.cursor, 2) : null;
  const rows = await selectLots(db)
    .where(
      and(
        ...(await conditionsOf(reader, input)),
        after
          ? byExpiry
            ? sql`(${lotTable.expiresOn}, ${lotTable.id}) > (${after[0]}::date, ${after[1]})`
            : sql`(${lotTable.createdAt}, ${lotTable.id}) < (${after[0]}::timestamptz, ${after[1]})`
          : undefined,
      ),
    )
    .orderBy(
      ...(byExpiry
        ? [asc(lotTable.expiresOn), asc(lotTable.id)]
        : [desc(lotTable.createdAt), desc(lotTable.id)]),
    )
    .limit(input.limit + 1);
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return {
    lots: await summaries(db, reader, page),
    nextCursor:
      rows.length > input.limit && last
        ? encodeCursor([
            byExpiry ? (last.expiresOn ?? "") : last.createdKey,
            last.id,
          ])
        : null,
  };
}

/** Whether any lot exists, for the "nothing here yet" state. */
export async function hasLots(workspaceId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: lotTable.id })
    .from(lotTable)
    .where(eq(lotTable.workspaceId, workspaceId))
    .limit(1);
  return row !== undefined;
}

// --- one lot -----------------------------------------------------------------

async function placesOf(lotId: string, status: LotStatus, expired: boolean) {
  const rows = await db
    .select({
      onHand: inventoryBalanceTable.onHand,
      siteId: siteTable.id,
      siteCode: siteTable.code,
      siteName: siteTable.name,
      binId: registerItemTable.id,
      binCode: registerItemTable.code,
      binName: registerItemTable.name,
      nettable: inventoryLocationTable.nettable,
    })
    .from(inventoryBalanceTable)
    .innerJoin(siteTable, eq(siteTable.id, inventoryBalanceTable.siteId))
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryBalanceTable.binId),
    )
    .leftJoin(
      inventoryLocationTable,
      eq(inventoryLocationTable.registerItemId, inventoryBalanceTable.binId),
    )
    .where(
      and(
        eq(inventoryBalanceTable.lotId, lotId),
        sql`${inventoryBalanceTable.onHand} <> 0`,
      ),
    )
    .orderBy(asc(siteTable.name), asc(registerItemTable.code));
  return rows.map((row) => ({
    site: { id: row.siteId, code: row.siteCode, name: row.siteName },
    bin: row.binId
      ? { id: row.binId, code: row.binCode ?? "", name: row.binName ?? "" }
      : null,
    onHand: addDecimal(row.onHand, "0"),
    available: row.nettable !== false && status === "available" && !expired,
  }));
}

/** Orders the reader may see, by id. */
export async function visibleOrders(
  executor: Executor,
  reader: LotReader,
  orderIds: readonly string[],
) {
  if (!reader.orders || orderIds.length === 0) return new Map();
  const rows = await executor
    .select({
      id: workOrderTable.id,
      number: workOrderTable.number,
      status: workOrderTable.status,
      itemId: itemTable.id,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      itemName: itemTable.name,
      tracking: itemTable.tracking,
      unitCode: unitTable.code,
      receivedQuantity: workOrderTable.receivedQuantity,
    })
    .from(workOrderTable)
    .innerJoin(itemTable, eq(itemTable.id, workOrderTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(workOrderTable.workspaceId, reader.workspaceId),
        inArray(workOrderTable.id, [...orderIds]),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
        notHiddenProject(projectTable.id, reader.hiddenProjectIds),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

const decider = sql<string | null>`(
  select ${userTable.name} from ${userTable} where ${userTable.id} = ${lotHoldTable.releasedBy}
)`;

/**
 * A lot's holds, open ones first. Their text is for anyone who reads the lot,
 * except an NCR's: that is for who may open the NCR.
 */
async function holdsOf(lotId: string, reader: LotReader) {
  const rows = await db
    .select({
      id: lotHoldTable.id,
      source: lotHoldTable.source,
      sourceId: lotHoldTable.sourceId,
      reason: lotHoldTable.reason,
      createdAt: lotHoldTable.createdAt,
      createdBy: userTable.name,
      releasedAt: lotHoldTable.releasedAt,
      releasedBy: decider,
      releaseNote: lotHoldTable.releaseNote,
      recallNumber: lotRecallTable.number,
    })
    .from(lotHoldTable)
    .leftJoin(userTable, eq(userTable.id, lotHoldTable.createdBy))
    .leftJoin(
      lotRecallTable,
      and(
        eq(lotHoldTable.source, "recall"),
        eq(lotRecallTable.id, lotHoldTable.sourceId),
      ),
    )
    .where(
      and(
        eq(lotHoldTable.workspaceId, reader.workspaceId),
        eq(lotHoldTable.lotId, lotId),
      ),
    )
    .orderBy(
      sql`${lotHoldTable.releasedAt} is not null`,
      desc(lotHoldTable.createdAt),
    )
    .limit(100);
  const issues = await visibleIssueNumbers(
    reader,
    rows.flatMap((row) =>
      row.source === "quality" && row.sourceId ? [row.sourceId] : [],
    ),
  );
  return rows.map(({ recallNumber, ...row }) => {
    const hidden = row.source === "quality" && !issues.has(row.sourceId ?? "");
    return {
      ...row,
      // Only a source the reader may open gets a number and a link.
      sourceNumber:
        row.source === "recall"
          ? recallNumber
          : (issues.get(row.sourceId ?? "") ?? null),
      sourceId: hidden ? null : row.sourceId,
      reason: hidden ? null : row.reason,
    };
  });
}

async function visibleIssueNumbers(
  reader: LotReader,
  issueIds: readonly string[],
): Promise<Map<string, string>> {
  if (issueIds.length === 0 || !reader.can({ quality_issue: ["read"] })) {
    return new Map();
  }
  const rows = await db
    .select({ id: qualityIssueTable.id, number: qualityIssueTable.number })
    .from(qualityIssueTable)
    .innerJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId))
    .where(
      and(
        eq(qualityIssueTable.workspaceId, reader.workspaceId),
        inArray(qualityIssueTable.id, [...issueIds]),
        isNull(taskTable.deletedAt),
        notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
      ),
    );
  return new Map(rows.map((row) => [row.id, row.number]));
}

export const LOT_ACTIONS = [
  "edit",
  "hold",
  "release",
  "reject",
  "accept",
  "split",
  "merge",
  "recall",
] as const;
export type LotAction = (typeof LOT_ACTIONS)[number];

function actionsOf(
  reader: LotReader,
  lot: LotSummary,
  openHolds: number,
): LotAction[] {
  const update = reader.can({ lot: ["update"] });
  const hold = reader.can({ lot: ["hold"] });
  // Splitting and merging move stock from one number to another.
  const move = update && reader.can({ stock: ["read", "move"] });
  const inStock = compareDecimal(lot.onHand ?? "0", "0") > 0;
  const allowed: Record<LotAction, boolean> = {
    edit: update,
    hold,
    release: hold && openHolds > 0,
    reject: hold && lot.status !== "rejected",
    accept: hold && lot.status === "rejected",
    split: move && lot.kind === "batch" && inStock,
    merge: move && lot.kind === "batch" && lot.status === "available",
    recall: reader.can({ lot: ["recall"] }),
  };
  return LOT_ACTIONS.filter((action) => allowed[action]);
}

/** One lot with everything its page shows. */
export async function lotDetail(reader: LotReader, lotId: string) {
  const [row] = await db
    .select({
      properties: lotTable.properties,
      notes: lotTable.notes,
      sourceDocumentId: lotTable.sourceDocumentId,
      workOrderId: lotTable.workOrderId,
      createdBy: userTable.name,
    })
    .from(lotTable)
    .leftJoin(userTable, eq(userTable.id, lotTable.createdBy))
    .where(
      and(eq(lotTable.workspaceId, reader.workspaceId), eq(lotTable.id, lotId)),
    );
  const summary = (await loadLotSummaries(db, reader, [lotId])).get(lotId);
  if (!row || !summary) {
    throw new HTTPException(404, { message: LOT_NOT_FOUND });
  }
  const [rules, properties, holds, places, documents, orders, recalls] =
    await Promise.all([
      loadItemLotRules(db, reader.workspaceId, [summary.item.id]),
      loadLotProperties(db, [summary.item.id]),
      holdsOf(lotId, reader),
      reader.stock
        ? placesOf(lotId, summary.status, summary.expiry === "expired")
        : null,
      reader.stock && row.sourceDocumentId
        ? db
            .select({
              id: inventoryDocumentTable.id,
              number: inventoryDocumentTable.number,
              kind: inventoryDocumentTable.kind,
            })
            .from(inventoryDocumentTable)
            .where(
              and(
                eq(inventoryDocumentTable.workspaceId, reader.workspaceId),
                eq(inventoryDocumentTable.id, row.sourceDocumentId),
              ),
            )
        : [],
      visibleOrders(db, reader, row.workOrderId ? [row.workOrderId] : []),
      db
        .select({
          id: lotRecallTable.id,
          number: lotRecallTable.number,
          title: lotRecallTable.title,
          status: lotRecallTable.status,
        })
        .from(lotRecallLotTable)
        .innerJoin(
          lotRecallTable,
          eq(lotRecallTable.id, lotRecallLotTable.recallId),
        )
        .where(
          and(
            eq(lotRecallLotTable.workspaceId, reader.workspaceId),
            eq(lotRecallLotTable.lotId, lotId),
          ),
        )
        .orderBy(desc(lotRecallTable.createdAt))
        .limit(20),
    ]);
  const order = orders.get(row.workOrderId ?? "");
  const open = holds.filter((hold) => !hold.releasedAt);
  return {
    ...summary,
    notes: row.notes,
    createdBy: row.createdBy,
    expiredPolicy: rules.get(summary.item.id)?.expiredPolicy ?? "block",
    properties: (properties.get(summary.item.id) ?? []).map((property) => ({
      id: property.id,
      label: property.label,
      type: property.type,
      options: property.options,
      required: property.required,
      value: row.properties[property.id] ?? null,
    })),
    stock: places,
    holds,
    sourceDocument: documents[0] ?? null,
    workOrder: order ? { id: order.id, number: order.number } : null,
    recalls,
    allowedActions: actionsOf(reader, summary, open.length),
  };
}

// --- the list as a file --------------------------------------------------------

const LOT_CSV_HEADERS = [
  "lot",
  "kind",
  "status",
  "item",
  "revision",
  "name",
  "on_hand",
  "available",
  "unit",
  "expires_on",
  "manufactured_on",
  "supplier",
  "supplier_lot",
  "created_at",
] as const;

const EXPORT_PAGE = 500;

/** The filtered list as CSV cells, at most `max` rows; the header first. */
export async function exportLots(
  reader: LotReader,
  filters: LotFilters,
  max: number,
): Promise<{ rows: CellValue[][]; truncated: boolean }> {
  const rows: CellValue[][] = [[...LOT_CSV_HEADERS]];
  let cursor: string | undefined;
  do {
    const page = await listLots(reader, {
      ...filters,
      cursor,
      limit: Math.min(EXPORT_PAGE, max + 1 - rows.length),
    });
    for (const lot of page.lots) {
      rows.push([
        lot.number,
        lot.kind,
        lot.status,
        lot.item.number,
        lot.item.revision,
        lot.item.name,
        lot.onHand === null ? "" : numberCell(lot.onHand),
        lot.available === null ? "" : numberCell(lot.available),
        lot.item.unitCode,
        lot.expiresOn ?? "",
        lot.manufacturedOn ?? "",
        lot.supplierName ?? "",
        lot.supplierLot ?? "",
        lot.createdAt.toISOString(),
      ]);
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor && rows.length <= max);
  return { rows, truncated: Boolean(cursor) };
}
