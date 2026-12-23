import { roundDecimal } from "@margaya/apps";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  or,
} from "drizzle-orm";
import db from "../database";
import {
  inventoryDocumentTable,
  projectTable,
  salesInvoiceTable,
  salesOrderLineTable,
  salesOrderTable,
  salesQuoteTable,
  serviceJobTable,
  serviceUnitTable,
  taskTable,
} from "../database/schema";
import { notHiddenProject } from "../project/visibility";
import { itemNumber, lineNames } from "../purchase-order/snapshot";
import { salesLineAmount } from "../sales/money";
import { SALES_ORDER_RECORD_TYPE } from "../sales/types";
import type { InvoiceSnapshot } from "../sales-invoice/snapshot";
import { isOverdue } from "../sales-invoice/status";
import {
  billableQuantity,
  OPEN_STATUSES,
  orderTotals,
} from "../sales-order/status";
import { sentSnapshot } from "../sales-quote/snapshot";
import { workspaceToday } from "../utils/timezone";
import { type PortalScope, portalReads } from "./scope";

// What one customer sees of its own business with us. Every field is named
// here one by one, so a new column never reaches the page by itself. Never
// in it: internal notes, what we wrote about a job, costs, people of ours,
// ids, drafts, anything cancelled; and no price unless the link says so.

const DAY_MS = 24 * 60 * 60 * 1000;
/** Finished orders and jobs stay this long. */
export const RECENT_DAYS = 180;
const MAX_EACH = 100;

const recentSince = () => new Date(Date.now() - RECENT_DAYS * DAY_MS);

export async function portalOrders(scope: PortalScope) {
  if (!scope.sales || !portalReads(scope, "sales_order")) return [];
  const orders = await db
    .select()
    .from(salesOrderTable)
    .where(
      and(
        eq(salesOrderTable.workspaceId, scope.workspaceId),
        eq(salesOrderTable.customerId, scope.customerId),
        or(
          inArray(salesOrderTable.status, [...OPEN_STATUSES]),
          and(
            eq(salesOrderTable.status, "closed"),
            gte(salesOrderTable.closedAt, recentSince()),
          ),
        ),
      ),
    )
    .orderBy(desc(salesOrderTable.confirmedAt), desc(salesOrderTable.id))
    .limit(MAX_EACH);
  if (orders.length === 0) return [];
  const ids = orders.map((order) => order.id);
  const [lines, shipments] = await Promise.all([
    db
      .select()
      .from(salesOrderLineTable)
      .where(inArray(salesOrderLineTable.orderId, ids))
      .orderBy(asc(salesOrderLineTable.position), asc(salesOrderLineTable.id)),
    db
      .select({
        orderId: inventoryDocumentTable.sourceId,
        number: inventoryDocumentTable.number,
        shippedOn: inventoryDocumentTable.postingDate,
        carrier: inventoryDocumentTable.carrier,
        trackingNumber: inventoryDocumentTable.trackingNumber,
      })
      .from(inventoryDocumentTable)
      .where(
        and(
          eq(inventoryDocumentTable.workspaceId, scope.workspaceId),
          eq(inventoryDocumentTable.kind, "shipment"),
          eq(inventoryDocumentTable.status, "posted"),
          eq(inventoryDocumentTable.sourceType, SALES_ORDER_RECORD_TYPE),
          inArray(inventoryDocumentTable.sourceId, ids),
        ),
      )
      .orderBy(desc(inventoryDocumentTable.postedAt)),
  ]);
  const { items, units } = await lineNames(db, lines);
  return orders.map((order) => {
    const own = lines.filter((line) => line.orderId === order.id);
    return {
      number: order.number,
      status: order.status as (typeof OPEN_STATUSES)[number] | "closed",
      customerPo: order.customerPo,
      orderDate: order.orderDate,
      promisedDate: order.promisedDate,
      currency: scope.prices ? order.currency : null,
      total: scope.prices ? orderTotals(order, own).total : null,
      lines: own.map((line) => {
        const item = line.itemId ? items.get(line.itemId) : undefined;
        return {
          kind: line.kind,
          itemNumber: item ? itemNumber(item) : null,
          description: line.description,
          customerPartNumber: line.customerPartNumber,
          unitCode: line.unitId ? (units.get(line.unitId) ?? null) : null,
          quantity: roundDecimal(line.quantity),
          shippedQuantity: roundDecimal(line.shippedQuantity),
          /** Nothing more of it comes, though less was shipped. */
          closedShort: line.closedShortAt !== null,
          promisedDate: line.promisedDate,
          amount: scope.prices
            ? salesLineAmount(
                {
                  quantity: billableQuantity(line),
                  unitPrice: line.unitPrice,
                  discountPercent: line.discountPercent,
                },
                order.currency,
              )
            : null,
        };
      }),
      shipments: shipments
        .filter((shipment) => shipment.orderId === order.id)
        .map(({ number, shippedOn, carrier, trackingNumber }) => ({
          number,
          shippedOn,
          carrier,
          trackingNumber,
        })),
    };
  });
}

