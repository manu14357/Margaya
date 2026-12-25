import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, asc, eq, gt, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryDocumentTable,
  inventoryItemSettingsTable,
  inventoryKanbanTable,
  inventoryLedgerTable,
  itemTable,
  purchaseOrderTable,
  taskTable,
  workOrderTable,
  workspaceAppTable,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  type Executor,
  loadBins,
  loadStockItems,
  loadStockSites,
  stockItemLabel,
} from "../inventory/catalog";
import { recordEvent } from "../inventory/platform";
import {
  INVENTORY_APP_KEY,
  INVENTORY_CHANGED_EVENT,
  KANBAN_RECORD_TYPE,
} from "../inventory/types";
import { createDraftIn } from "../inventory-document/drafts";
import { isTracked, suggestLots } from "../lot/service";
import { withUnreadTasks } from "../project/visibility";
import { createPurchaseOrder } from "../purchase-order/create";
import type { PreparedTaskCreate } from "../task/controllers/create-task";
import {
  type PostingContext,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { createWorkOrder } from "../work-order/service";
import {
  insertRefillTask,
  prepareRefillTask,
  refillText,
  taskCreator,
  taskLabels,
  taskStates,
} from "./refill-tasks";
import { levelRefill, waitsForRefill } from "./reorder-rules";

// One printed card asks for one refill. A scan creates a task, or prepares a
// transfer from the card's source location; the card then waits until that is
// done, so scanning again answers with the same one and never asks twice. A
// card with a level asks by itself when its location holds less.

export const KANBAN_NOT_FOUND = "Kanban card not found";
export type KanbanRow = typeof inventoryKanbanTable.$inferSelect;

/** A transfer still under way: not posted and not undone. */
export const OPEN_DOCUMENT_STATUSES = [
  "draft",
  "in_approval",
  "in_transit",
] as const;

const cardKey = (workspaceId: string, id: string) =>
  and(
    eq(inventoryKanbanTable.id, id),
    eq(inventoryKanbanTable.workspaceId, workspaceId),
  );

export async function lockCard(
  tx: Transaction,
  workspaceId: string,
  id: string,
): Promise<KanbanRow | undefined> {
  const [row] = await tx
    .select()
    .from(inventoryKanbanTable)
    .where(cardKey(workspaceId, id))
    .for("update");
  return row;
}

export async function loadCard(
  workspaceId: string,
  id: string,
): Promise<KanbanRow> {
  const [row] = await db
    .select()
    .from(inventoryKanbanTable)
    .where(cardKey(workspaceId, id))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: KANBAN_NOT_FOUND });
  return row;
}

type Refill = {
  type: "task" | "transfer" | "work_order" | "purchase_order";
  id: string;
};

/** A make card's work order is under way until it is done or cancelled. */
export const OPEN_CARD_WORK_ORDER_STATUSES = [
  "draft",
  "released",
  "in_progress",
  "paused",
] as const;
/** A purchase card's order is under way until everything has arrived. */
export const OPEN_CARD_PURCHASE_STATUSES = [
  "draft",
  "in_approval",
  "released",
  "partially_received",
] as const;

/** The card's refill while it is still under way. */
async function openRefill(
  executor: Executor,
  card: Pick<
    KanbanRow,
    "openTaskId" | "openDocumentId" | "openWorkOrderId" | "openPurchaseOrderId"
  >,
): Promise<Refill | null> {
  if (card.openWorkOrderId) {
    const [order] = await executor
      .select({ id: workOrderTable.id })
      .from(workOrderTable)
      .where(
        and(
          eq(workOrderTable.id, card.openWorkOrderId),
          inArray(workOrderTable.status, [...OPEN_CARD_WORK_ORDER_STATUSES]),
        ),
      )
      .limit(1);
    if (order) return { type: "work_order", id: order.id };
  }
  if (card.openPurchaseOrderId) {
    const [order] = await executor
      .select({ id: purchaseOrderTable.id })
      .from(purchaseOrderTable)
      .where(
        and(
          eq(purchaseOrderTable.id, card.openPurchaseOrderId),
          inArray(purchaseOrderTable.status, [...OPEN_CARD_PURCHASE_STATUSES]),
        ),
      )
      .limit(1);
    if (order) return { type: "purchase_order", id: order.id };
  }
  if (card.openTaskId) {
    const state = (await taskStates(executor, [card.openTaskId])).get(
      card.openTaskId,
    );
    if (state?.open) return { type: "task", id: card.openTaskId };
  }
  if (card.openDocumentId) {
    const [document] = await executor
      .select({ id: inventoryDocumentTable.id })
      .from(inventoryDocumentTable)
      .where(
        and(
          eq(inventoryDocumentTable.id, card.openDocumentId),
          inArray(inventoryDocumentTable.status, [...OPEN_DOCUMENT_STATUSES]),
        ),
      )
      .limit(1);
    if (document) return { type: "transfer", id: document.id };
  }
  return null;
}

