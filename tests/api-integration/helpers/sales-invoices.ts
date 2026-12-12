import { and, eq } from "drizzle-orm";
import { expect } from "vitest";
import db from "../../../apps/api/src/database";
import {
  customerContactTable,
  customerSiteTable,
  customerTable,
  salesOrderLineTable,
  salesOrderTable,
  serviceJobTable,
  taskTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../../apps/api/src/database/schema";
import { createSalesOrder } from "../../../apps/api/src/sales-order/service";
import { withSafePosting } from "../../../apps/api/src/utils/posting";
import { addWorkspaceMember, createProjectFixture } from "./fixtures";
import { type Json, purchasingScene, type User } from "./purchasing";

/** A workspace that sells: customers, confirmed orders and service jobs. */
export async function sellingScene({
  apps = ["items", "sales", "service"] as string[],
} = {}) {
  const s = await purchasingScene({ apps });
  const { workspaceId, owner } = s;
  const invoices = `/sales/${workspaceId}/invoices`;

  const customer = async (
    name: string,
    values: Partial<typeof customerTable.$inferInsert> = {},
  ) => {
    const [row] = await db
      .insert(customerTable)
      .values({
        workspaceId,
        number: `CU-${name}`,
        name,
        currency: "USD",
        paymentDays: 14,
        taxPercent: "8.25",
        taxId: "TAX-OF-THE-CUSTOMER",
        notes: "INTERNAL-CUSTOMER-NOTE",
        ...values,
      })
      .returning();
    const customerId = row?.id ?? "";
    await db.insert(customerContactTable).values([
      {
        workspaceId,
        customerId,
        name: "Bo Buyer",
        email: "bo@customer.example",
        isPrimary: true,
      },
      {
        workspaceId,
        customerId,
        name: "Ann Accounts",
        email: "ann@customer.example",
        role: "accounts",
      },
    ]);
    await db.insert(customerSiteTable).values({
      workspaceId,
      customerId,
      name: "Head office",
      line1: "1 Main Road",
      city: "Springfield",
      isBillTo: true,
    });
    return customerId;
  };

  /** An order as it stands once confirmed, and what left of each line. */
  const newOrder = async (
    customerId: string,
    lines: {
      description?: string;
      itemId?: string;
      kind?: "item" | "charge";
      quantity: string;
      unitPrice: string;
      discountPercent?: string;
      shipped?: string;
    }[],
    values: Partial<typeof salesOrderTable.$inferInsert> = {},
  ) => {
    const { result } = await withSafePosting(
      {
        workspaceId,
        userId: owner.id,
        scope: "test.order",
        recordType: "sales_order",
        recordId: "new",
        lock: async () => true,
      },
      (_, context) =>
        createSalesOrder(context, {
          workspaceId,
          userId: owner.id,
          customerId,
          currency: "USD",
          taxPercent: "8.25",
          customerPo: "PO-77",
          lines: lines.map(({ shipped: _shipped, ...line }) => ({
            kind: "item",
            description: "Part",
            ...line,
          })),
        }),
    );
    await db
      .update(salesOrderTable)
      .set({ status: "open", confirmedAt: new Date(), ...values })
      .where(eq(salesOrderTable.id, result.id));
    const rows = await orderLines(result.id);
    for (const [index, row] of rows.entries()) {
      const shipped = lines[index]?.shipped;
      if (shipped) {
        await db
          .update(salesOrderLineTable)
          .set({ shippedQuantity: shipped })
          .where(eq(salesOrderLineTable.id, row.id));
      }
    }
    return { ...result, lineIds: rows.map((row) => row.id) };
  };
  const orderLines = (orderId: string) =>
    db
      .select()
      .from(salesOrderLineTable)
      .where(
        and(
          eq(salesOrderLineTable.orderId, orderId),
          eq(salesOrderLineTable.workspaceId, workspaceId),
        ),
      )
      .orderBy(salesOrderLineTable.position);
  const invoiced = async (orderId: string) =>
    (await orderLines(orderId)).map((line) => Number(line.invoicedQuantity));

  const job = async (
    customerId: string,
    projectId: string,
    values: Partial<typeof serviceJobTable.$inferInsert> = {},
  ) => {
    const [task] = await db
      .insert(taskTable)
      .values({
        projectId,
        title: "INTERNAL-TASK-TITLE",
        status: "to-do",
        number: Math.floor(Math.random() * 100_000) + 1,
      })
      .returning();
    const [row] = await db
      .insert(serviceJobTable)
      .values({
        workspaceId,
        number: `JOB-${task?.number}`,
        taskId: task?.id ?? "",
        customerId,
        currency: "USD",
        ...values,
      })
      .returning();
    return { id: row?.id ?? "", number: row?.number ?? "", taskId: task?.id };
  };

  const role = async (name: string, permission: Record<string, string[]>) => {
    await db.insert(workspaceRoleTable).values({
      workspaceId,
      role: name,
      permission: JSON.stringify(permission),
    });
    return addWorkspaceMember(workspaceId, name);
  };
  const appOff = (appKey: string) =>
    db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, workspaceId),
          eq(workspaceAppTable.appKey, appKey),
        ),
      );

  const draft = async (body: Json, as: User = owner): Promise<string> =>
    (await s.ok(as, "POST", invoices, body)).id;
  const get = (id: string, as: User = owner) =>
    s.ok(as, "GET", `${invoices}/${id}`);
  const act = (id: string, action: string, body?: Json, as: User = owner) =>
    s.request(as, "POST", `${invoices}/${id}/${action}`, body);
  const codes = (res: { json: Json }) =>
    (res.json.problems as Json[] | undefined)?.map((problem) => problem.code);
  const project = async () =>
    (await createProjectFixture({ workspaceId })).project;
  const sent = async (body: Json) => {
    const id = await draft(body);
    const res = await act(id, "send", {});
    expect(res.status, res.text).toBe(200);
    return id;
  };
  return {
    ...s,
    invoices,
    customer,
    newOrder,
    orderLines,
    invoiced,
    job,
    role,
    appOff,
    draft,
    sent,
    get,
    act,
    codes,
    project,
  };
}
export type SellingScene = Awaited<ReturnType<typeof sellingScene>>;
