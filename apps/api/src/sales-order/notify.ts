import { notifySystem } from "../notification/system";
import { memberIdsWith } from "../utils/member-ids-with";
import type { OrderRow } from "./core";

// The inbox notice about a late order, to its owner (or who created it). No
// amounts.

export const ORDER_LATE_TYPE = "sales_order_late";

type NoticeOrder = Pick<
  OrderRow,
  "id" | "workspaceId" | "number" | "ownerId" | "createdBy"
> & { customerName: string };

export async function notifyOrderLate(order: NoticeOrder, lateLines: number) {
  const userId = order.ownerId ?? order.createdBy;
  if (!userId) return;
  // They may have left the workspace, or lost the right to see orders.
  const readers = await memberIdsWith(order.workspaceId, {
    sales_order: ["read"],
  });
  if (!readers.includes(userId)) return;
  await notifySystem({
    userId,
    type: ORDER_LATE_TYPE,
    // English fallbacks for email and digests; the web renders the type.
    title: `${order.number} is late`,
    content:
      lateLines === 1
        ? `1 line for ${order.customerName} has not shipped on its day.`
        : `${lateLines} lines for ${order.customerName} have not shipped on their day.`,
    eventData: {
      workspaceId: order.workspaceId,
      salesOrderId: order.id,
      orderNumber: order.number,
      customerName: order.customerName,
      // The web's plural form reads it.
      count: lateLines,
    },
    resourceId: order.workspaceId,
    resourceType: "workspace",
    actorId: null,
  });
}