/** Quotes waiting for an answer, as they were sent; never the live rows. */
export async function portalQuotes(scope: PortalScope) {
  if (!scope.sales || !portalReads(scope, "sales_quote")) return [];
  const today = await workspaceToday(scope.workspaceId);
  const quotes = await db
    .select({
      sentAt: salesQuoteTable.sentAt,
      snapshot: salesQuoteTable.snapshot,
    })
    .from(salesQuoteTable)
    .where(
      and(
        eq(salesQuoteTable.workspaceId, scope.workspaceId),
        eq(salesQuoteTable.customerId, scope.customerId),
        eq(salesQuoteTable.status, "sent"),
        isNotNull(salesQuoteTable.snapshot),
        or(
          isNull(salesQuoteTable.expiresOn),
          gte(salesQuoteTable.expiresOn, today),
        ),
      ),
    )
    .orderBy(desc(salesQuoteTable.sentAt), desc(salesQuoteTable.id))
    .limit(MAX_EACH);
  return quotes.flatMap((quote) => {
    const said = sentSnapshot(quote);
    if (!said) return [];
    return [
      {
        number: said.number,
        revision: said.revision,
        sentAt: quote.sentAt,
        expiresOn: said.expiresOn,
        reference: said.reference,
        currency: scope.prices ? said.currency : null,
        lines: said.lines
          .filter((line) => !line.noQuote)
          .map((line) => ({
            itemNumber: line.itemNumber,
            description: line.description,
            unitCode: line.unitCode,
            quantities: line.breaks.map((entry) => ({
              quantity: entry.quantity,
              amount: scope.prices ? entry.amount : null,
            })),
          })),
      },
    ];
  });
}

export async function portalJobs(scope: PortalScope) {
  if (!scope.service || !portalReads(scope, "service_job")) return [];
  const jobs = await db
    .select({
      number: serviceJobTable.number,
      status: serviceJobTable.status,
      customerReference: serviceJobTable.customerReference,
      // The one text of a job written for the customer.
      message: serviceJobTable.customerMessage,
      estimateStatus: serviceJobTable.estimateStatus,
      createdAt: serviceJobTable.createdAt,
      completedAt: serviceJobTable.completedAt,
      unitName: serviceUnitTable.name,
      serialNumber: serviceUnitTable.serialNumber,
    })
    .from(serviceJobTable)
    .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(serviceUnitTable, eq(serviceUnitTable.id, serviceJobTable.unitId))
    .where(
      and(
        eq(serviceJobTable.workspaceId, scope.workspaceId),
        eq(serviceJobTable.customerId, scope.customerId),
        // In the trash, it is as good as gone.
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
        notHiddenProject(projectTable.id, scope.maker?.projectsOut ?? []),
        or(
          inArray(serviceJobTable.status, ["open", "in_progress", "on_hold"]),
          and(
            eq(serviceJobTable.status, "completed"),
            gte(serviceJobTable.completedAt, recentSince()),
          ),
        ),
      ),
    )
    .orderBy(desc(serviceJobTable.createdAt), desc(serviceJobTable.id))
    .limit(MAX_EACH);
  return jobs.map((job) => ({
    number: job.number,
    status: job.status as Exclude<typeof job.status, "cancelled">,
    customerReference: job.customerReference,
    message: job.message,
    estimateWaiting:
      job.estimateStatus === "sent" &&
      job.status !== "completed" &&
      job.status !== "cancelled",
    openedAt: job.createdAt,
    completedAt: job.completedAt,
    unitName: job.unitName,
    serialNumber: job.serialNumber,
  }));
}

/**
 * Invoices sent and not paid yet, overdue ones included, as they were sent.
 * An invoice is nothing but money, so none show unless the link shows prices.
 */
export async function portalInvoices(scope: PortalScope) {
  if (!scope.sales || !scope.prices || !portalReads(scope, "sales_invoice")) {
    return [];
  }
  const [today, invoices] = await Promise.all([
    workspaceToday(scope.workspaceId),
    db
      .select({
        status: salesInvoiceTable.status,
        invoiceDate: salesInvoiceTable.invoiceDate,
        dueDate: salesInvoiceTable.dueDate,
        snapshot: salesInvoiceTable.snapshot,
      })
      .from(salesInvoiceTable)
      .where(
        and(
          eq(salesInvoiceTable.workspaceId, scope.workspaceId),
          eq(salesInvoiceTable.customerId, scope.customerId),
          eq(salesInvoiceTable.status, "sent"),
          isNotNull(salesInvoiceTable.snapshot),
        ),
      )
      .orderBy(asc(salesInvoiceTable.dueDate), asc(salesInvoiceTable.id))
      .limit(MAX_EACH),
  ]);
  return invoices.flatMap((invoice) => {
    const said = invoice.snapshot as unknown as InvoiceSnapshot | null;
    if (!said) return [];
    return [
      {
        number: said.number,
        invoiceDate: invoice.invoiceDate,
        dueDate: invoice.dueDate,
        overdue: isOverdue(invoice, today),
        customerPo: said.customerPo,
        orderNumber: said.orderNumber,
        currency: said.currency,
        total: said.total,
      },
    ];
  });
}
