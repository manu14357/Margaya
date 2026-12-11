import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  purchaseOrderTable,
  rfqTable,
  type ShareLinkKind,
  supplierContactTable,
  supplierQuoteTable,
} from "../database/schema";
import { requestHiddenProjectIds } from "../project/visibility";
import {
  PURCHASE_ORDER_RECORD_TYPE,
  SUPPLIER_QUOTE_RECORD_TYPE,
} from "../purchasing/types";
import { assertUsableSupplier } from "../rfq/core";
import type { Transaction } from "../utils/posting";

// The records a link can open, who may share them, and when.

type PermissionMap = Record<string, string[]>;

export const SHARED_RECORD_TYPES = [
  SUPPLIER_QUOTE_RECORD_TYPE,
  PURCHASE_ORDER_RECORD_TYPE,
] as const;
export type SharedRecordType = (typeof SHARED_RECORD_TYPES)[number];

export const SHARED_RECORDS: Record<
  SharedRecordType,
  { kind: ShareLinkKind; read: PermissionMap; share: PermissionMap }
> = {
  supplier_quote: {
    kind: "supplier_quote",
    read: { rfq: ["read"] },
    share: { rfq: ["send"] },
  },
  purchase_order: {
    kind: "po_ack",
    read: { purchase_order: ["read"] },
    share: { purchase_order: ["release"] },
  },
};

const notFound = () =>
  new HTTPException(404, { message: "Record not found in this workspace" });

/**
 * The project of an order, for the hint about a change to its links. 404 when
 * the caller can't see that project. Quotes belong to no project.
 */
export async function visibleProjectOf(
  c: Context,
  input: {
    workspaceId: string;
    recordType: SharedRecordType;
    recordId: string;
  },
): Promise<string | null> {
  if (input.recordType !== PURCHASE_ORDER_RECORD_TYPE) return null;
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

/**
 * Locks the record and checks a person outside may be shown it now: 404 for
 * another workspace's record, 422 for one that isn't ready or is finished, or
 * a quote of a supplier not in use.
 */
export async function lockShareableRecord(
  tx: Transaction,
  input: {
    workspaceId: string;
    recordType: SharedRecordType;
    recordId: string;
  },
): Promise<{ contactId: string | null; quoteStatus: string | null }> {
  if (input.recordType === PURCHASE_ORDER_RECORD_TYPE) {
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
    return { contactId: order.contactId, quoteStatus: null };
  }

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
  return { contactId: quote.contactId, quoteStatus: quote.status };
}

/** The name and address of a contact, to note who a link was made for. */
export async function contactOf(tx: Transaction, contactId: string | null) {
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
