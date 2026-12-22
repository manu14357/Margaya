import { compareDecimal } from "@margaya/apps";
import type { DocumentReadingKind } from "../database/schema";
import { codeKey } from "./similar";

// What a reviewed document becomes: the request the app's own form would
// send. Nothing is written here; service.ts sends it through the API's
// normal route, which checks rights, apps and values like any other write.

export type DraftLine = {
  itemId: string | null;
  orderLineId: string | null;
  values: Record<string, string | null>;
};
export type Draft = {
  partyId: string | null;
  partyName: string | null;
  orderId: string | null;
  siteId: string | null;
  values: Record<string, string | null>;
  /** For our eyes only, never printed. */
  notes: string | null;
  lines: DraftLine[];
};
export type DraftLookups = {
  /** The unit a printed one names, by its key; null when it names none. */
  unitId: (printed: string | null) => string | null;
  /** The tax code with this rate, when there is just one. */
  taxCodeId: (percent: string | null) => string | null;
  /** Whether this many of the item can carry one supplier lot number. */
  inLots: (itemId: string, quantity: string) => boolean;
};
export type DraftRequest = { path: string; body: Record<string, unknown> };

/** Leaves out what is empty, so the form's own defaults apply. */
const filled = (entries: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(entries).filter(
      ([, value]) => value !== null && value !== undefined && value !== "",
    ),
  );

const nameOfLine = ({ values }: DraftLine) =>
  [
    values.description ?? values.part_number,
    values.revision ? `Rev ${values.revision}` : null,
  ]
    .filter(Boolean)
    .join(", ") || null;

export type LineGroup = { first: DraftLine; lines: DraftLine[] };

/**
 * Rows that offer or ask for the same thing in other quantities become one
 * line with several quantities. The same quantity twice stays two lines.
 */
export function groupQuantities(lines: readonly DraftLine[]): LineGroup[] {
  const groups: (LineGroup & { key: string })[] = [];
  for (const line of lines) {
    const { values } = line;
    const key = JSON.stringify([
      line.itemId,
      line.orderLineId,
      codeKey(values.part_number),
      codeKey(values.description),
      codeKey(values.revision),
      codeKey(values.unit),
      codeKey(values.note),
    ]);
    const quantity = values.quantity ?? "1";
    const group = groups.find(
      (entry) =>
        entry.key === key &&
        entry.lines.every(
          (other) =>
            compareDecimal(other.values.quantity ?? "1", quantity) !== 0,
        ),
    );
    if (group) group.lines.push(line);
    else groups.push({ key, first: line, lines: [line] });
  }
  return groups.map(({ first, lines: rows }) => ({ first, lines: rows }));
}

function billBody(draft: Draft, lookups: DraftLookups) {
  const { values } = draft;
  return filled({
    supplierId: draft.partyId,
    supplierReference: values.reference,
    billDate: values.bill_date,
    dueDate: values.due_date,
    currency: values.currency,
    notes: draft.notes,
    orderIds: draft.orderId ? [draft.orderId] : undefined,
    fromReceipts: false,
    lines: draft.lines.map((line) =>
      filled({
        orderLineId: line.orderLineId,
        description: nameOfLine(line),
        quantity: line.values.quantity ?? "1",
        unitPrice: line.values.unit_price,
        taxCodeId: lookups.taxCodeId(line.values.tax_percent ?? null),
      }),
    ),
  });
}

const offeredPrices = (lines: readonly DraftLine[]) =>
  lines.map(({ values }) => ({
    quantity: values.quantity ?? "1",
    unitPrice: values.unit_price ?? null,
    ...filled({
      setupPrice: values.setup_price,
      leadTimeDays:
        values.lead_time_days && values.unit_price
          ? Number(values.lead_time_days)
          : null,
    }),
  }));

export const supplierQuoteHeader = (draft: Draft) =>
  filled({
    supplierReference: draft.values.reference,
    validUntil: draft.values.valid_until,
    currency: draft.values.currency,
    shippingCost: draft.values.shipping_cost,
    internalNotes: draft.notes,
  });