async function prepareCardTask(
  card: KanbanRow,
  quantity: string,
  userId: string | null,
): Promise<PreparedTaskCreate> {
  const creator = card.projectId
    ? await taskCreator(card.workspaceId, card.projectId, [
        userId,
        card.createdBy,
      ])
    : null;
  if (!card.projectId || !creator) {
    throw new HTTPException(409, {
      message:
        "This card's tasks have no project to go to any more. Edit the card first.",
    });
  }
  const [items, bins, sites] = await Promise.all([
    loadStockItems(db, card.workspaceId, [card.itemId]),
    loadBins(
      db,
      card.workspaceId,
      [card.binId, card.fromBinId].flatMap((id) => id ?? []),
    ),
    loadStockSites(db, card.workspaceId, [card.siteId]),
  ]);
  const item = items.get(card.itemId);
  const codeOf = (id: string | null) => (id ? bins.get(id)?.code : undefined);
  const from = codeOf(card.fromBinId);
  const t = refillText(creator.locale);
  const values = {
    item: item ? stockItemLabel(item) : "",
    name: item?.name ?? "",
    quantity,
    unit: item?.unitCode ?? "",
    card: card.number,
    place: codeOf(card.binId) ?? sites.get(card.siteId)?.name ?? "",
    from: from ?? "",
  };
  return prepareRefillTask({
    projectId: card.projectId,
    creatorId: creator.id,
    title: t("inventory:kanban.task.title", values),
    description: from
      ? t("inventory:kanban.task.descriptionFrom", values)
      : t("inventory:kanban.task.description", values),
  });
}

/** Creates the refill of a locked card that has none under way. */
async function createRefill(
  context: PostingContext,
  card: KanbanRow,
  input: {
    quantity: string;
    userId: string | null;
    prepared: PreparedTaskCreate | null;
    by: "scan" | "level";
  },
): Promise<Refill> {
  const { tx } = context;
  const { workspaceId, itemId } = card;
  let refill: Refill;
  if (card.action === "transfer") {
    if (!card.binId || !card.fromBinId) {
      throw new HTTPException(409, {
        message: "A location of this card is gone. Edit the card first.",
      });
    }
    const item = (await loadStockItems(tx, workspaceId, [itemId])).get(itemId);
    // Only a plan: whoever picks may take other lots.
    const lots =
      item && isTracked(item)
        ? await suggestLots(tx, {
            workspaceId,
            itemId,
            siteId: card.siteId,
            binId: card.fromBinId,
            quantity: input.quantity,
          })
        : [];
    const { document } = await createDraftIn(context, {
      workspaceId,
      userId: input.userId ?? card.createdBy,
      kind: "transfer",
      siteId: card.siteId,
      purpose: "kanban",
      reference: card.number,
      lines: [
        {
          itemId,
          quantity: input.quantity,
          fromBinId: card.fromBinId,
          toBinId: card.binId,
          lots: lots.map(({ lotId, quantity }) => ({ lotId, quantity })),
        },
      ],
    });
    refill = { type: "transfer", id: document.id };
  } else if (card.action === "make" || card.action === "purchase") {
    // A level check has nobody behind it: the card's maker asks.
    const userId = input.userId ?? card.createdBy;
    if (!userId) {
      throw new HTTPException(409, {
        message: "This card has nobody to order for it. Edit the card first.",
      });
    }
    if (card.action === "make") {
      const order = await createWorkOrder(context, {
        workspaceId,
        userId,
        itemId,
        quantity: input.quantity,
        siteId: card.siteId,
        ...(card.binId ? { outputBinId: card.binId } : {}),
        ...(card.projectId ? { projectId: card.projectId } : {}),
        reference: card.number,
      });
      refill = { type: "work_order", id: order.id };
    } else {
      if (!card.supplierId) {
        throw new HTTPException(409, {
          message: "This card has no supplier. Edit the card first.",
        });
      }
      // The card counts in the item's own unit, not the supplier's.
      const [unit] = await tx
        .select({ unitId: itemTable.unitId })
        .from(itemTable)
        .where(eq(itemTable.id, itemId))
        .limit(1);
      const order = await createPurchaseOrder(context, {
        workspaceId,
        userId,
        supplierId: card.supplierId,
        shipToSiteId: card.siteId,
        internalNotes: card.number,
        lines: [
          { itemId, quantity: input.quantity, unitId: unit?.unitId ?? null },
        ],
      });
      refill = { type: "purchase_order", id: order.id };
    }
  } else {
    if (!input.prepared) throw new Error("the card's task was not prepared");
    const task = await insertRefillTask(context, input.prepared, {
      workspaceId,
      itemId,
      quantity: input.quantity,
    });
    refill = { type: "task", id: task.id };
  }
  const links = {
    openTaskId: refill.type === "task" ? refill.id : null,
    openDocumentId: refill.type === "transfer" ? refill.id : null,
    openWorkOrderId: refill.type === "work_order" ? refill.id : null,
    openPurchaseOrderId: refill.type === "purchase_order" ? refill.id : null,
  };
  await tx
    .update(inventoryKanbanTable)
    .set({
      ...links,
      ...(input.by === "scan" ? { lastScannedAt: new Date() } : {}),
    })
    .where(eq(inventoryKanbanTable.id, card.id));
  await recordEvent(tx, {
    workspaceId,
    recordType: KANBAN_RECORD_TYPE,
    recordId: card.id,
    action: "refill_requested",
    actorId: input.userId,
    changes: { quantity: input.quantity, by: input.by },
  });
  return refill;
}

