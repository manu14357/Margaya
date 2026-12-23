import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { customerTable } from "../database/schema";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";

// Who may change prices. Price lists are sales data: every write needs
// sales_price:update, also the default list that holds the items' own sale
// prices (no item:update). A list some customer has as its own is that
// customer's data too, so writing it also needs customer:update.

export const NO_PRICE_UPDATE = "Changing prices needs sales_price:update";
export const NO_CUSTOMER_LIST_UPDATE =
  "This is a customer's own price list: changing it also needs customer:update";

export async function assertMayChangePrices(c: Context) {
  if (!(await hasWorkspacePermission(c, { sales_price: ["update"] }))) {
    throw new HTTPException(403, { message: NO_PRICE_UPDATE });
  }
}

/** True when at least one customer pays from this list as its own. */
export async function isCustomersOwnList(
  workspaceId: string,
  priceListId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: customerTable.id })
    .from(customerTable)
    .where(
      and(
        eq(customerTable.workspaceId, workspaceId),
        eq(customerTable.priceListId, priceListId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Before writing a list or its prices; the route already checked sales_price:update. */
export async function assertMayChangeList(
  c: Context,
  workspaceId: string,
  priceListId: string,
) {
  if (
    (await isCustomersOwnList(workspaceId, priceListId)) &&
    !(await hasWorkspacePermission(c, { customer: ["update"] }))
  ) {
    throw new HTTPException(403, { message: NO_CUSTOMER_LIST_UPDATE });
  }
}

/**
 * Giving a customer its own list, or taking it away, changes what it pays.
 * Sending the list it has already changes nothing and needs nothing more.
 */
export async function assertMayChooseCustomerList(
  c: Context,
  next: string | null | undefined,
  current: string | null,
) {
  if (next === undefined || (next || null) === current) return;
  await assertMayChangePrices(c);
}
