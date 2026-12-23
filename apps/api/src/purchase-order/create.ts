import { and, asc, eq, isNull } from "drizzle-orm";
import {
  type Incoterm,
  purchaseOrderLineTable,
  purchaseOrderTable,
  siteTable,
  supplierContactTable,
  supplierLocationTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { takeNextNumber } from "../purchasing/platform";
import { PURCHASE_ORDER_RECORD_TYPE } from "../purchasing/types";
import { linkRecordToTask } from "../record-link/service";
import { loadSupplier, supplierOrderProblems } from "../supplier/lookup";
import { assertPreflight, type PostingContext } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { publishOrderEvent } from "./action";
import { announceOrder, loadPurchasingRules, orderHistory } from "./core";
import { bad, type OrderLineInput, prepareLine } from "./lines";
import { currencyAmount, orderTotals } from "./money";
import { MAX_LINES } from "./types";

// Creating a purchase order: from the order form, a supplier quote, a
// purchase request, a copy or an MCP draft. Always a draft; nothing is sent
// and nothing is promised until it is released.

export type CreatePurchaseOrderInput = {
  workspaceId: string;
  userId: string;
  supplierId: string;
  /** The supplier's default contact and address when left out. */
  contactId?: string | null;
  locationId?: string | null;
  /** ISO 4217; the supplier's own when left out. */
  currency?: string;
  orderDate?: string | null;
  requiredDate?: string | null;
  supplierReference?: string | null;
  shipToSiteId?: string | null;
  shipToText?: string | null;
  paymentTerms?: string | null;
  /** The supplier's when left out. */
  shippingMethod?: string | null;
  incoterm?: Incoterm | null;
  carrier?: string | null;
  internalNotes?: string | null;
  supplierNotes?: string | null;
  shippingCost?: string;
  taxAmount?: string;
  /** The caller checked the person may see this project. */
  projectId?: string | null;
  supplierQuoteId?: string | null;
  /** The purchase request it answers; linked to the order. */
  taskId?: string | null;
  lines: readonly OrderLineInput[];
};

/** A contact or address that belongs to the supplier, else its default. */
async function supplierPart(
  executor: Executor,
  table: typeof supplierContactTable | typeof supplierLocationTable,
  supplierId: string,
  id: string | null | undefined,
  field: string,
): Promise<string | null> {
  if (id === null) return null;
  const [row] = await executor
    .select({ id: table.id })
    .from(table)
    .where(
      and(
        eq(table.supplierId, supplierId),
        id ? eq(table.id, id) : eq(table.isDefault, true),
      ),
    )
    .limit(1);
  if (id && !row) bad(`${field}: not one of this supplier's`);
  return row?.id ?? null;
}

export const supplierContactId = (
  executor: Executor,
  supplierId: string,
  id: string | null | undefined,
) => supplierPart(executor, supplierContactTable, supplierId, id, "contactId");

export const supplierLocationId = (
  executor: Executor,
  supplierId: string,
  id: string | null | undefined,
) =>
  supplierPart(executor, supplierLocationTable, supplierId, id, "locationId");

/** A live site of the workspace, or 400. */
export async function assertShipToSite(
  executor: Executor,
  workspaceId: string,
  siteId: string,
): Promise<void> {
  const [site] = await executor
    .select({ archivedAt: siteTable.archivedAt })
    .from(siteTable)
    .where(
      and(eq(siteTable.id, siteId), eq(siteTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!site) bad("shipToSiteId: site not found");
  if (site.archivedAt) bad("shipToSiteId: this site is archived");
}

/** The workspace's only live site; null when it has none or several. */
async function onlySite(
  executor: Executor,
  workspaceId: string,
): Promise<string | null> {
  const sites = await executor
    .select({ id: siteTable.id })
    .from(siteTable)
    .where(
      and(eq(siteTable.workspaceId, workspaceId), isNull(siteTable.archivedAt)),
    )
    .orderBy(asc(siteTable.createdAt))
    .limit(2);
  return sites.length === 1 ? (sites[0]?.id ?? null) : null;
}

/**
 * Writes a draft order with its lines, in the caller's transaction. The
 * caller has checked purchase_order:create. An inactive or rejected supplier
 * answers 422; a supplier still waiting for approval may be drafted for.
 */
export async function createPurchaseOrder(
  context: PostingContext,
  input: CreatePurchaseOrderInput,
): Promise<{ id: string; number: string }> {
  const { tx } = context;
  const { workspaceId, userId } = input;
  if (input.lines.length > MAX_LINES) {
    bad(`An order has at most ${MAX_LINES} lines`);
  }
  const supplier = await loadSupplier(tx, workspaceId, input.supplierId);
  assertPreflight(
    (
      await supplierOrderProblems(tx, { workspaceId, supplierId: supplier.id })
    ).filter(
      ({ code }) =>
        code === "supplier_inactive" || code === "supplier_rejected",
    ),
  );
  const currency = (input.currency ?? supplier.currency).toUpperCase();
  const today = await workspaceToday(workspaceId, tx);
  const rules = await loadPurchasingRules(tx, workspaceId);
  const shippingCost = currencyAmount(
    input.shippingCost ?? "0",
    currency,
    "shippingCost",
  );
  const taxAmount = currencyAmount(
    input.taxAmount ?? "0",
    currency,
    "taxAmount",
  );
  if (input.shipToSiteId) {
    await assertShipToSite(tx, workspaceId, input.shipToSiteId);
  }

  const lines = [];
  for (const line of input.lines) {
    lines.push(
      await prepareLine(
        tx,
        { workspaceId, supplierId: supplier.id, currency, date: today },
        line,
      ),
    );
  }
  // Lines with tax codes decide the tax.
  const { total, taxAmount: orderTax } = orderTotals({
    currency,
    lines: lines.map((line) => ({
      ...line,
      receivedQuantity: "0",
      shortClosedAt: null,
    })),
    shippingCost,
    taxAmount,
  });

  const number = await takeNextNumber(tx, {
    workspaceId,
    sequenceKey: PURCHASE_ORDER_RECORD_TYPE,
  });
  const [order] = await tx
    .insert(purchaseOrderTable)
    .values({
      workspaceId,
      number,
      supplierId: supplier.id,
      contactId: await supplierContactId(tx, supplier.id, input.contactId),
      locationId: await supplierLocationId(tx, supplier.id, input.locationId),
      currency,
      orderDate: input.orderDate ?? null,
      requiredDate: input.requiredDate ?? null,
      supplierReference: input.supplierReference?.trim() || null,
      shipToSiteId:
        input.shipToSiteId ??
        (input.shipToText ? null : await onlySite(tx, workspaceId)),
      shipToText: input.shipToText?.trim() || null,
      paymentTerms:
        input.paymentTerms?.trim() ||
        supplier.paymentTerms ||
        rules.defaultTerms ||
        null,
      shippingMethod:
        input.shippingMethod === undefined
          ? supplier.shippingMethod
          : input.shippingMethod?.trim() || null,
      incoterm:
        input.incoterm === undefined ? supplier.incoterm : input.incoterm,
      carrier:
        input.carrier === undefined
          ? supplier.carrier
          : input.carrier?.trim() || null,
      internalNotes: input.internalNotes?.trim() || null,
      supplierNotes: input.supplierNotes?.trim() || null,
      shippingCost,
      taxAmount: orderTax,
      total,
      projectId: input.projectId ?? null,
      supplierQuoteId: input.supplierQuoteId ?? null,
      requestTaskId: input.taskId ?? null,
      buyerId: userId,
      createdBy: userId,
      updatedBy: userId,
    })
    .returning({ id: purchaseOrderTable.id });
  if (!order) throw new Error("The purchase order was not saved");
  if (lines.length > 0) {
    await tx.insert(purchaseOrderLineTable).values(
      lines.map((line, position) => ({
        ...line,
        workspaceId,
        orderId: order.id,
        position,
      })),
    );
  }
  const ref = {
    id: order.id,
    workspaceId,
    projectId: input.projectId ?? null,
  };
  await orderHistory(tx, ref, "created", userId, {
    supplier: supplier.name,
    lines: lines.length,
  });
  if (input.taskId) {
    await linkRecordToTask(tx, {
      workspaceId,
      recordType: PURCHASE_ORDER_RECORD_TYPE,
      recordId: order.id,
      taskId: input.taskId,
      userId,
    });
  }
  announceOrder(context, ref);
  publishOrderEvent(
    context,
    "purchase_order.created",
    { ...ref, number },
    userId,
    { supplierId: supplier.id },
  );
  return { id: order.id, number };
}