/** A scan: the refill under way, or a new one. Two scans at once make one. */
export async function scanKanban(input: {
  workspaceId: string;
  id: string;
  userId: string;
  hiddenProjectIds: readonly string[];
  idempotencyKey?: string;
}) {
  const { workspaceId, id, userId } = input;
  const off = () =>
    new HTTPException(409, { message: "This card is turned off" });
  const card = await loadCard(workspaceId, id);
  if (!card.active) throw off();
  // Filled in before the card is locked; not needed while a refill is open.
  const prepared =
    card.action === "task" && !(await openRefill(db, card))
      ? await prepareCardTask(card, addDecimal(card.quantity, "0"), userId)
      : null;
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "inventory.kanban_scan",
      recordType: KANBAN_RECORD_TYPE,
      recordId: id,
      idempotencyKey: input.idempotencyKey,
      lock: (tx) => lockCard(tx, workspaceId, id),
      notFoundMessage: KANBAN_NOT_FOUND,
    },
    async (locked, context) => {
      if (!locked.active) throw off();
      const open = await openRefill(context.tx, locked);
      if (open) {
        await context.tx
          .update(inventoryKanbanTable)
          .set({ lastScannedAt: new Date() })
          .where(eq(inventoryKanbanTable.id, id));
        return { created: false, refill: open };
      }
      if (
        locked.action !== card.action ||
        locked.projectId !== card.projectId ||
        (locked.action === "task" && !prepared)
      ) {
        throw new HTTPException(409, {
          message: "The card changed just now. Scan it again.",
        });
      }
      return {
        created: true,
        refill: await createRefill(context, locked, {
          quantity: addDecimal(locked.quantity, "0"),
          userId,
          prepared,
          by: "scan",
        }),
      };
    },
  );
  await publishEvent(INVENTORY_CHANGED_EVENT, { workspaceId });
  return {
    created: result.created,
    refill: await presentRefill(result.refill, input.hiddenProjectIds),
  };
}

/** A task in a project the reader can't see shows only that it exists. */
export function taskRefill(
  task: { id: string; key: string; projectId: string },
  hiddenProjectIds: readonly string[],
) {
  const hidden = hiddenProjectIds.includes(task.projectId);
  return {
    type: "task" as const,
    id: hidden ? "" : task.id,
    label: hidden ? "" : task.key,
    projectId: hidden ? null : task.projectId,
    state: hidden ? ("hidden" as const) : ("open" as const),
  };
}

async function presentRefill(
  refill: Refill,
  hiddenProjectIds: readonly string[],
) {
  if (refill.type === "task") {
    const task = (await taskLabels([refill.id])).get(refill.id);
    return taskRefill(
      task ?? { id: refill.id, key: "", projectId: "" },
      await withUnreadTasks(hiddenProjectIds),
    );
  }
  if (refill.type === "work_order" || refill.type === "purchase_order") {
    const orders = await cardOrders(
      refill.type === "work_order" ? [refill.id] : [],
      refill.type === "purchase_order" ? [refill.id] : [],
    );
    return orderRefill(refill.type, refill.id, orders, hiddenProjectIds);
  }
  const [document] = await db
    .select({ number: inventoryDocumentTable.number })
    .from(inventoryDocumentTable)
    .where(eq(inventoryDocumentTable.id, refill.id))
    .limit(1);
  return {
    type: "transfer" as const,
    id: refill.id,
    label: document?.number ?? "",
    projectId: null,
    state: "open" as const,
  };
}

