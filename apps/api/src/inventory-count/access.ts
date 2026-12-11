import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import type { InventoryCountStatus } from "../database/schema";
import { workspacePermissionChecker } from "../utils/require-workspace-permission";

// Who may see what in a count. A counter's role may hold stock:count without
// stock:read, so reading a count needs either; what the books hold is a
// separate question, answered here and nowhere else.

export type StockViewer = {
  /** stock:read: may look stock up anywhere. */
  read: boolean;
  move: boolean;
  count: boolean;
  adjust: boolean;
};

export async function stockViewer(c: Context): Promise<StockViewer> {
  const can = await workspacePermissionChecker(c);
  return {
    read: can({ stock: ["read"] }),
    move: can({ stock: ["move"] }),
    count: can({ stock: ["count"] }),
    adjust: can({ stock: ["adjust"] }),
  };
}

/** Route middleware: stock:read or stock:count. */
export async function requireStockReadOrCount(c: Context, next: Next) {
  const viewer = await stockViewer(c);
  if (!viewer.read && !viewer.count) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
  return next();
}

/**
 * Route middleware: any of stock:read, stock:count and stock:move. For the
 * floor Scan page's lookups, which someone who only moves stock needs to name
 * the places and the item. Without stock:read they answer no quantities.
 */
export async function requireStockFloor(c: Context, next: Next) {
  const viewer = await stockViewer(c);
  if (!viewer.read && !viewer.count && !viewer.move) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
  return next();
}

/**
 * Whether the viewer may see what the books expect on a count's lines: the
 * frozen quantity, the expected one, the difference and what is on hand.
 *
 * - An open count shows it to people with stock:read.
 * - A blind count shows it to nobody while people count, the manager
 *   included. That holds for the count and the floor Scan page; the stock
 *   list stays open to people with stock:read. Once confirmed it shows to people who may post it
 *   (stock:adjust), and once posted to everyone with stock:read: the
 *   difference is then a movement like any other.
 */
export function maySeeExpected(
  count: { blind: boolean; status: InventoryCountStatus },
  viewer: StockViewer,
): boolean {
  if (!viewer.read) return false;
  if (!count.blind) return true;
  if (count.status === "draft" || count.status === "counting") return false;
  if (count.status === "posted") return true;
  return viewer.adjust;
}
