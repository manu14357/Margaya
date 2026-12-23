import { notifySystem } from "../notification/system";
import { canSeeProject } from "../project/visibility";
import { memberIdsWith } from "../utils/member-ids-with";
import type { OrderRow } from "./core";

// Inbox notices about an order, to its buyer (or who created it).

export const ORDER_LATE_TYPE = "purchase_order_late";
export const ORDER_CONFIRMED_TYPE = "purchase_order_confirmed";

type NoticeOrder = Pick<
  OrderRow,
  "id" | "workspaceId" | "number" | "buyerId" | "createdBy" | "projectId"
>;

async function notifyBuyer(
  order: NoticeOrder,
  input: {
    type: typeof ORDER_LATE_TYPE | typeof ORDER_CONFIRMED_TYPE;
    title: string;
    content: string;
    eventData?: Record<string, unknown>;
  },
) {
  const userId = order.buyerId ?? order.createdBy;
  if (!userId) return;
  // They may have left the workspace, or no longer see the order.
  const readers = await memberIdsWith(order.workspaceId, {
    purchase_order: ["read"],
  });
  if (!readers.includes(userId)) return;
  if (order.projectId && !(await canSeeProject(userId, order.projectId))) {
    return;
  }
  await notifySystem({
    userId,
    type: input.type,
    // English fallbacks for email and digests; the web renders the type.
    title: input.title,
    content: input.content,
    eventData: {
      workspaceId: order.workspaceId,
      purchaseOrderId: order.id,
      orderNumber: order.number,
      ...input.eventData,
    },
    resourceId: order.workspaceId,
    resourceType: "workspace",
    actorId: null,
  });
}

export function notifyOrderConfirmed(order: NoticeOrder, by: string) {
  return notifyBuyer(order, {
    type: ORDER_CONFIRMED_TYPE,
    title: `${order.number} was confirmed`,
    content: `${by} confirmed the order.`,
    eventData: { confirmedBy: by },
  });
}

export function notifyOrderLate(
  order: NoticeOrder & { supplierName: string },
  lateLines: number,
) {
  return notifyBuyer(order, {
    type: ORDER_LATE_TYPE,
    title: `${order.number} is late`,
    content:
      lateLines === 1
        ? `1 line from ${order.supplierName} has not arrived on its day.`
        : `${lateLines} lines from ${order.supplierName} have not arrived on their day.`,
    eventData: {
      supplierName: order.supplierName,
      // The web's plural form reads it.
      count: lateLines,
    },
  });
}
