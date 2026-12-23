import { beforeEach, describe, expect, it, vi } from "vitest";

// The purchasing, stock, inspection-lot, invoice and bill triggers: which
// module events queue which trigger, and that only ids travel.

const m = vi.hoisted(() => ({
  handlers: new Map<string, (data: Record<string, unknown>) => unknown>(),
  queued: [] as Record<string, unknown>[],
}));

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));
vi.mock("../../../apps/api/src/events", () => ({
  subscribeToEvent: (
    name: string,
    handler: (data: Record<string, unknown>) => unknown,
  ) => {
    m.handlers.set(name, handler);
  },
  publishEvent: vi.fn(),
}));
vi.mock("../../../apps/api/src/ws/record-hints", () => ({
  hintRecordReaders: vi.fn(),
}));
vi.mock("../../../apps/api/src/workspace-rule/engine", () => ({
  enqueueWorkspaceTrigger: (hit: Record<string, unknown>) => {
    m.queued.push(hit);
  },
}));
vi.mock("../../../apps/api/src/workspace-rule/triggers", () => ({
  orderImpact: vi.fn(),
}));

await import("../../../apps/api/src/workspace-rule/subscribers");
const { workspaceRuleDefinitionSchema } = await import(
  "../../../apps/api/src/workspace-rule/vocabulary"
);

async function fire(event: string, data: Record<string, unknown>) {
  const handler = m.handlers.get(event);
  expect(handler, event).toBeTruthy();
  await handler?.({ workspaceId: "w1", ...data });
}

beforeEach(() => {
  m.queued = [];
});

describe("outbound module triggers", () => {
  it("maps purchase order statuses and confirmations", async () => {
    await fire("purchase_order.status_changed", {
      purchaseOrderId: "po1",
      from: "draft",
      to: "released",
      projectId: "p1",
    });
    await fire("purchase_order.status_changed", {
      purchaseOrderId: "po1",
      from: "released",
      to: "partially_received",
    });
    await fire("purchase_order.status_changed", {
      purchaseOrderId: "po1",
      from: "partially_received",
      to: "received",
    });
    await fire("purchase_order.confirmed", { purchaseOrderId: "po1" });
    expect(m.queued.map((hit) => hit.type)).toEqual([
      "purchase_order_released",
      "purchase_order_received",
      "purchase_order_confirmed",
    ]);
    expect(m.queued[0]).toMatchObject({
      recordType: "purchase_order",
      recordId: "po1",
      projectId: "p1",
    });
  });

  it("maps stock, lots, invoices and bills", async () => {
    await fire("inventory.document_posted", { documentId: "d1" });
    await fire("inventory.below_minimum", {
      itemId: "i1",
      siteId: "s1",
      taskId: "reorder-task",
    });
    await fire("quality.inspection_lot_decided", {
      lotId: "l1",
      result: "rejected",
    });
    await fire("quality.inspection_lot_decided", {
      lotId: "l2",
      result: "accepted",
    });
    await fire("quality.inspection_lot_decided", { lotId: "l3", result: null });
    await fire("sales_invoice.overdue", { salesInvoiceId: "inv1" });
    await fire("supplier_bill.created", { billId: "b1" });
    await fire("supplier_bill.approved", { billId: "b1" });
    expect(
      m.queued.map((hit) => [hit.type, hit.recordType, hit.recordId]),
    ).toEqual([
      ["stock_document_posted", "inventory_document", "d1"],
      ["stock_below_minimum", "item", "i1"],
      ["inspection_lot_rejected", "inspection_lot", "l1"],
      ["inspection_lot_accepted", "inspection_lot", "l2"],
      ["sales_invoice_overdue", "sales_invoice", "inv1"],
      ["supplier_bill_created", "supplier_bill", "b1"],
      ["supplier_bill_approved", "supplier_bill", "b1"],
    ]);
    // The reorder task is the stock check's, not the item's own task.
    expect(m.queued[1]?.taskId).toBeNull();
  });
});

describe("outbound actions", () => {
  const rule = (action: Record<string, unknown>) => ({
    name: "Tell the buyers",
    trigger: { type: "purchase_order_released" },
    actions: [action],
  });

  it("accepts chat and webhook actions that name a destination", () => {
    expect(
      workspaceRuleDefinitionSchema.safeParse(
        rule({ type: "post_to_chat", integrationId: "int1" }),
      ).success,
    ).toBe(true);
    expect(
      workspaceRuleDefinitionSchema.safeParse(
        rule({
          type: "send_webhook",
          webhookId: "wh1",
          message: "{{record.number}} released",
        }),
      ).success,
    ).toBe(true);
  });

  it("never takes a URL or secret in the rule itself", () => {
    expect(
      workspaceRuleDefinitionSchema.safeParse(
        rule({
          type: "send_webhook",
          webhookId: "wh1",
          url: "https://example.test/hook",
        }),
      ).success,
    ).toBe(false);
    expect(
      workspaceRuleDefinitionSchema.safeParse(rule({ type: "post_to_chat" }))
        .success,
    ).toBe(false);
  });
});
