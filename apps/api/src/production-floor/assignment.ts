import { eq } from "drizzle-orm";
import db from "../database";
import { itemTable } from "../database/schema";
import { notifySystem } from "../notification/system";
import type { PostingContext } from "../utils/posting";
import type { Place } from "./gates";

export const OPERATION_ASSIGNED_TYPE = "operation_assigned";

/**
 * After the commit: tells the person an operation is theirs now. Nobody is
 * told when they took it themselves, or when it was theirs already.
 */
export async function announceAssignment(
  context: PostingContext,
  {
    order,
    operation,
    previousAssigneeId,
    userId,
  }: Place & {
    previousAssigneeId?: string | null;
    /** Who assigned it. */
    userId: string | null;
  },
): Promise<void> {
  const { assigneeId } = operation;
  if (!assigneeId || assigneeId === userId) return;
  if (assigneeId === previousAssigneeId) return;
  context.afterCommit(async () => {
    const [item] = await db
      .select({ number: itemTable.number, name: itemTable.name })
      .from(itemTable)
      .where(eq(itemTable.id, order.itemId))
      .limit(1);
    await notifySystem({
      userId: assigneeId,
      type: OPERATION_ASSIGNED_TYPE,
      // English fallbacks for email and digests; the web renders the type.
      title: `${operation.name} on ${order.number} is yours`,
      content: item ? `${item.number} ${item.name}` : null,
      eventData: {
        workspaceId: order.workspaceId,
        projectId: order.projectId,
        workOrderId: order.id,
        orderNumber: order.number,
        operationId: operation.id,
        operationName: operation.name,
        itemNumber: item?.number ?? "",
        itemName: item?.name ?? "",
      },
      // The order's own task, so whoever can't see it gets nothing.
      resourceId: order.taskId,
      resourceType: "task",
      actorId: userId,
    });
  });
}
