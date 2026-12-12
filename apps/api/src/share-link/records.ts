import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  purchaseOrderTable,
  purchasingSettingsTable,
  rfqTable,
  supplierContactTable,
  supplierQuoteTable,
} from "../database/schema";
import { requestHiddenProjectIds } from "../project/visibility";
import {
  maySeePrices,
  publishPurchasingChange,
  recordEvent,
} from "../purchasing/platform";
import {
  PURCHASE_ORDER_RECORD_TYPE,
  SUPPLIER_QUOTE_RECORD_TYPE,
} from "../purchasing/types";
import { assertUsableSupplier } from "../rfq/core";
import type { Transaction } from "../utils/posting";
import { registerSharedRecord, type SharedRecordRef } from "./registry";

// Purchasing's records behind a link: who may share them, and when.

const notFound = () =>
  new HTTPException(404, { message: "Record not found in this workspace" });

async function projectOfOrder(
  c: Context,
  input: SharedRecordRef,
): Promise<string | null> {
  const [order] = await db
    .select({ projectId: purchaseOrderTable.projectId })
    .from(purchaseOrderTable)
    .where(
      and(
        eq(purchaseOrderTable.id, input.recordId),
        eq(purchaseOrderTable.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (
    !order ||
    (order.projectId &&
      (await requestHiddenProjectIds(c)).includes(order.projectId))
  ) {
    throw notFound();
  }
  return order.projectId;
}

const SHAREABLE_ORDER = new Set(["released", "partially_received", "received"]);
const SHAREABLE_QUOTE = new Set(["draft", "requested", "submitted"]);

async function lockOrder(tx: Transaction, input: SharedRecordRef) {
  const [order] = await tx
    .select({
      status: purchaseOrderTable.status,
      amending: purchaseOrderTable.amending,
      contactId: purchaseOrderTable.contactId,
    })
    .from(purchaseOrderTable)
    .where(
      and(
        eq(purchaseOrderTable.id, input.recordId),
        eq(purchaseOrderTable.workspaceId, input.workspaceId),
      ),
    )
    .limit(1)
    .for("update");
  if (!order) throw notFound();
  if (!SHAREABLE_ORDER.has(order.status) || order.amending) {
    throw new HTTPException(422, {
      message: "Release the order before you share it with the supplier",
    });
  }
  return { contact: await contactOf(tx, order.contactId) };
}

/** Also refuses a quote of a supplier that is not in use. */
async function lockQuote(tx: Transaction, input: SharedRecordRef) {
  const [known] = await tx
    .select({ rfqId: supplierQuoteTable.rfqId })
    .from(supplierQuoteTable)
    .where(
      and(
        eq(supplierQuoteTable.id, input.recordId),
        eq(supplierQuoteTable.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!known) throw notFound();
  // The request first, then the quote: the order every quote write locks in.
  if (known.rfqId) {
    const [rfq] = await tx
      .select({ status: rfqTable.status })
      .from(rfqTable)
      .where(eq(rfqTable.id, known.rfqId))
      .limit(1)
      .for("update");
    if (rfq && rfq.status !== "sent") {
      throw new HTTPException(422, {
        message:
          rfq.status === "draft"
            ? "Send the request before you share its quotes"
            : "The request is closed",
      });
    }
  }
  const [quote] = await tx
    .select({
      status: supplierQuoteTable.status,
      contactId: supplierQuoteTable.contactId,
      supplierId: supplierQuoteTable.supplierId,
    })
    .from(supplierQuoteTable)
    .where(eq(supplierQuoteTable.id, input.recordId))
    .limit(1)
    .for("update");
  if (!quote) throw notFound();
  if (!SHAREABLE_QUOTE.has(quote.status)) {
    throw new HTTPException(422, {
      message: `A quote that is ${quote.status} can't be shared`,
    });
  }
  await assertUsableSupplier(tx, input.workspaceId, quote.supplierId);
  return { contact: await contactOf(tx, quote.contactId) };
}

/** The name and address of a contact, to note who a link was made for. */
async function contactOf(tx: Transaction, contactId: string | null) {
  if (!contactId) return null;
  const [row] = await tx
    .select({
      name: supplierContactTable.name,
      email: supplierContactTable.email,
    })
    .from(supplierContactTable)
    .where(eq(supplierContactTable.id, contactId))
    .limit(1);
  return row ?? null;
}

const common = {
  showsHiddenPrices: async (c: Context) => !(await maySeePrices(c)),
  defaultDays: async (tx: Transaction, workspaceId: string) => {
    const [settings] = await tx
      .select({ days: purchasingSettingsTable.shareLinkDays })
      .from(purchasingSettingsTable)
      .where(eq(purchasingSettingsTable.workspaceId, workspaceId))
      .limit(1);
    return settings?.days ?? null;
  },
};

registerSharedRecord(PURCHASE_ORDER_RECORD_TYPE, {
  ...common,
  read: { purchase_order: ["read"] },
  share: { purchase_order: ["release"] },
  projectOf: projectOfOrder,
  lockShareable: lockOrder,
  publish: (ref) =>
    publishPurchasingChange({ recordType: PURCHASE_ORDER_RECORD_TYPE, ...ref }),
});

registerSharedRecord(SUPPLIER_QUOTE_RECORD_TYPE, {
  ...common,
  read: { rfq: ["read"] },
  share: { rfq: ["send"] },
  // Quotes belong to no project.
  projectOf: async () => null,
  lockShareable: lockQuote,
  // Sharing a draft asks for the quote.
  afterCreate: async (tx, { workspaceId, recordId, userId }) => {
    const requested = await tx
      .update(supplierQuoteTable)
      .set({ status: "requested" })
      .where(
        and(
          eq(supplierQuoteTable.id, recordId),
          eq(supplierQuoteTable.status, "draft"),
        ),
      )
      .returning({ id: supplierQuoteTable.id });
    if (requested.length === 0) return;
    await recordEvent(tx, {
      workspaceId,
      recordType: SUPPLIER_QUOTE_RECORD_TYPE,
      recordId,
      action: "status_changed",
      actorId: userId,
      changes: { status: { from: "draft", to: "requested" } },
    });
  },
  publish: (ref) =>
    publishPurchasingChange({ recordType: SUPPLIER_QUOTE_RECORD_TYPE, ...ref }),
});