type CardOrder = { number: string; projectId: string | null; open: boolean };

/** The numbers, projects and states of the orders make and purchase cards started. */
export async function cardOrders(
  workOrderIds: readonly string[],
  purchaseOrderIds: readonly string[],
): Promise<Map<string, CardOrder>> {
  const found = new Map<string, CardOrder>();
  if (workOrderIds.length > 0) {
    const rows = await db
      .select({
        id: workOrderTable.id,
        number: workOrderTable.number,
        projectId: taskTable.projectId,
        status: workOrderTable.status,
      })
      .from(workOrderTable)
      .leftJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .where(inArray(workOrderTable.id, [...workOrderIds]));
    for (const row of rows) {
      found.set(row.id, {
        number: row.number,
        projectId: row.projectId,
        open: (OPEN_CARD_WORK_ORDER_STATUSES as readonly string[]).includes(
          row.status,
        ),
      });
    }
  }
  if (purchaseOrderIds.length > 0) {
    const rows = await db
      .select({
        id: purchaseOrderTable.id,
        number: purchaseOrderTable.number,
        projectId: purchaseOrderTable.projectId,
        status: purchaseOrderTable.status,
      })
      .from(purchaseOrderTable)
      .where(inArray(purchaseOrderTable.id, [...purchaseOrderIds]));
    for (const row of rows) {
      found.set(row.id, {
        number: row.number,
        projectId: row.projectId,
        open: (OPEN_CARD_PURCHASE_STATUSES as readonly string[]).includes(
          row.status,
        ),
      });
    }
  }
  return found;
}

/** An order in a project the reader can't see shows only that it exists. */
export function orderRefill(
  type: "work_order" | "purchase_order",
  id: string,
  orders: ReadonlyMap<string, CardOrder>,
  hiddenProjectIds: readonly string[],
) {
  const order = orders.get(id);
  const hidden = order?.projectId
    ? hiddenProjectIds.includes(order.projectId)
    : false;
  return {
    type,
    id: hidden ? "" : id,
    label: hidden ? "" : (order?.number ?? ""),
    projectId: hidden ? null : (order?.projectId ?? null),
    state: hidden ? ("hidden" as const) : ("open" as const),
  };
}

// --- level check --------------------------------------------------------------

type LevelScope = {
  workspaceId?: string;
  itemIds?: readonly string[];
  cardIds?: readonly string[];
};

/**
 * What the card's location holds; a lot on hold, rejected or expired fills
 * nothing (expired by the database's day: a card is refilled a little early
 * or late at most).
 * The card's columns are written out, as a select from one table drops their
 * table name.
 */
const heldInBin = sql<string>`(
  select coalesce(sum(b.on_hand), 0) from inventory_balance b
  left join inventory_lot l on l.id = b.lot_id
  where b.item_id = inventory_kanban.item_id
    and b.site_id = inventory_kanban.site_id
    and b.bin_key = inventory_kanban.bin_id
    and coalesce(l.status, 'available') = 'available'
    and (l.expires_on is null or l.expires_on >= current_date)
)`;

/** Active cards whose location holds less than their level, by id. */
function lowCards(scope: LevelScope, after: string | undefined, limit: number) {
  return db
    .select({ card: inventoryKanbanTable, held: heldInBin })
    .from(inventoryKanbanTable)
    .innerJoin(
      workspaceAppTable,
      and(
        eq(workspaceAppTable.workspaceId, inventoryKanbanTable.workspaceId),
        eq(workspaceAppTable.appKey, INVENTORY_APP_KEY),
        eq(workspaceAppTable.enabled, true),
      ),
    )
    .innerJoin(
      itemTable,
      and(
        eq(itemTable.id, inventoryKanbanTable.itemId),
        eq(itemTable.active, true),
        ne(itemTable.tracking, "none"),
      ),
    )
    .where(
      and(
        scope.workspaceId
          ? eq(inventoryKanbanTable.workspaceId, scope.workspaceId)
          : undefined,
        scope.itemIds
          ? inArray(inventoryKanbanTable.itemId, [...scope.itemIds])
          : undefined,
        scope.cardIds
          ? inArray(inventoryKanbanTable.id, [...scope.cardIds])
          : undefined,
        after ? sql`${inventoryKanbanTable.id} > ${after}` : undefined,
        eq(inventoryKanbanTable.active, true),
        isNotNull(inventoryKanbanTable.binId),
        isNotNull(inventoryKanbanTable.levelQuantity),
        sql`${heldInBin} < ${inventoryKanbanTable.levelQuantity}`,
      ),
    )
    .orderBy(asc(inventoryKanbanTable.id))
    .limit(limit);
}

