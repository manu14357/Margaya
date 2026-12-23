import { and, desc, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { publishCustomerChange } from "../customer/platform";
import { CUSTOMER_NOT_FOUND } from "../customer/service";
import { CUSTOMER_RECORD_TYPE } from "../customer/types";
import { customerContactTable, customerTable } from "../database/schema";
import { isSalesAppOn, maySeeSalesPrices } from "../sales/platform";
import { salesSettings } from "../sales/settings";
import { loadServiceSettings } from "../service/settings";
import { registerSharedRecord } from "../share-link/registry";

// A customer behind a link of the kind `portal`: who may share it, and when.

registerSharedRecord(CUSTOMER_RECORD_TYPE, {
  read: { customer: ["read"] },
  share: { customer: ["share"] },
  // A link with prices can only be made by someone who sees them.
  showsHiddenPrices: async (c: Context, _kind, showPrices) =>
    showPrices && !(await maySeeSalesPrices(c)),
  // Customers belong to no project.
  projectOf: async () => null,
  lockShareable: async (tx, { workspaceId, recordId }) => {
    const [customer] = await tx
      .select({ status: customerTable.status })
      .from(customerTable)
      .where(
        and(
          eq(customerTable.id, recordId),
          eq(customerTable.workspaceId, workspaceId),
        ),
      )
      .limit(1)
      .for("update");
    if (!customer) {
      throw new HTTPException(404, { message: CUSTOMER_NOT_FOUND });
    }
    if (customer.status === "inactive") {
      throw new HTTPException(422, {
        message: "The customer is inactive, so it has no portal",
      });
    }
    const [contact] = await tx
      .select({
        name: customerContactTable.name,
        email: customerContactTable.email,
      })
      .from(customerContactTable)
      .where(eq(customerContactTable.customerId, recordId))
      .orderBy(desc(customerContactTable.isPrimary))
      .limit(1);
    return { contact: contact ?? null };
  },
  publish: ({ workspaceId, recordId }) =>
    publishCustomerChange({
      workspaceId,
      recordType: CUSTOMER_RECORD_TYPE,
      recordId,
    }),
  defaultDays: async (tx, workspaceId) =>
    (await isSalesAppOn(workspaceId))
      ? (await salesSettings(tx, workspaceId)).shareLinkDays
      : (await loadServiceSettings(tx, workspaceId)).shareLinkDays,
});
