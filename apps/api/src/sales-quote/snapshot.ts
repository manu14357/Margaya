import { roundDecimal } from "@margaya/apps";
import { eq } from "drizzle-orm";
import { loadCustomer, postalAddresses } from "../customer/service";
import {
  customerContactTable,
  type PostalAddress,
  type SalesLineKind,
  userTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { itemNumber, lineNames } from "../purchase-order/snapshot";
import type { QuoteLineRow, QuoteRow } from "./core";
import { breakAmount } from "./money";

// What a quote says, in words and numbers, on the day it is sent. The
// customer's page, the PDF and the order made from it read this, never the
// live rows, so they show what was offered.
//
// It holds prices: never send it to a client as it is. It never holds the
// internal notes, a cost, or why a line isn't quoted.

export type SnapshotBreak = {
  id: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  priceSource: string | null;
  /** Quantity x price less the discount, rounded to the currency. */
  amount: string;
  leadTimeDays: number | null;
};

export type SnapshotLine = {
  id: string;
  kind: SalesLineKind;
  itemId: string | null;
  itemNumber: string | null;
  description: string;
  customerPartNumber: string | null;
  unitId: string | null;
  unitCode: string | null;
  noQuote: boolean;
  note: string | null;
  breaks: SnapshotBreak[];
};

export type QuoteSnapshot = {
  version: 1;
  number: string;
  revision: number;
  /** The day it was sent. */
  quoteDate: string;
  expiresOn: string | null;
  reference: string | null;
  currency: string;
  taxPercent: string;
  terms: string | null;
  customerNotes: string | null;
  customer: { id: string; number: string; name: string };
  contact: { name: string; email: string | null; phone: string | null } | null;
  billTo: PostalAddress | null;
  shipTo: PostalAddress | null;
  owner: { name: string; email: string } | null;
  lines: SnapshotLine[];
};

export async function buildQuoteSnapshot(
  executor: Executor,
  quote: QuoteRow,
  lines: readonly QuoteLineRow[],
  quoteDate: string,
): Promise<QuoteSnapshot> {
  const customer = await loadCustomer(
    executor,
    quote.workspaceId,
    quote.customerId,
  );
  const [contact] = quote.contactId
    ? await executor
        .select({
          name: customerContactTable.name,
          email: customerContactTable.email,
          phone: customerContactTable.phone,
        })
        .from(customerContactTable)
        .where(eq(customerContactTable.id, quote.contactId))
    : [];
  const [owner] = quote.ownerId
    ? await executor
        .select({ name: userTable.name, email: userTable.email })
        .from(userTable)
        .where(eq(userTable.id, quote.ownerId))
    : [];
  const addresses = await postalAddresses(executor, quote.workspaceId, [
    quote.billToId,
    quote.shipToId,
  ]);
  const { items, units } = await lineNames(executor, lines);
  return {
    version: 1,
    number: quote.number,
    revision: quote.revision,
    quoteDate,
    expiresOn: quote.expiresOn,
    reference: quote.reference,
    currency: quote.currency,
    taxPercent: roundDecimal(quote.taxPercent, 3),
    terms: quote.terms,
    customerNotes: quote.customerNotes,
    customer: {
      id: customer.id,
      number: customer.number,
      name: customer.name,
    },
    contact: contact ?? null,
    billTo: (quote.billToId && addresses.get(quote.billToId)) || null,
    shipTo: (quote.shipToId && addresses.get(quote.shipToId)) || null,
    owner: owner ?? null,
    lines: lines.map((line) => {
      const item = line.itemId ? items.get(line.itemId) : undefined;
      return {
        id: line.id,
        kind: line.kind,
        itemId: line.itemId,
        itemNumber: item ? itemNumber(item) : null,
        description: line.description,
        customerPartNumber: line.customerPartNumber,
        unitId: line.unitId,
        unitCode: line.unitId ? (units.get(line.unitId) ?? null) : null,
        noQuote: line.noQuote,
        note: line.note,
        breaks: line.noQuote
          ? []
          : line.breaks.map((entry) => ({
              id: entry.id,
              quantity: roundDecimal(entry.quantity),
              unitPrice: roundDecimal(entry.unitPrice),
              discountPercent: roundDecimal(entry.discountPercent, 3),
              priceSource: entry.priceSource,
              amount: breakAmount(entry, quote.currency),
              leadTimeDays: entry.leadTimeDays,
            })),
      };
    }),
  };
}

/** What the customer was sent, or null before that. */
export function sentSnapshot(
  quote: Pick<QuoteRow, "snapshot">,
): QuoteSnapshot | null {
  return quote.snapshot as unknown as QuoteSnapshot | null;
}

export function postalLines(address: PostalAddress | null): string[] {
  if (!address) return [];
  return [
    address.name,
    address.line1,
    address.line2,
    [address.postalCode, address.city, address.region]
      .filter(Boolean)
      .join(" "),
    address.country,
  ].filter((line): line is string => Boolean(line));
}