/** Whether the card's last task was closed with the goods still to come. */
async function waitsAfterTask(executor: Executor, card: KanbanRow) {
  if (!card.openTaskId || !card.binId) return false;
  const task = (await taskStates(executor, [card.openTaskId])).get(
    card.openTaskId,
  );
  if (!task) return false;
  const [[refill], [settings]] = [
    await executor
      .select({ id: inventoryLedgerTable.id })
      .from(inventoryLedgerTable)
      .where(
        and(
          eq(inventoryLedgerTable.itemId, card.itemId),
          eq(inventoryLedgerTable.binId, card.binId),
          gt(inventoryLedgerTable.quantity, "0"),
          gt(inventoryLedgerTable.createdAt, task.createdAt),
        ),
      )
      .limit(1),
    await executor
      .select({ leadTimeDays: inventoryItemSettingsTable.leadTimeDays })
      .from(inventoryItemSettingsTable)
      .where(
        and(
          eq(inventoryItemSettingsTable.itemId, card.itemId),
          eq(inventoryItemSettingsTable.siteId, card.siteId),
        ),
      ),
  ];
  return waitsForRefill({
    task,
    refilledSince: refill !== undefined,
    leadTimeDays: settings?.leadTimeDays ?? null,
    now: new Date(),
  });
}

async function askForLevel(card: KanbanRow, held: string): Promise<boolean> {
  if (
    card.levelQuantity === null ||
    (await openRefill(db, card)) ||
    (await waitsAfterTask(db, card))
  ) {
    return false;
  }
  const prepared =
    card.action === "task"
      ? await prepareCardTask(
          card,
          levelRefill(held, card.levelQuantity, card.quantity),
          null,
        )
      : null;
  const { result } = await withSafePosting(
    {
      workspaceId: card.workspaceId,
      userId: null,
      scope: "inventory.kanban_level",
      recordType: KANBAN_RECORD_TYPE,
      recordId: card.id,
      lock: (tx) => lockCard(tx, card.workspaceId, card.id),
      notFoundMessage: KANBAN_NOT_FOUND,
    },
    async (locked, context) => {
      if (
        !locked.active ||
        !locked.binId ||
        locked.levelQuantity === null ||
        locked.action !== card.action ||
        locked.projectId !== card.projectId ||
        (await openRefill(context.tx, locked)) ||
        (await waitsAfterTask(context.tx, locked))
      ) {
        return { asked: false };
      }
      const [balance] = await context.tx
        .select({ onHand: heldInBin })
        .from(inventoryKanbanTable)
        .where(eq(inventoryKanbanTable.id, locked.id));
      const now = addDecimal(balance?.onHand ?? "0", "0");
      if (compareDecimal(now, locked.levelQuantity) >= 0) {
        return { asked: false };
      }
      await createRefill(context, locked, {
        quantity: levelRefill(now, locked.levelQuantity, locked.quantity),
        userId: null,
        prepared,
        by: "level",
      });
      return { asked: true };
    },
  );
  return result.asked;
}

const LEVEL_BATCH = 200;

/**
 * Asks for the refill of every card whose location fell under its level. One
 * card failing (its project is gone) is logged and stops no other.
 */
export async function checkLevels(scope: LevelScope = {}): Promise<number> {
  let asked = 0;
  let after: string | undefined;
  for (;;) {
    const rows = await lowCards(scope, after, LEVEL_BATCH);
    const workspaces = new Set<string>();
    for (const { card, held } of rows) {
      try {
        if (await askForLevel(card, held)) {
          asked += 1;
          workspaces.add(card.workspaceId);
        }
      } catch (error) {
        console.error(
          `Kanban level check failed for card ${card.id}:`,
          error instanceof HTTPException ? error.message : error,
        );
      }
    }
    for (const workspaceId of workspaces) {
      await publishEvent(INVENTORY_CHANGED_EVENT, { workspaceId });
    }
    after = rows.at(-1)?.card.id;
    if (rows.length < LEVEL_BATCH || !after) return asked;
  }
}
