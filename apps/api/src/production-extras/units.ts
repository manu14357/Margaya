import {
  addDecimal,
  compareDecimal,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  inventoryBalanceTable,
  itemTable,
  lotLinkTable,
  lotTable,
  productionReasonTable,
  userTable,
  workOrderMaterialTable,
  workOrderPartScrapTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { loadStockItems } from "../inventory/catalog";
import { createDraftIn } from "../inventory-document/drafts";
import { postLocked } from "../inventory-document/post";
import { publishProductionChange } from "../production/platform";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { remember } from "../production-floor/notes";
import { assertQuantityFitsItem } from "../unit/service";
import type { PostingContext } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  lockOperation,
  lockWorkOrder,
  type WorkOrderRow,
} from "../work-order/service";
import { backflushUsed } from "../work-order-material/output";

// Part scrap (components spoiled at an operation, so the order needs
// more of them) and turning a finished unit into another item.

const bad = (message: string): never => {
  throw new HTTPException(400, { message });
};

function changed(
  context: PostingContext,
  order: WorkOrderRow,
  operationId?: string | null,
) {
  context.afterCommit(() =>
    publishProductionChange({
      workspaceId: order.workspaceId,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: order.id,
      projectId: order.projectId,
      operationId: operationId ?? null,
    }),
  );
}

/** Records spoiled components; the order then needs that much more. */
export async function scrapParts(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    operationId: string;
    materialId: string;
    quantity: string;
    reasonId?: string | null;
    note?: string | null;
  },
): Promise<{ id: string }> {
  const { tx } = context;
  if (
    !isDecimalString(input.quantity) ||
    compareDecimal(input.quantity, "0") <= 0
  ) {
    bad("quantity: a number above zero");
  }
  const note = input.note?.trim() || null;
  if (!input.reasonId && !note) bad("Say why the parts are scrapped.");
  const { order, operation } = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  if (!["released", "in_progress", "paused"].includes(order.status)) {
    throw new HTTPException(409, {
      message: "This order is not on the floor.",
    });
  }
  const [material] = await tx
    .select()
    .from(workOrderMaterialTable)
    .where(
      and(
        eq(workOrderMaterialTable.id, input.materialId),
        eq(workOrderMaterialTable.workOrderId, order.id),
      ),
    )
    .for("update");
  if (!material)
    throw new HTTPException(404, { message: "Material not found" });
  const items = await loadStockItems(tx, input.workspaceId, [material.itemId]);
  const item = items.get(material.itemId);
  if (item) assertQuantityFitsItem(input.quantity, item);
  let reason: string | null = null;
  if (input.reasonId) {
    const [found] = await tx
      .select({ name: productionReasonTable.name })
      .from(productionReasonTable)
      .where(
        and(
          eq(productionReasonTable.id, input.reasonId),
          eq(productionReasonTable.workspaceId, input.workspaceId),
        ),
      )
      .limit(1);
    if (!found) bad("reasonId: reason not found");
    reason = found?.name ?? null;
  }
  const [row] = await tx
    .insert(workOrderPartScrapTable)
    .values({
      workspaceId: input.workspaceId,
      workOrderId: order.id,
      operationId: operation.id,
      materialId: material.id,
      quantity: input.quantity,
      reasonId: input.reasonId ?? null,
      note,
      recordedBy: input.userId,
    })
    .returning({ id: workOrderPartScrapTable.id });
  if (!row) throw new HTTPException(500, { message: "Not saved" });
  await tx
    .update(workOrderMaterialTable)
    .set({
      requiredQuantity: addDecimal(material.requiredQuantity, input.quantity),
    })
    .where(eq(workOrderMaterialTable.id, material.id));
  await remember(context, order, input.userId, "parts_scrapped", {
    operation: operation.name,
    item: item?.number ?? null,
    quantity: roundDecimal(input.quantity),
    reason: reason ?? note,
  });
  // Parts that are taken automatically are gone from the shelf now, not
  // with a receipt that may never come.
  await backflushUsed(context, {
    order,
    userId: input.userId,
    postingDate: await workspaceToday(input.workspaceId, tx),
  });
  changed(context, order, operation.id);
  return row;
}

/** Takes a part scrap back with an opposite row; the order needs less again. */
export async function reversePartScrap(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    orderId: string;
    scrapId: string;
  },
): Promise<void> {
  const { tx } = context;
  const order = await lockWorkOrder(context, input.workspaceId, input.orderId);
  const [scrap] = await tx
    .select()
    .from(workOrderPartScrapTable)
    .where(
      and(
        eq(workOrderPartScrapTable.id, input.scrapId),
        eq(workOrderPartScrapTable.workOrderId, order.id),
        isNull(workOrderPartScrapTable.reversesId),
      ),
    )
    .limit(1);
  if (!scrap) throw new HTTPException(404, { message: "Part scrap not found" });
  const [already] = await tx
    .select({ id: workOrderPartScrapTable.id })
    .from(workOrderPartScrapTable)
    .where(eq(workOrderPartScrapTable.reversesId, scrap.id))
    .limit(1);
  if (already) throw new HTTPException(409, { message: "Already taken back." });
  const [material] = await tx
    .select()
    .from(workOrderMaterialTable)
    .where(eq(workOrderMaterialTable.id, scrap.materialId))
    .for("update");
  await tx.insert(workOrderPartScrapTable).values({
    workspaceId: input.workspaceId,
    workOrderId: order.id,
    operationId: scrap.operationId,
    materialId: scrap.materialId,
    quantity: `-${scrap.quantity}`,
    reversesId: scrap.id,
    recordedBy: input.userId,
  });
  if (material) {
    const less = addDecimal(material.requiredQuantity, `-${scrap.quantity}`);
    await tx
      .update(workOrderMaterialTable)
      .set({ requiredQuantity: compareDecimal(less, "0") < 0 ? "0" : less })
      .where(eq(workOrderMaterialTable.id, material.id));
  }
  await remember(context, order, input.userId, "parts_scrap_reversed", {
    quantity: roundDecimal(scrap.quantity),
  });
  changed(context, order, scrap.operationId);
}

