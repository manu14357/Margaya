import { roundDecimal } from "@margaya/apps";
import { eq } from "drizzle-orm";
import { addressLines } from "../company-profile/service";
import { postalAddresses } from "../customer/service";
import {
  customerContactTable,
  customerTable,
  type PostalAddress,
  salesOrderTable,
  serviceJobTable,
} from "../database/schema";
import { withTaxLabels } from "../finance/sales-tax";
import type { Executor } from "../inventory/catalog";
import { itemNumber, lineNames } from "../purchase-order/snapshot";
import {
  type SalesTaxLine,
  salesLineAmount,
  salesTotals,
} from "../sales/money";
import type { InvoiceLineRow, InvoiceRow } from "./core";

// What an invoice says at one moment. Sending stores it, and from then on the
// PDF, the page and the email read it: a renamed item or a moved customer
// never changes an invoice that went out.
//
// It holds prices: never send it to a client as it is.

export type InvoiceSnapshot = {
  version: 1;
  /** Left out in snapshots from before credit notes: an invoice. */
  kind?: "invoice" | "credit_note";
  number: string;
  currency: string;
  invoiceDate: string;
  dueDate: string;
  customer: { name: string; number: string; taxId: string | null };
  contact: { name: string; email: string | null } | null;
  billTo: PostalAddress | null;
  customerPo: string | null;
  orderNumber: string | null;
  jobNumber: string | null;
  terms: string | null;
  customerNotes: string | null;
  taxPercent: string;
  subtotal: string;
  tax: string;
  total: string;
  /** Tax per code; left out in snapshots from before tax codes. */
  taxes?: SalesTaxLine[];
  lines: {
    id: string;
    itemNumber: string | null;
    description: string;
    customerPartNumber: string | null;
    quantity: string;
    unitCode: string | null;
    unitPrice: string;
    discountPercent: string;
    amount: string;
  }[];
};

export async function buildSnapshot(
  executor: Executor,
  invoice: InvoiceRow,
  lines: readonly InvoiceLineRow[],
): Promise<InvoiceSnapshot> {
  const [about] = await executor
    .select({
      customer: {
        name: customerTable.name,
        number: customerTable.number,
        taxId: customerTable.taxId,
      },
      contactName: customerContactTable.name,
      contactEmail: customerContactTable.email,
    })
    .from(customerTable)
    .leftJoin(
      customerContactTable,
      eq(customerContactTable.id, invoice.contactId ?? ""),
    )
    .where(eq(customerTable.id, invoice.customerId));
  if (!about) throw new Error("The invoice's customer is missing");
  const [order] = invoice.orderId
    ? await executor
        .select({ number: salesOrderTable.number })
        .from(salesOrderTable)
        .where(eq(salesOrderTable.id, invoice.orderId))
    : [];
  const [job] = invoice.serviceJobId
    ? await executor
        .select({ number: serviceJobTable.number })
        .from(serviceJobTable)
        .where(eq(serviceJobTable.id, invoice.serviceJobId))
    : [];
  const billTo = invoice.billToId
    ? ((
        await postalAddresses(executor, invoice.workspaceId, [invoice.billToId])
      ).get(invoice.billToId) ?? null)
    : null;
  const { items, units } = await lineNames(executor, lines);
  const totals = salesTotals(
    await withTaxLabels(executor, invoice.workspaceId, lines),
    invoice.taxPercent,
    invoice.currency,
  );
  return {
    version: 1,
    kind: invoice.kind,
    number: invoice.number,
    currency: invoice.currency,
    invoiceDate: invoice.invoiceDate,
    dueDate: invoice.dueDate,
    customer: about.customer,
    contact: about.contactName
      ? { name: about.contactName, email: about.contactEmail }
      : null,
    billTo,
    customerPo: invoice.customerPo,
    orderNumber: order?.number ?? null,
    jobNumber: job?.number ?? null,
    terms: invoice.terms,
    customerNotes: invoice.customerNotes,
    taxPercent: roundDecimal(invoice.taxPercent, 3),
    ...totals,
    lines: lines.map((line) => {
      const item = line.itemId ? items.get(line.itemId) : undefined;
      return {
        id: line.id,
        itemNumber: item ? itemNumber(item) : null,
        description: line.description,
        customerPartNumber: line.customerPartNumber,
        quantity: roundDecimal(line.quantity),
        unitCode: line.unitId ? (units.get(line.unitId) ?? null) : null,
        unitPrice: roundDecimal(line.unitPrice),
        discountPercent: roundDecimal(line.discountPercent, 3),
        amount: salesLineAmount(line, invoice.currency),
      };
    }),
  };
}

/** What was sent; null while it is a draft. */
export function sentSnapshot(
  invoice: Pick<InvoiceRow, "status" | "snapshot">,
): InvoiceSnapshot | null {
  return invoice.status === "draft" || !invoice.snapshot
    ? null
    : (invoice.snapshot as unknown as InvoiceSnapshot);
}

/** An address as printed lines, its name first. */
export function postalLines(address: PostalAddress | null): string[] {
  if (!address) return [];
  return [
    address.name,
    ...addressLines({
      addressLine1: address.line1,
      addressLine2: address.line2,
      city: address.city,
      region: address.region,
      postalCode: address.postalCode,
      country: address.country,
    }),
  ].filter((line): line is string => Boolean(line));
}
