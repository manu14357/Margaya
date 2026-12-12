import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { customerContactTable, salesOrderTable } from "../database/schema";
import { maySeeSalesPrices, publishSalesChange } from "../sales/platform";
import { salesSettings } from "../sales/settings";
import { SALES_ORDER_RECORD_TYPE } from "../sales/types";
import { registerSharedRecord } from "../share-link/registry";
import { assertAllowed } from "./action";
import { loadOrderLines, lockOrderRow } from "./core";
import { ORDER_NOT_FOUND } from "./types";

// An order behind a link: who may share it, and when.

const notFound = () => new HTTPException(404, { message: ORDER_NOT_FOUND });

registerSharedRecord(SALES_ORDER_RECORD_TYPE, {
  read: { sales_order: ["read"] },
  share: { sales_order: ["confirm"] },
  // Only a link that shows prices needs the right to see them.
  showsHiddenPrices: async (c, _kind, showPrices) =>
    showPrices && !(await maySeeSalesPrices(c)),
  // Orders belong to no project; one of another workspace is not found.
  projectOf: async (_c, ref) => {
    const [row] = await db
      .select({ id: salesOrderTable.id })
      .from(salesOrderTable)
      .where(
        and(
          eq(salesOrderTable.id, ref.recordId),
          eq(salesOrderTable.workspaceId, ref.workspaceId),
        ),
      )
      .limit(1);
    if (!row) throw notFound();
    return null;
  },
  lockShareable: async (tx, ref) => {
    const order = await lockOrderRow(tx, ref.workspaceId, ref.recordId);
    if (!order) throw notFound();
    if (order.status === "draft") {
      throw new HTTPException(422, {
        message: "Confirm the order before you share it",
      });
    }
    await assertAllowed(tx, "share", order, await loadOrderLines(tx, order.id));
    if (!order.contactId) return { contact: null };
    const [contact] = await tx
      .select({
        name: customerContactTable.name,
        email: customerContactTable.email,
      })
      .from(customerContactTable)
      .where(eq(customerContactTable.id, order.contactId))
      .limit(1);
    return { contact: contact ?? null };
  },
  publish: ({ workspaceId, recordId }) =>
    publishSalesChange({
      workspaceId,
      recordType: SALES_ORDER_RECORD_TYPE,
      recordId,
    }),
  defaultDays: async (tx, workspaceId) =>
    (await salesSettings(tx, workspaceId)).shareLinkDays,
});
