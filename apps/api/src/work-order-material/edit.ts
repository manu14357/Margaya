import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq, max } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type WorkOrderConsumeMode,
  workOrderMaterialTable,
  workOrderOperationTable,
} from "../database/schema";
import { loadBins, loadStockItems, stockItemLabel } from "../inventory/catalog";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import {
  type PostingContext,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { materialFor, plannedPieces } from "../work-order/quantities";
import { lockWorkOrder, type WorkOrderRow } from "../work-order/service";
import { isOpenOrder } from "../work-order/status";
import {
  announceOrder,
  lockMaterials,
  MATERIAL_NOT_FOUND,
  orderHistory,
  spoiledParts,
} from "./common";

// Changing what one order needs. The item's own method never changes from
// here, and the order's copy never follows it.

export const MAX_ORDER_MATERIALS = 2_000;
const COMPONENT_KINDS = ["part", "material", "consumable"];

type OrderCall = { workspaceId: string; userId: string; orderId: string };

/** One safe posting on a locked order. */
export async function onWorkOrder<Result>(
  call: OrderCall & { idempotencyKey?: string | null },
  scope: string,
  run: (order: WorkOrderRow, context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const { result } = await withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: `production.${scope}`,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: call.orderId,
      idempotencyKey: call.idempotencyKey,
      lock: async () => ({}),
    },
    async (_row, context) =>
      run(
        await lockWorkOrder(context, call.workspaceId, call.orderId),
        context,
      ),
  );
  return result;
}

const bad = (message: string) => new HTTPException(400, { message });

function assertEditable(order: WorkOrderRow) {
  if (isOpenOrder(order.status)) return;
  throw new HTTPException(409, {
    message: `${order.number} is ${order.status}; its materials can't change any more.`,
  });
}

export type MaterialFields = {
  quantityPer: string;
  scrapPercent: string;
  operationId: string | null;
  binId: string | null;
  consume: WorkOrderConsumeMode;
  note: string | null;
};

async function assertReferences(
  tx: Transaction,
  order: WorkOrderRow,
  fields: Partial<MaterialFields>,
) {
  if (fields.operationId) {
    const [operation] = await tx
      .select({ id: workOrderOperationTable.id })
      .from(workOrderOperationTable)
      .where(
        and(
          eq(workOrderOperationTable.id, fields.operationId),
          eq(workOrderOperationTable.workOrderId, order.id),
        ),
      )
      .limit(1);
    if (!operation) throw bad("operationId: not an operation of this order");
  }
  if (fields.binId) {
    const bin = (await loadBins(tx, order.workspaceId, [fields.binId])).get(
      fields.binId,
    );
    if (!bin) throw bad("Stock location not found");
    if (order.siteId && bin.siteId !== order.siteId) {
      throw bad(`${bin.code} belongs to another site`);
    }
  }
  if (fields.quantityPer && compareDecimal(fields.quantityPer, "0") <= 0) {
    throw bad("quantityPer: a number above zero");
  }
}

async function requiredNow(
  tx: Transaction,
  order: WorkOrderRow,
  itemId: string,
  line: { quantityPer: string; scrapPercent: string },
) {
  const item = (await loadStockItems(tx, order.workspaceId, [itemId])).get(
    itemId,
  );
  if (!item) throw bad("Item not found");
  return {
    item,
    required: materialFor(line, plannedPieces(order), item.unitDecimals),
  };
}

export function addMaterial(
  call: OrderCall & { itemId: string } & MaterialFields,
): Promise<{ id: string }> {
  return onWorkOrder(call, "material_add", async (order, context) => {
    const { tx } = context;
    assertEditable(order);
    await assertReferences(tx, order, call);
    const { item, required } = await requiredNow(tx, order, call.itemId, call);
    if (!COMPONENT_KINDS.includes(item.kind)) {
      throw bad("itemId: only parts, materials and consumables are used up");
    }
    if (item.id === order.itemId) {
      throw bad("itemId: an order can't use up the item it makes");
    }
    if (!item.active) throw bad(`${stockItemLabel(item)} is not active`);
    const [last] = await tx
      .select({ position: max(workOrderMaterialTable.position) })
      .from(workOrderMaterialTable)
      .where(eq(workOrderMaterialTable.workOrderId, order.id));
    const position = (last?.position ?? -1) + 1;
    if (position >= MAX_ORDER_MATERIALS) {
      throw bad(`An order has at most ${MAX_ORDER_MATERIALS} materials`);
    }
    const [row] = await tx
      .insert(workOrderMaterialTable)
      .values({
        workspaceId: order.workspaceId,
        workOrderId: order.id,
        itemId: item.id,
        quantityPer: call.quantityPer,
        scrapPercent: call.scrapPercent,
        requiredQuantity: required,
        operationId: call.operationId,
        binId: call.binId,
        consume: call.consume,
        note: call.note?.trim() || null,
        position,
      })
      .returning({ id: workOrderMaterialTable.id });
    if (!row) throw new Error("material insert returned nothing");
    await orderHistory(tx, order, "material_added", call.userId, {
      item: stockItemLabel(item),
      quantity: required,
      unit: item.unitCode,
    });
    announceOrder(context, order);
    return row;
  });
}

export function updateMaterial(
  call: OrderCall & { materialId: string; fields: Partial<MaterialFields> },
): Promise<{ id: string }> {
  return onWorkOrder(call, "material_update", async (order, context) => {
    const { tx } = context;
    assertEditable(order);
    const material = (await lockMaterials(tx, order.id, [call.materialId])).get(
      call.materialId,
    );
    if (!material)
      throw new HTTPException(404, { message: MATERIAL_NOT_FOUND });
    const { fields } = call;
    await assertReferences(tx, order, fields);
    const { item, required: planned } = await requiredNow(
      tx,
      order,
      material.itemId,
      {
        quantityPer: fields.quantityPer ?? material.quantityPer,
        scrapPercent: fields.scrapPercent ?? material.scrapPercent,
      },
    );
    const spoiled = await spoiledParts(tx, order.id);
    const required = addDecimal(planned, spoiled.get(material.id) ?? "0");
    await tx
      .update(workOrderMaterialTable)
      .set({
        ...fields,
        ...(fields.note === undefined
          ? {}
          : { note: fields.note?.trim() || null }),
        requiredQuantity: required,
        updatedAt: new Date(),
      })
      .where(eq(workOrderMaterialTable.id, material.id));
    await orderHistory(tx, order, "material_updated", call.userId, {
      item: stockItemLabel(item),
      ...(compareDecimal(required, material.requiredQuantity) === 0
        ? {}
        : {
            required: {
              from: material.requiredQuantity,
              to: required,
            },
          }),
    });
    announceOrder(context, order);
    return { id: material.id };
  });
}

export function removeMaterial(
  call: OrderCall & { materialId: string },
): Promise<void> {
  return onWorkOrder(call, "material_remove", async (order, context) => {
    const { tx } = context;
    assertEditable(order);
    const material = (await lockMaterials(tx, order.id, [call.materialId])).get(
      call.materialId,
    );
    if (!material) return;
    if (compareDecimal(material.issuedQuantity, "0") > 0) {
      throw new HTTPException(409, {
        message: "Return what was issued before you remove this material.",
      });
    }
    const item = (
      await loadStockItems(tx, order.workspaceId, [material.itemId])
    ).get(material.itemId);
    await tx
      .delete(workOrderMaterialTable)
      .where(eq(workOrderMaterialTable.id, material.id));
    await orderHistory(tx, order, "material_removed", call.userId, {
      item: item ? stockItemLabel(item) : "",
    });
    announceOrder(context, order);
  });
}
