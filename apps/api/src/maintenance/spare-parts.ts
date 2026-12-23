import {
  addDecimal,
  compareDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  itemCostTable,
  lotTable,
  maintenanceOrderTable,
  maintenancePartTable,
  maintenancePlanTable,
  projectTable,
  registerItemTable,
  siteTable,
  taskTable,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  type Executor,
  loadStockItems,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import { isInventoryAppOn } from "../inventory/platform";
import {
  postSourceDocument,
  registerDocumentSource,
} from "../inventory-document/post-source";
import type { LotQuantity } from "../lot/service";
import { checkedQuantity, usableItems } from "../service-job/lines";
import { backParts, isStocked, placesOf } from "../service-job/used";
import {
  lockOrder,
  type PostingContext,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { recordEvent } from "./platform";

// Spare parts of maintenance plans and orders. A plan lists what its work
// usually takes; each order it creates gets a copy. On an order, parts are
// issued from stock as Inventory documents of kind "issue" with the order as
// their source (the one stock function), and brought back the same way.
// What open orders have not issued yet is reserved for that work.
//
// Quantities only: no price or cost reaches history, events or hints. The
// value of what was issued is read with cost:read only.

export const MAINTENANCE_ORDER_SOURCE = "maintenance_order" as const;
export const PARTS_CHANGED_EVENT = "maintenance.parts_changed" as const;
export const MAX_PARTS_PER_RECORD = 100;
export const MAX_PART_NOTE = 500;
export const PART_NOT_FOUND = "Part not found";

/** Statuses whose parts no longer count as reserved or can be issued. */
const CLOSED = ["completed", "cancelled"];

export type PartRow = typeof maintenancePartTable.$inferSelect;
export type PartOwner = { kind: "plan" | "order"; id: string };
type OrderLock = typeof maintenanceOrderTable.$inferSelect & {
  projectId: string;
};

export type PartsChangedEvent = {
  workspaceId: string;
  orderId?: string;
  planId?: string;
  projectId: string | null;
  userId: string | null;
};

const ownerColumn = (owner: PartOwner) =>
  owner.kind === "plan"
    ? maintenancePartTable.planId
    : maintenancePartTable.orderId;

const isClosed = (status: string) => CLOSED.includes(status);

// --- reading ------------------------------------------------------------------

/** What each order part holds from stock now, per bin and lot. */
export async function stockOnOrder(
  executor: Executor,
  workspaceId: string,
  orderId: string,
) {
  const rows = await executor
    .select({
      partId: inventoryDocumentLineTable.sourceLineId,
      siteId: inventoryLedgerTable.siteId,
      binId: inventoryLedgerTable.binId,
      lotId: inventoryLedgerTable.lotId,
      lotNumber: lotTable.number,
      quantity: sql<string>`(-sum(${inventoryLedgerTable.quantity}))::text`,
    })
    .from(inventoryLedgerTable)
    .innerJoin(
      inventoryDocumentLineTable,
      eq(inventoryDocumentLineTable.id, inventoryLedgerTable.documentLineId),
    )
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryLedgerTable.documentId),
    )
    .leftJoin(lotTable, eq(lotTable.id, inventoryLedgerTable.lotId))
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, workspaceId),
        eq(inventoryDocumentTable.sourceType, MAINTENANCE_ORDER_SOURCE),
        eq(inventoryDocumentTable.sourceId, orderId),
      ),
    )
    .groupBy(
      inventoryDocumentLineTable.sourceLineId,
      inventoryLedgerTable.siteId,
      inventoryLedgerTable.binId,
      inventoryLedgerTable.lotId,
      lotTable.number,
    )
    .orderBy(sql`max(${inventoryLedgerTable.entryNumber}) desc`);
  return rows.flatMap((row) =>
    row.partId && compareDecimal(row.quantity, "0") > 0
      ? [{ ...row, partId: row.partId, quantity: roundDecimal(row.quantity) }]
      : [],
  );
}

