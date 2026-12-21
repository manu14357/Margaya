import { createId } from "@paralleldrive/cuid2";
import { and, eq, gt, sql } from "drizzle-orm";
import {
  type ReworkOperation,
  workOrderDependencyTable,
  workOrderOperationTable,
} from "../database/schema";
import type { PostingContext } from "../utils/posting";
import { orderHistory } from "./action";
import type { WorkOrderOperationRow, WorkOrderRow } from "./service";

// A rework routing put onto an order (sendBack calls this with the
// routing's operations). They stand right after the operation whose pieces
// they redo, one after the other. Only the last one is "rework of" that
// operation, so what it finishes counts there once; the ones before lead up
// to it through dependencies. Their time and cost go to the order like any
// operation's.

export async function addReworkRouting(
  context: PostingContext,
  input: {
    order: WorkOrderRow;
    operation: WorkOrderOperationRow;
    quantity: string;
    steps: readonly ReworkOperation[];
    routingName: string;
    userId: string;
    note?: string | null;
    settle: () => Promise<void>;
  },
): Promise<{ id: string }> {
  const { tx } = context;
  const { order, operation, steps } = input;
  await tx
    .update(workOrderOperationTable)
    .set({
      position: sql`${workOrderOperationTable.position} + ${steps.length}`,
    })
    .where(
      and(
        eq(workOrderOperationTable.workOrderId, order.id),
        gt(workOrderOperationTable.position, operation.position),
      ),
    );
  const ids = steps.map(() => createId());
  await tx.insert(workOrderOperationTable).values(
    steps.map((step, index) => ({
      id: ids[index] as string,
      workspaceId: order.workspaceId,
      workOrderId: order.id,
      position: operation.position + 1 + index,
      name: step.name,
      type: operation.type,
      processId: step.processId,
      workCenterId: step.workCenterId,
      workCenterText: step.workCenterId ? null : operation.workCenterText,
      setupMinutes: step.setupMinutes,
      runMinutes: step.runMinutes,
      targetQuantity: input.quantity,
      instruction: input.note?.trim() || step.instruction,
      skillId: operation.skillId,
      reworkOfId: index === steps.length - 1 ? operation.id : null,
    })),
  );
  const links = ids.slice(1).map((id, index) => ({
    operationId: id,
    dependsOnId: ids[index] as string,
    workspaceId: order.workspaceId,
  }));
  if (links.length > 0) await tx.insert(workOrderDependencyTable).values(links);
  await orderHistory(context, order, input.userId, "rework_routing_applied", {
    operation: operation.name,
    routing: input.routingName,
    quantity: input.quantity,
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
  });
  await input.settle();
  return { id: ids[0] as string };
}
