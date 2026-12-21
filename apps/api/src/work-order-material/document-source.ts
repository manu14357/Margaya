import { addDecimal, compareDecimal, multiplyDecimal } from "@margaya/apps";
import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { takeBackOrderOutput } from "../configurator/process";
import db from "../database";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  taskTable,
  workOrderTable,
} from "../database/schema";
import { effectiveQuantity } from "../inventory-document/lines";
import { registerDocumentSource } from "../inventory-document/post-source";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { workspaceToday } from "../utils/timezone";
import { lockWorkOrder } from "../work-order/service";
import { reverseCosts } from "../work-order-cost/ledger";
import { takeBackMove, takeBackOutput } from "./output";

// What a voided or corrected stock document gives back to its work order:
// the quantities, the costs and, for a receipt, the material its own
// backflush took. Runs in the void's transaction, the document locked
// first and the order here, so it takes turns with a new posting.

registerDocumentSource(WORK_ORDER_RECORD_TYPE, {
  read: { work_order: ["read"] },
  async onReversed(context, input) {
    const { tx } = context;
    const { workspaceId, userId, documentId } = input;
    const order = await lockWorkOrder(context, workspaceId, input.sourceId);
    if (order.status === "closed" || order.status === "cancelled") {
      throw new HTTPException(409, {
        // Neutral: the order may be in a project the caller can't see.
        message:
          "The work order of this document is closed or cancelled, so its stock documents can't change any more.",
      });
    }
    const [document] = await tx
      .select({ number: inventoryDocumentTable.number })
      .from(inventoryDocumentTable)
      .where(eq(inventoryDocumentTable.id, documentId))
      .limit(1);
    const lines = new Map(
      (
        await tx
          .select()
          .from(inventoryDocumentLineTable)
          .where(eq(inventoryDocumentLineTable.documentId, documentId))
      ).map((line) => [line.id, line]),
    );
    const number = document?.number ?? "";
    let received = "0";
    const issued = new Map<string, string>();
    for (const entry of input.lines) {
      const line = lines.get(entry.lineId);
      if (!line) continue;
      // A co-product or by-product receipt: only its own counter goes back.
      if (
        input.kind === "receipt" &&
        (await takeBackOrderOutput(
          context,
          order,
          entry.sourceLineId,
          entry.quantity,
        ))
      )
        continue;
      const before = effectiveQuantity(line);
      await reverseCosts(context, {
        workspaceId,
        userId,
        sourceType: "document_line",
        sourceIds: [line.id],
        ...(compareDecimal(entry.quantity, before) < 0
          ? { share: { quantity: entry.quantity, of: before } }
          : {}),
      });
      if (input.kind === "receipt") {
        received = addDecimal(received, entry.quantity);
      } else {
        issued.set(
          entry.sourceLineId,
          addDecimal(
            issued.get(entry.sourceLineId) ?? "0",
            multiplyDecimal(
              entry.quantity,
              line.direction === "in" ? "-1" : "1",
            ),
          ),
        );
      }
    }
    if (input.kind === "receipt") {
      if (compareDecimal(received, "0") === 0) return;
      await takeBackOutput(context, {
        order,
        userId,
        postingDate: await workspaceToday(workspaceId, tx),
        receiptNumber: number,
        quantity: received,
      });
    } else {
      await takeBackMove(context, {
        order,
        userId,
        documentNumber: number,
        quantities: issued,
      });
    }
  },
  async label(workspaceId, sourceIds) {
    if (sourceIds.length === 0) return new Map();
    const rows = await db
      .select({
        id: workOrderTable.id,
        number: workOrderTable.number,
        projectId: taskTable.projectId,
      })
      .from(workOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .where(
        and(
          eq(workOrderTable.workspaceId, workspaceId),
          inArray(workOrderTable.id, sourceIds),
        ),
      );
    return new Map(rows.map(({ id, ...label }) => [id, label]));
  },
});