/** The batches and serial numbers each part of an order still holds. */
async function lotsOnOrder(workspaceId: string, orderId: string) {
  const byPart = new Map<
    string,
    Map<string, { id: string; number: string; quantity: string }>
  >();
  for (const row of await stockOnOrder(db, workspaceId, orderId)) {
    if (!row.lotId) continue;
    const lots = byPart.get(row.partId) ?? new Map();
    byPart.set(row.partId, lots);
    // One lot can have left from several locations.
    lots.set(row.lotId, {
      id: row.lotId,
      number: row.lotNumber ?? "",
      quantity: roundDecimal(
        addDecimal(lots.get(row.lotId)?.quantity ?? "0", row.quantity),
      ),
    });
  }
  return byPart;
}

/** The documents that moved an order's parts, newest first. */
async function orderDocuments(workspaceId: string, orderId: string) {
  return db
    .select({
      id: inventoryDocumentTable.id,
      number: inventoryDocumentTable.number,
      status: inventoryDocumentTable.status,
      postedAt: inventoryDocumentTable.postedAt,
    })
    .from(inventoryDocumentTable)
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, workspaceId),
        eq(inventoryDocumentTable.sourceType, MAINTENANCE_ORDER_SOURCE),
        eq(inventoryDocumentTable.sourceId, orderId),
      ),
    )
    .orderBy(sql`${inventoryDocumentTable.createdAt} desc`)
    .limit(50);
}

export type PartRights = {
  update: boolean;
  issue: boolean;
  cost: boolean;
};

/** A plan's or an order's parts, shaped for the screen. */
export async function listParts(
  workspaceId: string,
  owner: PartOwner,
  rights: PartRights,
  status: string | null = null,
) {
  const rows = await db
    .select({
      part: maintenancePartTable,
      siteName: siteTable.name,
      binName: registerItemTable.name,
    })
    .from(maintenancePartTable)
    .leftJoin(siteTable, eq(siteTable.id, maintenancePartTable.siteId))
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, maintenancePartTable.binId),
    )
    .where(
      and(
        eq(maintenancePartTable.workspaceId, workspaceId),
        eq(ownerColumn(owner), owner.id),
      ),
    )
    .orderBy(asc(maintenancePartTable.position), asc(maintenancePartTable.id));
  const items = await loadStockItems(
    db,
    workspaceId,
    rows.map((row) => row.part.itemId),
  );
  const costs =
    rights.cost && rows.length > 0
      ? new Map(
          (
            await db
              .select({
                itemId: itemCostTable.itemId,
                unitCost: itemCostTable.unitCost,
                currency: itemCostTable.currency,
              })
              .from(itemCostTable)
              .where(
                inArray(
                  itemCostTable.itemId,
                  rows.map((row) => row.part.itemId),
                ),
              )
          ).map((row) => [row.itemId, row]),
        )
      : new Map<string, { unitCost: string; currency: string }>();
  // One sum needs one currency: costs in several leave the value out.
  const currencies = new Set([...costs.values()].map((cost) => cost.currency));
  const currency = currencies.size === 1 ? ([...currencies][0] ?? null) : null;
  const lots =
    owner.kind === "order" &&
    rows.some(
      ({ part }) =>
        ["batch", "serial"].includes(items.get(part.itemId)?.tracking ?? "") &&
        compareDecimal(part.issuedQuantity, "0") > 0,
    )
      ? await lotsOnOrder(workspaceId, owner.id)
      : null;
  const inventoryOn = await isInventoryAppOn(workspaceId);
  const open = owner.kind === "plan" || status === null || !isClosed(status);
  let value: string | null = rights.cost && currencies.size <= 1 ? "0" : null;
  const parts = rows.map(({ part, siteName, binName }) => {
    const item = items.get(part.itemId);
    const left = addDecimal(part.quantity, `-${part.issuedQuantity}`);
    const unitCost = rights.cost
      ? (costs.get(part.itemId)?.unitCost ?? null)
      : null;
    if (value !== null && unitCost !== null) {
      value = addDecimal(value, multiplyDecimal(part.issuedQuantity, unitCost));
    }
    const stocked = item ? isStocked(item) : false;
    return {
      id: part.id,
      item: {
        id: part.itemId,
        number: item?.number ?? "",
        revision: item?.revision ?? "",
        name: item?.name ?? "",
        unitCode: item?.unitCode ?? "",
        unitDecimals: item?.unitDecimals ?? 6,
        tracking: item?.tracking ?? "none",
      },
      quantity: roundDecimal(part.quantity),
      issuedQuantity: roundDecimal(part.issuedQuantity),
      issuedLots: [...(lots?.get(part.id)?.values() ?? [])].sort((a, b) =>
        a.number.localeCompare(b.number, undefined, { numeric: true }),
      ),
      reservedQuantity:
        owner.kind === "order" && open && compareDecimal(left, "0") > 0
          ? roundDecimal(left)
          : "0",
      site: part.siteId ? { id: part.siteId, name: siteName ?? "" } : null,
      bin: part.binId ? { id: part.binId, name: binName ?? "" } : null,
      note: part.note,
      stocked,
      unitCost,
    };
  });
  const documents =
    owner.kind === "order" ? await orderDocuments(workspaceId, owner.id) : [];
  return {
    parts,
    documents: documents.map((document) => ({
      ...document,
      postedAt: document.postedAt ? document.postedAt.toISOString() : null,
    })),
    issuedValue: value === null ? null : roundDecimal(value),
    currency: rights.cost ? currency : null,
    canEdit: rights.update && open,
    // Issuing moves stock: Inventory on, stock:move, and an open order.
    canIssue:
      owner.kind === "order" && rights.update && rights.issue && inventoryOn,
    open,
  };
}