function supplierQuoteBody(draft: Draft, lookups: DraftLookups) {
  return {
    supplierId: draft.partyId,
    ...supplierQuoteHeader(draft),
    lines: groupQuantities(draft.lines).map(({ first, lines }) => ({
      ...filled({
        itemId: first.itemId,
        description: nameOfLine(first),
        // An item's quantities are in its own unit, which the review shows.
        unitId: first.itemId ? null : lookups.unitId(first.values.unit ?? null),
        supplierPartNumber: first.values.part_number,
      }),
      prices: offeredPrices(lines),
    })),
  };
}

/** The answer to a request: its own lines keep their item and quantities. */
export function requestAnswers(
  draft: Draft,
): { lineId: string; body: Record<string, unknown> }[] {
  const byLine = new Map<string, DraftLine[]>();
  for (const line of draft.lines) {
    if (!line.orderLineId) continue;
    const known = byLine.get(line.orderLineId) ?? [];
    byLine.set(line.orderLineId, [...known, line]);
  }
  return [...byLine].map(([lineId, lines]) => ({
    lineId,
    body: {
      ...filled({ supplierPartNumber: lines[0]?.values.part_number }),
      prices: offeredPrices(lines),
    },
  }));
}

function salesQuoteBody(draft: Draft, lookups: DraftLookups) {
  return {
    customerId: draft.partyId,
    ...filled({
      reference: draft.values.reference,
      internalNotes: draft.notes,
    }),
    lines: groupQuantities(draft.lines).map(({ first, lines }) =>
      filled({
        itemId: first.itemId,
        description: nameOfLine(first),
        customerPartNumber: first.values.part_number,
        unitId: first.itemId ? null : lookups.unitId(first.values.unit ?? null),
        note: first.values.note,
        breaks: lines.map(({ values }) => ({
          quantity: values.quantity ?? "1",
        })),
      }),
    ),
  };
}

function salesOrderBody(draft: Draft, lookups: DraftLookups) {
  const { values } = draft;
  return {
    customerId: draft.partyId,
    ...filled({
      customerPo: values.reference,
      orderDate: values.order_date,
      promisedDate: values.promised_date,
      currency: values.currency,
      internalNotes: draft.notes,
    }),
    lines: draft.lines.map((line) =>
      filled({
        itemId: line.itemId,
        description: nameOfLine(line),
        customerPartNumber: line.values.part_number,
        unitId: line.itemId ? null : lookups.unitId(line.values.unit ?? null),
        quantity: line.values.quantity ?? "1",
        unitPrice: line.values.unit_price,
        discountPercent: line.values.discount_percent,
        promisedDate: line.values.promised_date,
      }),
    ),
  };
}

function receiptBody(draft: Draft, lookups: DraftLookups) {
  const { values } = draft;
  return {
    kind: "receipt",
    siteId: draft.siteId,
    ...filled({
      reference: values.reference,
      partnerName: draft.partyName ?? values.party_name,
      carrier: values.carrier,
      trackingNumber: values.tracking_number,
      notes: draft.notes,
    }),
    lines: draft.lines.flatMap((line) => {
      if (!line.itemId) return [];
      const quantity = line.values.quantity ?? "1";
      const lot = line.values.lot_number;
      return [
        {
          itemId: line.itemId,
          quantity,
          // Our own lot number is given when the receipt is posted.
          ...(lot && lookups.inLots(line.itemId, quantity)
            ? { lots: [{ quantity, supplierLot: lot }] }
            : filled({ note: lot })),
        },
      ];
    }),
  };
}

/** The create request of a new record; null for kinds that make none. */
export function draftRequest(
  kind: DocumentReadingKind,
  workspaceId: string,
  draft: Draft,
  lookups: DraftLookups,
): DraftRequest | null {
  switch (kind) {
    case "supplier_bill":
      return {
        path: `/finance/workspace/${workspaceId}/bills`,
        body: billBody(draft, lookups),
      };
    case "supplier_quote":
      return {
        path: `/purchasing/${workspaceId}/quotes`,
        body: supplierQuoteBody(draft, lookups),
      };
    case "customer_request":
      return {
        path: `/sales/${workspaceId}/quotes`,
        body: salesQuoteBody(draft, lookups),
      };
    case "customer_order":
      return {
        path: `/sales/${workspaceId}/orders`,
        body: salesOrderBody(draft, lookups),
      };
    case "packing_slip":
      return {
        path: `/inventory/${workspaceId}/documents`,
        body: receiptBody(draft, lookups),
      };
    case "certificate":
      return null;
  }
}
