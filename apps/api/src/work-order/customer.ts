import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { customerTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";

// A work order names its customer as text; a customer record of the
// workspace may stand behind it, so people can open the customer.

/** The workspace's customer, or 400. */
export async function orderCustomer(
  executor: Executor,
  workspaceId: string,
  customerId: string,
): Promise<{ id: string; name: string }> {
  const [customer] = await executor
    .select({ id: customerTable.id, name: customerTable.name })
    .from(customerTable)
    .where(
      and(
        eq(customerTable.id, customerId),
        eq(customerTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!customer) {
    throw new HTTPException(400, { message: "customerId: customer not found" });
  }
  return customer;
}

/**
 * The customer fields after an edit. A chosen record brings its name unless
 * a name is typed too; a typed name that is not the record's drops the link.
 */
export async function nextCustomer(
  executor: Executor,
  workspaceId: string,
  current: { customerId: string | null; customerName: string | null },
  patch: { customerId?: string | null; customerName?: string | null },
): Promise<{ customerId: string | null; customerName: string | null }> {
  const typed =
    patch.customerName === undefined
      ? undefined
      : patch.customerName?.trim() || null;
  if (patch.customerId) {
    const customer = await orderCustomer(
      executor,
      workspaceId,
      patch.customerId,
    );
    return { customerId: customer.id, customerName: typed ?? customer.name };
  }
  if (patch.customerId === null) {
    return {
      customerId: null,
      customerName: typed === undefined ? current.customerName : typed,
    };
  }
  if (typed === undefined) {
    return {
      customerId: current.customerId,
      customerName: current.customerName,
    };
  }
  if (!current.customerId || typed === current.customerName) {
    return { customerId: current.customerId, customerName: typed };
  }
  const [linked] = await executor
    .select({ name: customerTable.name })
    .from(customerTable)
    .where(eq(customerTable.id, current.customerId))
    .limit(1);
  const same = linked && typed?.toLowerCase() === linked.name.toLowerCase();
  return { customerId: same ? current.customerId : null, customerName: typed };
}