/** What open maintenance orders still have to take of one item. */
export async function reservedForItem(
  workspaceId: string,
  itemId: string,
  hiddenProjectIds: readonly string[],
) {
  const left = sql<string>`trim_scale(sum(${maintenancePartTable.quantity} - ${maintenancePartTable.issuedQuantity}))::text`;
  const rows = await db
    .select({
      id: maintenanceOrderTable.id,
      number: maintenanceOrderTable.number,
      title: taskTable.title,
      plannedStart: maintenanceOrderTable.plannedStart,
      status: maintenanceOrderTable.lastStatus,
      quantity: left,
    })
    .from(maintenancePartTable)
    .innerJoin(
      maintenanceOrderTable,
      eq(maintenanceOrderTable.id, maintenancePartTable.orderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(maintenancePartTable.workspaceId, workspaceId),
        eq(maintenancePartTable.itemId, itemId),
        notInArray(maintenanceOrderTable.lastStatus, CLOSED),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
        sql`${maintenancePartTable.quantity} > ${maintenancePartTable.issuedQuantity}`,
        hiddenProjectIds.length > 0
          ? notInArray(taskTable.projectId, [...hiddenProjectIds])
          : undefined,
      ),
    )
    .groupBy(maintenanceOrderTable.id, taskTable.title)
    .orderBy(
      sql`${maintenanceOrderTable.plannedStart} asc nulls last`,
      asc(maintenanceOrderTable.number),
    );
  const LISTED = 20;
  return {
    total: roundDecimal(
      rows.reduce((sum, row) => addDecimal(sum, row.quantity), "0"),
    ),
    orders: rows.slice(0, LISTED).map((row) => ({
      id: row.id,
      number: row.number,
      title: row.title,
      status: row.status,
      plannedStart: row.plannedStart ? row.plannedStart.toISOString() : null,
      quantity: roundDecimal(row.quantity),
    })),
    more: Math.max(0, rows.length - LISTED),
  };
}

