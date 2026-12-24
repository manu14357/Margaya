import { addDecimal } from "@margaya/apps";
import { and, asc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  columnTable,
  inventoryDocumentTable,
  inventoryKanbanTable,
  itemTable,
  projectTable,
  purchaseOrderTable,
  registerItemTable,
  siteTable,
  supplierTable,
  taskTable,
  unitTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { loadBins, loadStockItems, loadStockSites } from "../inventory/catalog";
import { notStockedProblem } from "../inventory/ledger";
import {
  recordEvent,
  removeRecordData,
  takeNextNumber,
} from "../inventory/platform";
import {
  INVENTORY_CHANGED_EVENT,
  KANBAN_RECORD_TYPE,
  KANBAN_SEQUENCE_KEY,
} from "../inventory/types";
import { withUnreadTasks } from "../project/visibility";
import { diffFields } from "../record-event";
import { taskColumnJoin, taskGroupSql } from "../task/scope";
import { assertQuantityFitsUnit } from "../unit/service";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { decodeCursor, encodeCursor, escapeLike } from "./cursor";
import {
  cardOrders,
  checkLevels,
  KANBAN_NOT_FOUND,
  type KanbanRow,
  loadCard,
  lockCard,
  OPEN_CARD_PURCHASE_STATUSES,
  OPEN_CARD_WORK_ORDER_STATUSES,
  OPEN_DOCUMENT_STATUSES,
  orderRefill,
  taskRefill,
} from "./kanban-refill";
import { assertTaskProject, taskLabels, taskStates } from "./refill-tasks";
import {
  DEFAULT_PAGE,
  type KanbanView,
  type OfferedKanbanAction,
} from "./types";

// Kanban cards: the list, one card, and its create, edit and delete. What a
// scan or a low level does is in kanban-refill.ts.

const useBin = alias(registerItemTable, "kanban_bin");
const sourceBin = alias(registerItemTable, "kanban_from_bin");

const selectCards = () =>
  db
    .select({
      id: inventoryKanbanTable.id,
      number: inventoryKanbanTable.number,
      sortKey: sql<string>`lower(${inventoryKanbanTable.number})`,
      quantity: inventoryKanbanTable.quantity,
      levelQuantity: inventoryKanbanTable.levelQuantity,
      action: inventoryKanbanTable.action,
      active: inventoryKanbanTable.active,
      openTaskId: inventoryKanbanTable.openTaskId,
      openDocumentId: inventoryKanbanTable.openDocumentId,
      openWorkOrderId: inventoryKanbanTable.openWorkOrderId,
      openPurchaseOrderId: inventoryKanbanTable.openPurchaseOrderId,
      supplierId: supplierTable.id,
      supplierName: supplierTable.name,
      documentNumber: inventoryDocumentTable.number,
      documentStatus: inventoryDocumentTable.status,
      lastScannedAt: inventoryKanbanTable.lastScannedAt,
      createdAt: inventoryKanbanTable.createdAt,
      itemId: itemTable.id,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      itemName: itemTable.name,
      unitCode: unitTable.code,
      siteId: siteTable.id,
      siteCode: siteTable.code,
      siteName: siteTable.name,
      binId: useBin.id,
      binCode: useBin.code,
      fromBinId: sourceBin.id,
      fromBinCode: sourceBin.code,
      projectId: projectTable.id,
      projectName: projectTable.name,
      projectDeletedAt: projectTable.deletedAt,
    })
    .from(inventoryKanbanTable)
    .innerJoin(itemTable, eq(itemTable.id, inventoryKanbanTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(siteTable, eq(siteTable.id, inventoryKanbanTable.siteId))
    .leftJoin(useBin, eq(useBin.id, inventoryKanbanTable.binId))
    .leftJoin(sourceBin, eq(sourceBin.id, inventoryKanbanTable.fromBinId))
    .leftJoin(projectTable, eq(projectTable.id, inventoryKanbanTable.projectId))
    .leftJoin(
      supplierTable,
      eq(supplierTable.id, inventoryKanbanTable.supplierId),
    )
    .leftJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryKanbanTable.openDocumentId),
    )
    .$dynamic();
type CardRow = Awaited<ReturnType<typeof selectCards>>[number];

async function present(rows: CardRow[], hiddenProjectIds: readonly string[]) {
  const taskIds = rows.flatMap((row) => row.openTaskId ?? []);
  const [states, labels, orders] = await Promise.all([
    taskStates(db, taskIds),
    taskLabels(taskIds),
    cardOrders(
      rows.flatMap((row) => row.openWorkOrderId ?? []),
      rows.flatMap((row) => row.openPurchaseOrderId ?? []),
    ),
  ]);
  const orderOf = (row: CardRow) => {
    if (row.openWorkOrderId && orders.get(row.openWorkOrderId)?.open) {
      return orderRefill(
        "work_order",
        row.openWorkOrderId,
        orders,
        hiddenProjectIds,
      );
    }
    if (row.openPurchaseOrderId && orders.get(row.openPurchaseOrderId)?.open) {
      return orderRefill(
        "purchase_order",
        row.openPurchaseOrderId,
        orders,
        hiddenProjectIds,
      );
    }
    return null;
  };
  const unread = await withUnreadTasks(hiddenProjectIds);
  return rows.map((row) => {
    const hidden = row.projectId
      ? hiddenProjectIds.includes(row.projectId)
      : false;
    const task =
      row.openTaskId && states.get(row.openTaskId)?.open
        ? labels.get(row.openTaskId)
        : undefined;
    const transferOpen =
      row.openDocumentId !== null &&
      (OPEN_DOCUMENT_STATUSES as readonly string[]).includes(
        row.documentStatus ?? "",
      );
    return {
      id: row.id,
      number: row.number,
      item: {
        id: row.itemId,
        number: row.itemNumber,
        revision: row.itemRevision,
        name: row.itemName,
        unitCode: row.unitCode,
      },
      site: { id: row.siteId, code: row.siteCode, name: row.siteName },
      bin: row.binId ? { id: row.binId, code: row.binCode ?? "" } : null,
      fromBin: row.fromBinId
        ? { id: row.fromBinId, code: row.fromBinCode ?? "" }
        : null,
      quantity: addDecimal(row.quantity, "0"),
      levelQuantity:
        row.levelQuantity === null ? null : addDecimal(row.levelQuantity, "0"),
      action: row.action,
      supplier: row.supplierId
        ? { id: row.supplierId, name: row.supplierName ?? "" }
        : null,
      project:
        row.projectId && !row.projectDeletedAt && !hidden
          ? { id: row.projectId, name: row.projectName ?? "" }
          : null,
      hiddenProject: hidden,
      active: row.active,
      openRefill: task
        ? taskRefill(task, unread)
        : transferOpen
          ? {
              type: "transfer" as const,
              id: row.openDocumentId ?? "",
              label: row.documentNumber ?? "",
              projectId: null,
              state: "open" as const,
            }
          : orderOf(row),
      lastScannedAt: row.lastScannedAt,
      createdAt: row.createdAt,
    };
  });
}

/** Cards whose refill is still under way. */
function openCondition(): SQL {
  return or(
    inArray(inventoryDocumentTable.status, [...OPEN_DOCUMENT_STATUSES]),
    inArray(
      inventoryKanbanTable.openWorkOrderId,
      db
        .select({ id: workOrderTable.id })
        .from(workOrderTable)
        .where(
          inArray(workOrderTable.status, [...OPEN_CARD_WORK_ORDER_STATUSES]),
        ),
    ),
    inArray(
      inventoryKanbanTable.openPurchaseOrderId,
      db
        .select({ id: purchaseOrderTable.id })
        .from(purchaseOrderTable)
        .where(
          inArray(purchaseOrderTable.status, [...OPEN_CARD_PURCHASE_STATUSES]),
        ),
    ),
    inArray(
      inventoryKanbanTable.openTaskId,
      db
        .select({ id: taskTable.id })
        .from(taskTable)
        .leftJoin(columnTable, taskColumnJoin)
        .where(
          and(
            eq(taskTable.id, inventoryKanbanTable.openTaskId),
            sql`${taskTable.deletedAt} is null`,
            sql`${taskTable.archivedAt} is null`,
            sql`${taskGroupSql} not in ('completed', 'cancelled')`,
          ),
        ),
    ),
  ) as SQL;
}

export async function listKanban(input: {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
  q?: string;
  siteId?: string;
  itemId?: string;
  view?: KanbanView;
  cursor?: string;
  limit?: number;
}) {
  const limit = input.limit ?? DEFAULT_PAGE;
  const view = input.view ?? "active";
  const conditions: (SQL | undefined)[] = [
    eq(inventoryKanbanTable.workspaceId, input.workspaceId),
    input.siteId ? eq(inventoryKanbanTable.siteId, input.siteId) : undefined,
    input.itemId ? eq(inventoryKanbanTable.itemId, input.itemId) : undefined,
    view === "all" || view === "open"
      ? undefined
      : eq(inventoryKanbanTable.active, view === "active"),
    view === "open" ? openCondition() : undefined,
  ];
  const q = input.q?.trim();
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    conditions.push(
      or(
        ilike(inventoryKanbanTable.number, pattern),
        ilike(itemTable.number, pattern),
        ilike(itemTable.name, pattern),
        ilike(useBin.code, pattern),
      ),
    );
  }
  if (input.cursor) {
    const [number] = decodeCursor(input.cursor, 1);
    conditions.push(sql`lower(${inventoryKanbanTable.number}) > ${number}`);
  }
  const rows = await selectCards()
    .where(and(...conditions))
    .orderBy(asc(sql`lower(${inventoryKanbanTable.number})`))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    cards: await present(page, input.hiddenProjectIds),
    nextCursor:
      rows.length > limit && last ? encodeCursor([last.sortKey]) : null,
  };
}

