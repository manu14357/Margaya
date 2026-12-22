import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { linkConfiguration } from "../configurator/uses";
import {
  assertCustomerParts,
  customerProblems,
  loadCustomer,
} from "../customer/service";
import {
  customerContactTable,
  customerSiteTable,
  type Incoterm,
  type SalesFulfilment,
  type SalesLineKind,
  salesOrderLineTable,
  salesOrderTable,
  salesQuoteTable,
  siteTable,
} from "../database/schema";
import { documentExchangeRate } from "../finance/sales-tax";
import type { Executor } from "../inventory/catalog";
import { overQuantityProblem } from "../inventory-document/tolerance";
import { takeNextNumber } from "../sales/platform";
import { salesSettings } from "../sales/settings";
import { SALES_EVENTS, SALES_ORDER_RECORD_TYPE } from "../sales/types";
import {
  acknowledgementChanges,
  assertPreflight,
  type PostingContext,
  type PostingProblem,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { tellOrder } from "./action";
import {
  announceOrder,
  lockOrderRow,
  type OrderLineRow,
  type OrderRow,
  orderHistory,
} from "./core";
import {
  bad,
  checkedPercent,
  type OrderLineInput,
  prepareLines,
} from "./lines";
import { billableQuantity, isOpenStatus } from "./status";
import { MAX_LINES, ORDER_LINE_TARGET, ORDER_NOT_FOUND } from "./types";

// Sales orders as the other folders use them. The only writer of an order's
// status and of a line's shipped and invoiced quantities.
//
// Lock order: the quote, then the order, then its lines in id order, then
// stock, then the invoice.

export type SalesOrderRow = OrderRow;
export type SalesOrderLineRow = OrderLineRow;

// What a line still ships, bills and is worth: one place for every screen.
export {
  billableQuantity,
  isLineShipped,
  orderTotals,
  quantityToInvoice,
  quantityToShip,
} from "./status";

export type NewSalesOrderLine = {
  kind: SalesLineKind;
  itemId?: string | null;
  description: string;
  customerPartNumber?: string | null;
  unitId?: string | null;
  quantity: string;
  unitPrice: string;
  discountPercent?: string;
  priceSource?: string | null;
  // The quote's pricing rule and trace.
  pricingRuleId?: string | null;
  priceTrace?: string | null;
  promisedDate?: string | null;
  fulfilment?: SalesFulfilment;
  quoteLineId?: string | null;
  note?: string | null;
  // The quote line's tax code and the rate it kept.
  taxCodeId?: string | null;
  taxRate?: string | null;
  // The chosen options its source line carries.
  configurationId?: string | null;
};

export type CreateOrderInput = {
  workspaceId: string;
  userId: string | null;
  customerId: string;
  /** Left out: the customer's primary contact and default addresses. */
  contactId?: string | null;
  shipToId?: string | null;
  billToId?: string | null;
  customerPo?: string | null;
  quoteId?: string | null;
  ownerId?: string | null;
  /** Left out: the customer's. */
  currency?: string;
  /** The quote's kept rate; left out: today's rate. */
  exchangeRate?: string | null;
  taxPercent?: string;
  orderDate?: string | null;
  promisedDate?: string | null;
  /** Left out: the workspace's only site. */
  siteId?: string | null;
  terms?: string | null;
  /** Left out: the customer's. */
  shippingMethod?: string | null;
  incoterm?: Incoterm | null;
  carrier?: string | null;
  customerNotes?: string | null;
  internalNotes?: string | null;
  lines: readonly OrderLineInput[];
};

/** Creates a draft. A quote has one live order: 409 with a second one. */
export async function createSalesOrder(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string | null;
    customerId: string;
    contactId?: string | null;
    shipToId?: string | null;
    billToId?: string | null;
    customerPo?: string | null;
    quoteId?: string | null;
    ownerId?: string | null;
    currency: string;
    exchangeRate?: string | null;
    taxPercent?: string;
    promisedDate?: string | null;
    terms?: string | null;
    customerNotes?: string | null;
    lines: readonly NewSalesOrderLine[];
  },
): Promise<{ id: string; number: string }> {
  return createOrder(context, input);
}

/** The quote, locked, with no other live order made from it. */
export async function claimQuote(
  context: PostingContext,
  input: { workspaceId: string; quoteId: string; exceptOrderId?: string },
): Promise<void> {
  const { tx } = context;
  const [quote] = await tx
    .select({ id: salesQuoteTable.id })
    .from(salesQuoteTable)
    .where(
      and(
        eq(salesQuoteTable.id, input.quoteId),
        eq(salesQuoteTable.workspaceId, input.workspaceId),
      ),
    )
    .for("update");
  if (!quote) throw new HTTPException(404, { message: "Quote not found" });
  const [other] = await tx
    .select({ number: salesOrderTable.number })
    .from(salesOrderTable)
    .where(
      and(
        eq(salesOrderTable.quoteId, input.quoteId),
        ne(salesOrderTable.status, "cancelled"),
        input.exceptOrderId
          ? ne(salesOrderTable.id, input.exceptOrderId)
          : undefined,
      ),
    )
    .limit(1);
  if (other) {
    throw new HTTPException(409, {
      message: `This quote has an order already: ${other.number}`,
    });
  }
}