// --- writing --------------------------------------------------------------------

async function lockOrderRow(
  tx: Transaction,
  workspaceId: string,
  orderId: string,
): Promise<OrderLock | undefined> {
  const [row] = await tx
    .select({ order: maintenanceOrderTable, projectId: taskTable.projectId })
    .from(maintenanceOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
    .where(
      and(
        eq(maintenanceOrderTable.workspaceId, workspaceId),
        eq(maintenanceOrderTable.id, orderId),
      ),
    )
    .for("update", { of: maintenanceOrderTable });
  return row ? { ...row.order, projectId: row.projectId } : undefined;
}

async function lockPlanRow(
  tx: Transaction,
  workspaceId: string,
  planId: string,
) {
  const [row] = await tx
    .select()
    .from(maintenancePlanTable)
    .where(
      and(
        eq(maintenancePlanTable.workspaceId, workspaceId),
        eq(maintenancePlanTable.id, planId),
      ),
    )
    .for("update");
  return row;
}

type Caller = {
  workspaceId: string;
  userId: string;
  idempotencyKey?: string | null;
};

/**
 * One safe posting on a plan or an order: its row locked, so two people
 * editing or issuing take turns. Publishes the hint after the commit.
 */
async function onOwner<Result>(
  call: Caller & { owner: PartOwner },
  scope: string,
  run: (
    owner: { status: string | null; projectId: string | null },
    context: PostingContext,
  ) => Promise<Result>,
): Promise<Result> {
  const { owner } = call;
  const { result } = await withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: `maintenance.${scope}`,
      recordType:
        owner.kind === "plan" ? "maintenance_plan" : "maintenance_order",
      recordId: owner.id,
      idempotencyKey: call.idempotencyKey,
      notFoundMessage:
        owner.kind === "plan" ? "Plan not found" : "Order not found",
      lock: async (tx) => {
        if (owner.kind === "plan") {
          const plan = await lockPlanRow(tx, call.workspaceId, owner.id);
          return plan
            ? { status: null as string | null, projectId: plan.projectId }
            : undefined;
        }
        const order = await lockOrderRow(tx, call.workspaceId, owner.id);
        return order
          ? {
              status: order.lastStatus as string | null,
              projectId: order.projectId as string | null,
            }
          : undefined;
      },
    },
    async (row, context) => {
      const result = await run(row, context);
      context.afterCommit(() =>
        publishEvent(PARTS_CHANGED_EVENT, {
          workspaceId: call.workspaceId,
          ...(owner.kind === "plan"
            ? { planId: owner.id }
            : { orderId: owner.id }),
          projectId: row.projectId,
          userId: call.userId,
        } satisfies PartsChangedEvent),
      );
      return result;
    },
  );
  return result;
}

function history(
  tx: Transaction,
  workspaceId: string,
  owner: PartOwner,
  userId: string | null,
  action: string,
  changes: Record<string, unknown>,
) {
  return recordEvent(tx, {
    workspaceId,
    recordType:
      owner.kind === "plan" ? "maintenance_plan" : "maintenance_order",
    recordId: owner.id,
    action,
    actorId: userId,
    changes,
  });
}

function assertOpen(owner: PartOwner, status: string | null) {
  if (owner.kind === "order" && status && isClosed(status)) {
    throw new HTTPException(409, {
      message: "The order is closed. Reopen its task to change its parts.",
    });
  }
}