export async function listPartScraps(executor: Executor, orderId: string) {
  const rows = await executor
    .select({
      id: workOrderPartScrapTable.id,
      operationId: workOrderPartScrapTable.operationId,
      materialId: workOrderPartScrapTable.materialId,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
      quantity: workOrderPartScrapTable.quantity,
      reason: productionReasonTable.name,
      note: workOrderPartScrapTable.note,
      reversesId: workOrderPartScrapTable.reversesId,
      recordedAt: workOrderPartScrapTable.recordedAt,
      recordedByName: userTable.name,
    })
    .from(workOrderPartScrapTable)
    .innerJoin(
      workOrderMaterialTable,
      eq(workOrderMaterialTable.id, workOrderPartScrapTable.materialId),
    )
    .innerJoin(itemTable, eq(itemTable.id, workOrderMaterialTable.itemId))
    .leftJoin(
      productionReasonTable,
      eq(productionReasonTable.id, workOrderPartScrapTable.reasonId),
    )
    .leftJoin(userTable, eq(userTable.id, workOrderPartScrapTable.recordedBy))
    .where(eq(workOrderPartScrapTable.workOrderId, orderId))
    .orderBy(desc(workOrderPartScrapTable.recordedAt));
  const undone = new Set(
    rows.flatMap((row) => (row.reversesId ? [row.reversesId] : [])),
  );
  return rows
    .filter((row) => !row.reversesId)
    .map(({ reversesId: _, ...row }) => ({
      ...row,
      quantity: roundDecimal(row.quantity),
      reversed: undone.has(row.id),
      recordedAt: row.recordedAt.toISOString(),
    }));
}

/**
 * Turns one unit in stock into a unit of another serial item with the same
 * number: one adjustment takes the old unit out and puts the new one in,
 * and a "consumed" link keeps the genealogy. The route checked
 * work_order:update and stock:adjust.
 */
export async function convertUnit(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    lotId: string;
    toItemId: string;
    reasonId?: string | null;
    note?: string | null;
    acknowledgedWarnings?: readonly string[];
  },
): Promise<{ lotId: string; documentId: string; number: string }> {
  const { tx } = context;
  const [lot] = await tx
    .select()
    .from(lotTable)
    .where(
      and(
        eq(lotTable.id, input.lotId),
        eq(lotTable.workspaceId, input.workspaceId),
      ),
    )
    .for("update");
  if (!lot) throw new HTTPException(404, { message: "Unit not found" });
  const items = await loadStockItems(tx, input.workspaceId, [
    lot.itemId,
    input.toItemId,
  ]);
  const from = items.get(lot.itemId);
  const to = items.get(input.toItemId);
  if (from?.tracking !== "serial") bad("Only a serial unit converts.");
  if (!to) throw new HTTPException(404, { message: "Item not found" });
  if (to.id === from?.id) bad("toItemId: choose another item");
  if (to.tracking !== "serial")
    bad("toItemId: the new item must be tracked by serial number");
  const [place] = await tx
    .select({
      siteId: inventoryBalanceTable.siteId,
      binId: inventoryBalanceTable.binId,
      onHand: inventoryBalanceTable.onHand,
    })
    .from(inventoryBalanceTable)
    .where(
      and(
        eq(inventoryBalanceTable.lotId, lot.id),
        gt(inventoryBalanceTable.onHand, "0"),
      ),
    )
    .limit(1);
  if (!place)
    throw new HTTPException(409, { message: "This unit is not in stock." });
  // An adjustment says why: a reason where the workspace has them, else a
  // note (inventory-document/rules.ts).
  const why = {
    reasonId: input.reasonId ?? null,
    note: input.note?.trim() || null,
  };
  const created = await createDraftIn(context, {
    workspaceId: input.workspaceId,
    userId: input.userId,
    kind: "adjustment",
    siteId: place.siteId,
    reference: lot.number,
    lines: [
      {
        itemId: lot.itemId,
        quantity: "1",
        direction: "out",
        fromBinId: place.binId,
        lots: [{ lotId: lot.id, quantity: "1" }],
        ...why,
      },
      {
        itemId: to.id,
        quantity: "1",
        direction: "in",
        toBinId: place.binId,
        lots: [
          {
            number: lot.number,
            quantity: "1",
            manufacturedOn: lot.manufacturedOn,
            expiresOn: lot.expiresOn,
          },
        ],
        ...why,
      },
    ],
  });
  const ref = await postLocked(context, {
    ...created,
    userId: input.userId,
    acknowledgedWarnings: input.acknowledgedWarnings,
  });
  const [made] = await tx
    .select({ id: lotTable.id })
    .from(lotTable)
    .where(and(eq(lotTable.itemId, to.id), eq(lotTable.number, lot.number)))
    .limit(1);
  if (!made)
    throw new HTTPException(500, { message: "The new unit was not made" });
  await tx.insert(lotLinkTable).values({
    workspaceId: input.workspaceId,
    parentLotId: lot.id,
    childLotId: made.id,
    kind: "consumed",
    quantity: "1",
    workOrderId: lot.workOrderId,
    documentId: ref.documentId,
    createdBy: input.userId,
  });
  return { lotId: made.id, ...ref };
}