/** A live site of the workspace, or 400. */
export async function assertOrderSite(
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
  if (!site) bad("siteId: site not found");
  if (site.archivedAt) bad("siteId: this site is archived");
}

/** The workspace's only live site; null when it has none or several. */
async function onlySite(executor: Executor, workspaceId: string) {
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

/** The contact and addresses a customer's new documents start with. */
export async function customerDefaults(executor: Executor, customerId: string) {
  const [contact] = await executor
    .select({ id: customerContactTable.id })
    .from(customerContactTable)
    .where(
      and(
        eq(customerContactTable.customerId, customerId),
        eq(customerContactTable.isPrimary, true),
      ),
    )
    .limit(1);
  const sites = await executor
    .select({
      id: customerSiteTable.id,
      isShipTo: customerSiteTable.isShipTo,
      isBillTo: customerSiteTable.isBillTo,
    })
    .from(customerSiteTable)
    .where(eq(customerSiteTable.customerId, customerId));
  return {
    contactId: contact?.id ?? null,
    shipToId: sites.find((site) => site.isShipTo)?.id ?? null,
    billToId: sites.find((site) => site.isBillTo)?.id ?? null,
  };
}

const text = (value: string | null | undefined) => value?.trim() || null;

/** createSalesOrder with the fields only this folder's own form sets. */
export async function createOrder(
  context: PostingContext,
  input: CreateOrderInput,
): Promise<{ id: string; number: string }> {
  const { tx } = context;
  const { workspaceId, userId } = input;
  if (input.lines.length > MAX_LINES) {
    bad(`An order has at most ${MAX_LINES} lines`);
  }
  if (input.quoteId) {
    await claimQuote(context, { workspaceId, quoteId: input.quoteId });
  }
  const customer = await loadCustomer(tx, workspaceId, input.customerId);
  // On hold may be drafted for; the order page says so.
  assertPreflight(
    customerProblems(customer, "draft").filter(
      (problem) => problem.severity === "block",
    ),
  );
  await assertCustomerParts(tx, customer, input);
  if (input.siteId) await assertOrderSite(tx, workspaceId, input.siteId);
  const defaults = await customerDefaults(tx, customer.id);
  const settings = await salesSettings(tx, workspaceId);
  const currency = (input.currency ?? customer.currency).toUpperCase();
  const onDate = await workspaceToday(workspaceId, tx);
  const lines = await prepareLines(
    tx,
    { workspaceId, customer, currency, onDate },
    input.lines,
  );
  // A quote's rate is carried; otherwise today's.
  const exchangeRate =
    input.exchangeRate !== undefined
      ? input.exchangeRate
      : await documentExchangeRate(tx, workspaceId, currency, onDate);
  const number = await takeNextNumber(tx, {
    workspaceId,
    sequenceKey: SALES_ORDER_RECORD_TYPE,
  });
  const [order] = await tx
    .insert(salesOrderTable)
    .values({
      workspaceId,
      number,
      customerId: customer.id,
      contactId:
        input.contactId === undefined ? defaults.contactId : input.contactId,
      shipToId:
        input.shipToId === undefined ? defaults.shipToId : input.shipToId,
      billToId:
        input.billToId === undefined ? defaults.billToId : input.billToId,
      customerPo: text(input.customerPo),
      quoteId: input.quoteId ?? null,
      ownerId: input.ownerId ?? userId,
      currency,
      exchangeRate,
      taxPercent: checkedPercent(
        input.taxPercent ?? customer.taxPercent,
        "taxPercent",
      ),
      orderDate: input.orderDate ?? null,
      promisedDate: input.promisedDate ?? null,
      siteId:
        input.siteId === undefined
          ? await onlySite(tx, workspaceId)
          : input.siteId,
      terms:
        input.terms === undefined
          ? [customer.paymentTerms, settings.orderTerms]
              .filter(Boolean)
              .join("\n") || null
          : text(input.terms),
      shippingMethod:
        input.shippingMethod === undefined
          ? customer.shippingMethod
          : text(input.shippingMethod),
      incoterm:
        input.incoterm === undefined ? customer.incoterm : input.incoterm,
      carrier:
        input.carrier === undefined ? customer.carrier : text(input.carrier),
      customerNotes: text(input.customerNotes),
      internalNotes: text(input.internalNotes),
      createdBy: userId,
      updatedBy: userId,
    })
    .returning();
  if (!order) throw new Error("The sales order was not saved");
  if (lines.length > 0) {
    const saved = await tx
      .insert(salesOrderLineTable)
      .values(
        lines.map((line, position) => ({
          ...line,
          workspaceId,
          orderId: order.id,
          position,
        })),
      )
      .returning({
        id: salesOrderLineTable.id,
        position: salesOrderLineTable.position,
      });
    // The line keeps the options chosen on its quote or first order.
    for (const row of saved) {
      const configurationId = input.lines[row.position]?.configurationId;
      if (!configurationId) continue;
      await linkConfiguration(tx, {
        workspaceId,
        configurationId,
        recordType: "sales_order_line",
        recordId: row.id,
        userId,
      });
    }
  }
  const ref = { id: order.id, workspaceId };
  await orderHistory(tx, ref, "created", userId, {
    customer: customer.name,
    lines: lines.length,
  });
  announceOrder(context, ref);
  tellOrder(context, SALES_EVENTS.orderCreated, order, userId);
  return { id: order.id, number };
}

/** The order, locked until the commit; 404 outside the workspace. */
export async function lockSalesOrder(
  context: PostingContext,
  workspaceId: string,
  orderId: string,
): Promise<SalesOrderRow> {
  const order = await lockOrderRow(context.tx, workspaceId, orderId);
  if (!order) throw new HTTPException(404, { message: ORDER_NOT_FOUND });
  return order;
}

/**
 * Adds to (or, with a negative quantity, takes back from) what is invoiced,
 * in the transaction of the invoice. The caller holds the order's lock and has
 * added several invoice lines of one order line together. Checks the
 * over-invoice setting. Taking back works whatever became of the order.
 */
export async function addInvoiced(
  context: PostingContext,
  input: {
    order: SalesOrderRow;
    userId: string | null;
    lines: readonly { orderLineId: string; quantity: string }[];
    acknowledgedWarnings?: readonly string[];
  },
): Promise<void> {
  const { tx } = context;
  const { order, userId } = input;
  // Added up here too, so a line named twice can never count once.
  const adding = new Map<string, string>();
  for (const { orderLineId, quantity } of input.lines) {
    adding.set(
      orderLineId,
      addDecimal(adding.get(orderLineId) ?? "0", quantity),
    );
  }
  if (adding.size === 0) return;
  const lines = await tx
    .select()
    .from(salesOrderLineTable)
    .where(
      and(
        eq(salesOrderLineTable.orderId, order.id),
        inArray(salesOrderLineTable.id, [...adding.keys()]),
      ),
    )
    .orderBy(asc(salesOrderLineTable.id))
    .for("update");
  if (lines.length !== adding.size) {
    bad("orderLineId: the line is not on this order");
  }
  const raises = [...adding.values()].some(
    (quantity) => compareDecimal(quantity, "0") > 0,
  );
  if (raises && !isOpenStatus(order.status)) {
    throw new HTTPException(409, {
      message: `The order is ${order.status.replaceAll("_", " ")}, so it can't be invoiced now.`,
    });
  }
  const settings = await salesSettings(tx, order.workspaceId);
  const problems: PostingProblem[] = [];
  for (const line of lines) {
    const quantity = adding.get(line.id) ?? "0";
    if (compareDecimal(quantity, "0") <= 0) continue;
    const problem = overQuantityProblem({
      code: "over_invoice",
      label: line.description,
      ordered: billableQuantity(line),
      alreadyPosted: line.invoicedQuantity,
      quantity,
      tolerancePct: settings.overInvoiceTolerancePct,
      withinTolerance: settings.overInvoiceWithin,
      target: { type: ORDER_LINE_TARGET, id: line.id },
    });
    if (problem) problems.push(problem);
  }
  const { acknowledged } = assertPreflight(
    problems,
    input.acknowledgedWarnings,
  );
  const now = new Date();
  for (const line of lines) {
    const next = addDecimal(line.invoicedQuantity, adding.get(line.id) ?? "0");
    if (compareDecimal(next, "0") < 0) {
      throw new Error(`Order line ${line.id} would be invoiced below zero`);
    }
    await tx
      .update(salesOrderLineTable)
      .set({ invoicedQuantity: next, updatedAt: now })
      .where(eq(salesOrderLineTable.id, line.id));
  }
  if (acknowledged.length > 0) {
    await orderHistory(
      tx,
      order,
      "warnings_acknowledged",
      userId,
      acknowledgementChanges(acknowledged),
    );
  }
  announceOrder(context, order);
}