export async function getKanban(
  workspaceId: string,
  id: string,
  hiddenProjectIds: readonly string[],
) {
  const rows = await selectCards()
    .where(
      and(
        eq(inventoryKanbanTable.id, id),
        eq(inventoryKanbanTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  const [card] = await present(rows, hiddenProjectIds);
  if (!card) throw new HTTPException(404, { message: KANBAN_NOT_FOUND });
  return card;
}

// --- write ------------------------------------------------------------------

export type KanbanInput = {
  itemId: string;
  siteId: string;
  binId?: string | null;
  fromBinId?: string | null;
  quantity: string;
  levelQuantity?: string | null;
  action: OfferedKanbanAction;
  projectId?: string | null;
  supplierId?: string | null;
};
export type KanbanPatch = Partial<Omit<KanbanInput, "itemId" | "siteId">> & {
  active?: boolean;
};

/** Whether the writer may have a card start work orders or purchase orders. */
export type KanbanOrderRights = {
  /** In the card's project, or without one the project for new orders. */
  make: (projectId: string | null) => Promise<boolean>;
  purchase: boolean;
};

const bad = (message: string) => new HTTPException(400, { message });

type CheckedCard = Pick<
  KanbanRow,
  | "itemId"
  | "siteId"
  | "binId"
  | "fromBinId"
  | "quantity"
  | "levelQuantity"
  | "supplierId"
  | "action"
  | "projectId"
>;

/** The rules a card keeps, whoever writes it. */
async function checkCard(
  workspaceId: string,
  card: CheckedCard,
  hiddenProjectIds: readonly string[],
  rights: KanbanOrderRights,
) {
  const item = (await loadStockItems(db, workspaceId, [card.itemId])).get(
    card.itemId,
  );
  if (!item) throw bad("Item not found");
  const notStocked = notStockedProblem(item);
  if (notStocked) throw bad(notStocked.message);
  const site = (await loadStockSites(db, workspaceId, [card.siteId])).get(
    card.siteId,
  );
  if (!site) throw bad("Site not found");
  if (site.archived) throw bad("This site is archived");
  const unit = { code: item.unitCode, decimals: item.unitDecimals };
  assertQuantityFitsUnit(card.quantity, unit);
  if (card.levelQuantity) assertQuantityFitsUnit(card.levelQuantity, unit);
  const bins = await loadBins(
    db,
    workspaceId,
    [card.binId, card.fromBinId].flatMap((id) => id ?? []),
  );
  for (const id of [card.binId, card.fromBinId]) {
    if (!id) continue;
    const bin = bins.get(id);
    if (!bin) throw bad("Stock location not found");
    if (bin.siteId !== card.siteId) {
      throw bad(`${bin.code} belongs to another site`);
    }
    if (!bin.active) throw bad(`${bin.code} is turned off`);
    if (!bin.nettable) {
      throw bad(
        `Stock in ${bin.code} is not available, so a card can't use it`,
      );
    }
  }
  if (card.levelQuantity !== null && !card.binId) {
    throw bad("A card with a level needs the location it watches");
  }
  if (card.action === "transfer") {
    if (!card.binId || !card.fromBinId) {
      throw bad(
        "A transfer needs the location to fill and the one it comes from",
      );
    }
    if (card.binId === card.fromBinId) {
      throw bad("Choose two different locations");
    }
  }
  if (card.action === "task") {
    if (!card.projectId) throw bad("Choose the project its tasks go to");
    await assertTaskProject(workspaceId, card.projectId, hiddenProjectIds);
  }
  if (card.action === "make") {
    if (!(await rights.make(card.projectId))) {
      throw new HTTPException(403, {
        message:
          "You can't create work orders in the project they go to, so a card can't start them for you",
      });
    }
    if (!(await isWorkspaceAppEnabled(workspaceId, "production"))) {
      throw bad("Turn on Production first");
    }
    const [made] = await db
      .select({ supply: itemTable.supply })
      .from(itemTable)
      .where(eq(itemTable.id, card.itemId))
      .limit(1);
    if (made?.supply !== "make") throw bad("This item is not made here");
    if (card.projectId) {
      await assertTaskProject(workspaceId, card.projectId, hiddenProjectIds);
    }
  }
  if (card.action === "purchase") {
    if (!rights.purchase) {
      throw new HTTPException(403, {
        message:
          "You can't create purchase orders, so a card can't start them for you",
      });
    }
    if (!(await isWorkspaceAppEnabled(workspaceId, "purchasing"))) {
      throw bad("Turn on Purchasing first");
    }
    if (!card.supplierId) throw bad("Choose the supplier it orders from");
    const [supplier] = await db
      .select({ id: supplierTable.id })
      .from(supplierTable)
      .where(
        and(
          eq(supplierTable.id, card.supplierId),
          eq(supplierTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!supplier) throw bad("Supplier not found");
  }
}

const HISTORY_FIELDS = [
  "quantity",
  "levelQuantity",
  "action",
  "supplierId",
  "active",
] as const;

const announceChange = (workspaceId: string) =>
  publishEvent(INVENTORY_CHANGED_EVENT, { workspaceId });

export async function createKanban(input: {
  workspaceId: string;
  userId: string;
  hiddenProjectIds: readonly string[];
  card: KanbanInput;
  rights: KanbanOrderRights;
}): Promise<string> {
  const { workspaceId, userId } = input;
  const card: CheckedCard = {
    itemId: input.card.itemId,
    siteId: input.card.siteId,
    binId: input.card.binId ?? null,
    fromBinId: input.card.fromBinId ?? null,
    quantity: input.card.quantity,
    levelQuantity: input.card.levelQuantity ?? null,
    action: input.card.action,
    projectId: input.card.projectId ?? null,
    // Only a purchase card names a supplier.
    supplierId:
      input.card.action === "purchase" ? (input.card.supplierId ?? null) : null,
  };
  await checkCard(workspaceId, card, input.hiddenProjectIds, input.rights);
  const id = await db.transaction(async (tx) => {
    const number = await takeNextNumber(tx, {
      workspaceId,
      sequenceKey: KANBAN_SEQUENCE_KEY,
    });
    const [row] = await tx
      .insert(inventoryKanbanTable)
      .values({ ...card, workspaceId, number, createdBy: userId })
      .returning({ id: inventoryKanbanTable.id });
    if (!row) throw new Error("kanban insert returned nothing");
    await recordEvent(tx, {
      workspaceId,
      recordType: KANBAN_RECORD_TYPE,
      recordId: row.id,
      action: "created",
      actorId: userId,
      changes: { number },
    });
    return row.id;
  });
  await checkLevels({ workspaceId, cardIds: [id] });
  await announceChange(workspaceId);
  return id;
}

export async function updateKanban(input: {
  workspaceId: string;
  id: string;
  userId: string;
  hiddenProjectIds: readonly string[];
  patch: KanbanPatch;
  rights: KanbanOrderRights;
}) {
  const { workspaceId, id, userId, patch } = input;
  const merge = (card: KanbanRow): CheckedCard & { active: boolean } => {
    const action = patch.action ?? card.action;
    const supplierId =
      patch.supplierId === undefined ? card.supplierId : patch.supplierId;
    return {
      itemId: card.itemId,
      siteId: card.siteId,
      binId: patch.binId === undefined ? card.binId : patch.binId,
      fromBinId:
        patch.fromBinId === undefined ? card.fromBinId : patch.fromBinId,
      quantity: patch.quantity ?? card.quantity,
      levelQuantity:
        patch.levelQuantity === undefined
          ? card.levelQuantity
          : patch.levelQuantity,
      action,
      projectId:
        patch.projectId === undefined ? card.projectId : patch.projectId,
      supplierId: action === "purchase" ? supplierId : null,
      active: patch.active ?? card.active,
    };
  };
  const card = await loadCard(workspaceId, id);
  // Turning a card off must work even when what it names is gone.
  const onlyOff = patch.active === false && Object.keys(patch).length === 1;
  if (!onlyOff) {
    // A project the editor can't see stays while they leave it alone.
    const keepsProject =
      patch.projectId === undefined || patch.projectId === card.projectId;
    await checkCard(
      workspaceId,
      merge(card),
      keepsProject ? [] : input.hiddenProjectIds,
      input.rights,
    );
  }
  const shown = (row: CheckedCard & { active: boolean }) => ({
    ...row,
    quantity: addDecimal(row.quantity, "0"),
    levelQuantity:
      row.levelQuantity === null ? null : addDecimal(row.levelQuantity, "0"),
  });
  await db.transaction(async (tx) => {
    const before = await lockCard(tx, workspaceId, id);
    if (!before) throw new HTTPException(404, { message: KANBAN_NOT_FOUND });
    const after = merge(before);
    await tx
      .update(inventoryKanbanTable)
      .set(after)
      .where(eq(inventoryKanbanTable.id, id));
    await recordEvent(tx, {
      workspaceId,
      recordType: KANBAN_RECORD_TYPE,
      recordId: id,
      action: "updated",
      actorId: userId,
      changes: diffFields(shown(before), shown(after), HISTORY_FIELDS),
    });
  });
  await checkLevels({ workspaceId, cardIds: [id] });
  await announceChange(workspaceId);
}

/** The card goes; a task or transfer it asked for stays. */
export async function deleteKanban(input: {
  workspaceId: string;
  id: string;
  userId: string;
}) {
  const { workspaceId, id, userId } = input;
  await db.transaction(async (tx) => {
    const card = await lockCard(tx, workspaceId, id);
    if (!card) throw new HTTPException(404, { message: KANBAN_NOT_FOUND });
    await removeRecordData(tx, {
      workspaceId,
      recordType: KANBAN_RECORD_TYPE,
      recordId: id,
    });
    await tx
      .delete(inventoryKanbanTable)
      .where(eq(inventoryKanbanTable.id, id));
    await recordEvent(tx, {
      workspaceId,
      recordType: KANBAN_RECORD_TYPE,
      recordId: id,
      action: "deleted",
      actorId: userId,
      changes: { number: card.number },
    });
  });
  await announceChange(workspaceId);
  return { id };
}
