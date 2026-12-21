import { roundDecimal } from "@margaya/apps";
import { asc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemTable,
  operationBatchMemberTable,
  operationBatchTable,
  workOrderMaterialTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { reworksForOperation } from "../item-method/rework";
import { isOutsideOperation, listOutside } from "../outside-work/service";
import { newerInstruction } from "../work-instruction/sync";
import { OPERATION_NOT_FOUND } from "../work-order/service";
import { listPartScraps } from "./units";

// What the floor and the order page show next to an operation and an
// order, without changing their own responses: the rework routings that
// apply, a newer instruction, outside work, the batch, and part scrap.

export async function operationExtras(operationId: string) {
  const [row] = await db
    .select({
      operation: workOrderOperationTable,
      methodId: workOrderTable.methodId,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .where(eq(workOrderOperationTable.id, operationId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: OPERATION_NOT_FOUND });
  const { operation } = row;
  const [reworks, newer, outside, outsideType, batch, materials, scraps] =
    await Promise.all([
      reworksForOperation(db, {
        methodId: row.methodId,
        methodOperationId: operation.methodOperationId,
      }),
      newerInstruction(db, operation),
      listOutside(db, operation.workOrderId),
      isOutsideOperation(db, operation.processId),
      db
        .select({
          id: operationBatchTable.id,
          number: operationBatchTable.number,
          status: operationBatchTable.status,
        })
        .from(operationBatchMemberTable)
        .innerJoin(
          operationBatchTable,
          eq(operationBatchTable.id, operationBatchMemberTable.batchId),
        )
        .where(eq(operationBatchMemberTable.operationId, operation.id))
        .limit(1),
      db
        .select({
          id: workOrderMaterialTable.id,
          operationId: workOrderMaterialTable.operationId,
          itemId: itemTable.id,
          itemNumber: itemTable.number,
          itemName: itemTable.name,
          tracking: itemTable.tracking,
          requiredQuantity: workOrderMaterialTable.requiredQuantity,
        })
        .from(workOrderMaterialTable)
        .innerJoin(itemTable, eq(itemTable.id, workOrderMaterialTable.itemId))
        .where(eq(workOrderMaterialTable.workOrderId, operation.workOrderId))
        .orderBy(asc(itemTable.number)),
      listPartScraps(db, operation.workOrderId),
    ]);
  return {
    reworks: reworks.map(({ id, name, operations }) => ({
      id,
      name,
      operations: operations.map((step) => step.name),
    })),
    newerInstruction: newer,
    processId: operation.processId,
    isOutside: outsideType,
    outside: outside.find((one) => one.operationId === operation.id) ?? null,
    batch: batch[0] ?? null,
    materials: materials.map(({ tracking, ...material }) => ({
      ...material,
      stocked: tracking !== "none",
      requiredQuantity: roundDecimal(material.requiredQuantity),
    })),
    partScraps: scraps.filter((scrap) => scrap.operationId === operation.id),
  };
}

export async function orderExtras(orderId: string) {
  const [outside, partScraps] = await Promise.all([
    listOutside(db, orderId),
    listPartScraps(db, orderId),
  ]);
  return { outside, partScraps };
}