async function checkPlace(
  tx: Transaction,
  workspaceId: string,
  siteId: string | null | undefined,
  binId: string | null | undefined,
) {
  if (siteId) {
    const [site] = await tx
      .select({ id: siteTable.id })
      .from(siteTable)
      .where(
        and(eq(siteTable.id, siteId), eq(siteTable.workspaceId, workspaceId)),
      )
      .limit(1);
    if (!site)
      throw new HTTPException(400, { message: "siteId: site not found" });
  }
  if (binId) {
    const [bin] = await tx
      .select({ id: registerItemTable.id })
      .from(registerItemTable)
      .where(
        and(
          eq(registerItemTable.id, binId),
          eq(registerItemTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!bin) throw new HTTPException(400, { message: "binId: bin not found" });
  }
}

export type PartInput = {
  itemId: string;
  quantity: string;
  siteId?: string | null;
  binId?: string | null;
  note?: string | null;
};

const cleanNote = (note: string | null | undefined) =>
  note?.trim().slice(0, MAX_PART_NOTE) || null;

export function addPart(
  call: Caller & { owner: PartOwner; input: PartInput },
): Promise<{ id: string }> {
  const { workspaceId, userId, owner, input } = call;
  return onOwner(call, "part_add", async ({ status }, { tx }) => {
    assertOpen(owner, status);
    const item = (await usableItems(tx, workspaceId, [input.itemId])).get(
      input.itemId,
    );
    if (!item) throw new HTTPException(400, { message: "Item not found" });
    const quantity = checkedQuantity(input.quantity, item);
    await checkPlace(tx, workspaceId, input.siteId, input.binId);
    const [{ count, last } = { count: 0, last: -1 }] = await tx
      .select({
        count: sql<number>`count(*)::int`,
        last: sql<number>`coalesce(max(${maintenancePartTable.position}), -1)::int`,
      })
      .from(maintenancePartTable)
      .where(eq(ownerColumn(owner), owner.id));
    if (count >= MAX_PARTS_PER_RECORD) {
      throw new HTTPException(422, {
        message: `At most ${MAX_PARTS_PER_RECORD} parts`,
      });
    }
    const [row] = await tx
      .insert(maintenancePartTable)
      .values({
        workspaceId,
        planId: owner.kind === "plan" ? owner.id : null,
        orderId: owner.kind === "order" ? owner.id : null,
        itemId: item.id,
        quantity,
        siteId: input.siteId ?? null,
        binId: input.binId ?? null,
        note: cleanNote(input.note),
        position: last + 1,
        createdBy: userId,
      })
      .returning({ id: maintenancePartTable.id });
    if (!row) throw new Error("The part was not written");
    await history(tx, workspaceId, owner, userId, "part_added", {
      part: stockItemLabel(item),
      quantity,
      unit: item.unitCode,
    });
    return { id: row.id };
  });
}

async function lockPart(
  tx: Transaction,
  owner: PartOwner,
  partId: string,
): Promise<PartRow> {
  const [part] = await tx
    .select()
    .from(maintenancePartTable)
    .where(
      and(
        eq(maintenancePartTable.id, partId),
        eq(ownerColumn(owner), owner.id),
      ),
    )
    .for("update");
  if (!part) throw new HTTPException(404, { message: PART_NOT_FOUND });
  return part;
}

export function updatePart(
  call: Caller & {
    owner: PartOwner;
    partId: string;
    input: Partial<Omit<PartInput, "itemId">>;
  },
): Promise<null> {
  const { workspaceId, userId, owner, input } = call;
  return onOwner(call, "part_update", async ({ status }, { tx }) => {
    assertOpen(owner, status);
    const part = await lockPart(tx, owner, call.partId);
    const item = (await loadStockItems(tx, workspaceId, [part.itemId])).get(
      part.itemId,
    );
    const quantity =
      input.quantity === undefined
        ? undefined
        : checkedQuantity(input.quantity, item ?? null);
    await checkPlace(tx, workspaceId, input.siteId, input.binId);
    await tx
      .update(maintenancePartTable)
      .set({
        ...(quantity !== undefined ? { quantity } : {}),
        ...(input.siteId !== undefined ? { siteId: input.siteId } : {}),
        ...(input.binId !== undefined ? { binId: input.binId } : {}),
        ...(input.note !== undefined ? { note: cleanNote(input.note) } : {}),
      })
      .where(eq(maintenancePartTable.id, part.id));
    await history(tx, workspaceId, owner, userId, "part_changed", {
      part: item ? stockItemLabel(item) : null,
      ...(quantity !== undefined
        ? { quantity: { from: roundDecimal(part.quantity), to: quantity } }
        : {}),
    });
    return null;
  });
}

export function removePart(
  call: Caller & { owner: PartOwner; partId: string },
): Promise<null> {
  const { workspaceId, userId, owner } = call;
  return onOwner(call, "part_remove", async ({ status }, { tx }) => {
    assertOpen(owner, status);
    const part = await lockPart(tx, owner, call.partId);
    // Stock it took stays on the order's history: bring it back first.
    if (compareDecimal(part.issuedQuantity, "0") > 0) {
      throw new HTTPException(409, {
        message: "Some of this part was issued. Bring it back first.",
      });
    }
    await tx
      .delete(maintenancePartTable)
      .where(eq(maintenancePartTable.id, part.id));
    const item = (await loadStockItems(tx, workspaceId, [part.itemId])).get(
      part.itemId,
    );
    await history(tx, workspaceId, owner, userId, "part_removed", {
      part: item ? stockItemLabel(item) : null,
    });
    return null;
  });
}

/** The site parts come from: the one named, the part's own, else the only one. */
async function siteFor(
  tx: Transaction,
  workspaceId: string,
  siteId: string | null | undefined,
): Promise<string> {
  const sites = await tx
    .select({ id: siteTable.id })
    .from(siteTable)
    .where(
      and(
        eq(siteTable.workspaceId, workspaceId),
        isNull(siteTable.archivedAt),
        siteId ? eq(siteTable.id, siteId) : undefined,
      ),
    )
    .limit(2);
  const [site] = sites;
  if (siteId && !site) {
    throw new HTTPException(400, { message: "siteId: site not found" });
  }
  if (!site || sites.length > 1) {
    throw new HTTPException(422, {
      message: "Choose the site this part comes from",
    });
  }
  return site.id;
}

async function stockedItem(
  tx: Transaction,
  workspaceId: string,
  itemId: string,
): Promise<StockItem> {
  const item = (await loadStockItems(tx, workspaceId, [itemId])).get(itemId);
  if (!item || !isStocked(item)) {
    throw new HTTPException(422, {
      message: "This part is not kept in stock, so it can't be issued",
    });
  }
  return item;
}

async function assertInventoryOn(workspaceId: string) {
  if (!(await isInventoryAppOn(workspaceId))) {
    throw new HTTPException(422, {
      message: "Turn on the Inventory app to issue parts from stock",
    });
  }
}

/**
 * Takes a part out of stock for the order: all that is still reserved when
 * no quantity is given. One stock document of kind "issue".
 */
export async function issuePart(
  call: Caller & {
    orderId: string;
    partId: string;
    quantity?: string | null;
    siteId?: string | null;
    binId?: string | null;
    lots?: readonly LotQuantity[];
    acknowledgedWarnings?: readonly string[];
  },
): Promise<{ documentId: string; number: string }> {
  const { workspaceId, userId } = call;
  await assertInventoryOn(workspaceId);
  const owner: PartOwner = { kind: "order", id: call.orderId };
  return onOwner(
    { ...call, owner },
    "part_issue",
    async ({ status }, context) => {
      const { tx } = context;
      assertOpen(owner, status);
      const part = await lockPart(tx, owner, call.partId);
      const item = await stockedItem(tx, workspaceId, part.itemId);
      const left = addDecimal(part.quantity, `-${part.issuedQuantity}`);
      const asked =
        call.quantity ?? (compareDecimal(left, "0") > 0 ? left : null);
      if (!asked) {
        throw new HTTPException(422, {
          message: "All of this part was issued. Say how much more to issue.",
        });
      }
      const quantity = checkedQuantity(asked, item);
      const siteId = await siteFor(tx, workspaceId, call.siteId ?? part.siteId);
      const binId =
        call.binId !== undefined
          ? call.binId
          : part.siteId === siteId
            ? part.binId
            : null;
      const posted = await postSourceDocument(context, {
        workspaceId,
        userId,
        kind: "issue",
        siteId,
        postingDate: await workspaceToday(workspaceId, tx),
        source: { type: MAINTENANCE_ORDER_SOURCE, id: owner.id },
        lines: (
          await placesOf(tx, {
            workspaceId,
            siteId,
            item,
            quantity,
            binId,
            lots: call.lots,
          })
        ).map((place) => ({
          ...place,
          itemId: item.id,
          sourceLineId: part.id,
          direction: "out" as const,
        })),
        postStock: true,
        acknowledgedWarnings: call.acknowledgedWarnings,
      });
      await tx
        .update(maintenancePartTable)
        .set({ issuedQuantity: addDecimal(part.issuedQuantity, quantity) })
        .where(eq(maintenancePartTable.id, part.id));
      await history(tx, workspaceId, owner, userId, "part_issued", {
        part: stockItemLabel(item),
        quantity,
        unit: item.unitCode,
        document: posted.number,
      });
      return { documentId: posted.documentId, number: posted.number };
    },
  );
}

/** Brings issued parts back to stock, where they came from by default. */
export async function returnPart(
  call: Caller & {
    orderId: string;
    partId: string;
    quantity?: string | null;
    binId?: string | null;
    lots?: readonly LotQuantity[];
    acknowledgedWarnings?: readonly string[];
  },
): Promise<{ documentId: string; number: string }> {
  const { workspaceId, userId } = call;
  await assertInventoryOn(workspaceId);
  const owner: PartOwner = { kind: "order", id: call.orderId };
  return onOwner({ ...call, owner }, "part_return", async (_owner, context) => {
    const { tx } = context;
    const part = await lockPart(tx, owner, call.partId);
    const item = await stockedItem(tx, workspaceId, part.itemId);
    const quantity = checkedQuantity(
      call.quantity ?? part.issuedQuantity,
      item,
    );
    if (compareDecimal(quantity, part.issuedQuantity) > 0) {
      throw new HTTPException(422, {
        message: `Only ${roundDecimal(part.issuedQuantity)} was issued`,
      });
    }
    const here = (await stockOnOrder(tx, workspaceId, owner.id)).filter(
      (row) => row.partId === part.id,
    );
    const [first] = here;
    if (!first) {
      throw new HTTPException(422, {
        message: `Only ${roundDecimal(part.issuedQuantity)} was issued`,
      });
    }
    const posted = await postSourceDocument(context, {
      workspaceId,
      userId,
      kind: "issue",
      siteId: first.siteId,
      postingDate: await workspaceToday(workspaceId, tx),
      source: { type: MAINTENANCE_ORDER_SOURCE, id: owner.id },
      lines: backParts({
        item,
        quantity,
        binId: call.binId,
        lots: call.lots,
        here: here.filter((row) => row.siteId === first.siteId),
      }).map((place) => ({
        ...place,
        itemId: item.id,
        sourceLineId: part.id,
        direction: "in" as const,
      })),
      postStock: true,
      acknowledgedWarnings: call.acknowledgedWarnings,
    });
    await tx
      .update(maintenancePartTable)
      .set({ issuedQuantity: addDecimal(part.issuedQuantity, `-${quantity}`) })
      .where(eq(maintenancePartTable.id, part.id));
    await history(tx, workspaceId, owner, userId, "part_returned", {
      part: stockItemLabel(item),
      quantity,
      unit: item.unitCode,
      document: posted.number,
    });
    return { documentId: posted.documentId, number: posted.number };
  });
}

/** A plan's parts onto the order it just created, in the same transaction. */
export async function copyPlanParts(
  tx: Transaction,
  input: {
    workspaceId: string;
    planId: string;
    orderId: string;
    userId: string | null;
  },
) {
  const parts = await tx
    .select()
    .from(maintenancePartTable)
    .where(eq(maintenancePartTable.planId, input.planId))
    .orderBy(asc(maintenancePartTable.position));
  if (parts.length === 0) return;
  await tx.insert(maintenancePartTable).values(
    parts.map((part) => ({
      workspaceId: input.workspaceId,
      orderId: input.orderId,
      itemId: part.itemId,
      quantity: part.quantity,
      siteId: part.siteId,
      binId: part.binId,
      note: part.note,
      position: part.position,
      createdBy: input.userId,
    })),
  );
}

// --- what a void or correction gives back ---------------------------------------

registerDocumentSource(MAINTENANCE_ORDER_SOURCE, {
  read: { maintenance: ["read"] },
  // The document is locked first and the order here, so a void takes turns
  // with a new issue. Taking back an issue leaves less on the order; taking
  // back a return, more.
  async onReversed(context, input) {
    const { tx } = context;
    const order = await lockOrderRow(tx, input.workspaceId, input.sourceId);
    if (!order) return;
    const directions = new Map(
      (
        await tx
          .select({
            id: inventoryDocumentLineTable.id,
            direction: inventoryDocumentLineTable.direction,
          })
          .from(inventoryDocumentLineTable)
          .where(eq(inventoryDocumentLineTable.documentId, input.documentId))
      ).map((line) => [line.id, line.direction]),
    );
    const change = new Map<string, string>();
    for (const line of input.lines) {
      const by =
        directions.get(line.lineId) === "in"
          ? line.quantity
          : `-${line.quantity}`;
      change.set(
        line.sourceLineId,
        addDecimal(change.get(line.sourceLineId) ?? "0", by),
      );
    }
    const ids = lockOrder(change.keys());
    if (ids.length === 0) return;
    const parts = await tx
      .select()
      .from(maintenancePartTable)
      .where(
        and(
          eq(maintenancePartTable.orderId, order.id),
          inArray(maintenancePartTable.id, ids),
        ),
      )
      .orderBy(maintenancePartTable.id)
      .for("update");
    const [document] = await tx
      .select({ number: inventoryDocumentTable.number })
      .from(inventoryDocumentTable)
      .where(eq(inventoryDocumentTable.id, input.documentId))
      .limit(1);
    for (const part of parts) {
      const issued = addDecimal(
        part.issuedQuantity,
        change.get(part.id) ?? "0",
      );
      if (compareDecimal(issued, "0") < 0) {
        throw new HTTPException(409, {
          message:
            "Some of these parts were brought back since. Void that document first.",
        });
      }
      await tx
        .update(maintenancePartTable)
        .set({ issuedQuantity: issued })
        .where(eq(maintenancePartTable.id, part.id));
    }
    await history(
      tx,
      order.workspaceId,
      { kind: "order", id: order.id },
      input.userId,
      "part_document_voided",
      { document: document?.number ?? null, parts: parts.length },
    );
    context.afterCommit(() =>
      publishEvent(PARTS_CHANGED_EVENT, {
        workspaceId: order.workspaceId,
        orderId: order.id,
        projectId: order.projectId,
        userId: input.userId,
      } satisfies PartsChangedEvent),
    );
  },
  async label(workspaceId, sourceIds) {
    if (sourceIds.length === 0) return new Map();
    const rows = await db
      .select({
        id: maintenanceOrderTable.id,
        number: maintenanceOrderTable.number,
        projectId: taskTable.projectId,
      })
      .from(maintenanceOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
      .where(
        and(
          eq(maintenanceOrderTable.workspaceId, workspaceId),
          inArray(maintenanceOrderTable.id, sourceIds),
        ),
      );
    return new Map(rows.map(({ id, ...label }) => [id, label]));
  },
});
