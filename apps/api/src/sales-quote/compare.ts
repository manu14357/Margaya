import { compareDecimal } from "@margaya/apps";
import type { QuoteSnapshot, SnapshotBreak, SnapshotLine } from "./snapshot";

// What changed between two quotes: two revisions, or any two. Pure: the
// reads build both sides the same way, and hide the prices afterwards.

export const COMPARED_FIELDS = [
  "customer",
  "contact",
  "billTo",
  "shipTo",
  "reference",
  "expiresOn",
  "currency",
  "taxPercent",
  "terms",
  "customerNotes",
] as const;
export type ComparedField = (typeof COMPARED_FIELDS)[number];
export const COMPARED_LINE_FIELDS = [
  "description",
  "customerPartNumber",
  "unitCode",
  "noQuote",
  "note",
] as const;
export type ComparedLineField = (typeof COMPARED_LINE_FIELDS)[number];

type Change<Field> = {
  field: Field;
  before: string | null;
  after: string | null;
};
export type ComparedBreak = {
  quantity: string;
  before: Omit<SnapshotBreak, "id" | "quantity" | "priceSource"> | null;
  after: Omit<SnapshotBreak, "id" | "quantity" | "priceSource"> | null;
};
export type ComparedLine = {
  change: "added" | "removed" | "changed";
  itemNumber: string | null;
  description: string;
  fields: Change<ComparedLineField>[];
  breaks: ComparedBreak[];
};

const addressText = (address: QuoteSnapshot["billTo"]) =>
  address
    ? [
        address.name,
        address.line1,
        address.line2,
        address.postalCode,
        address.city,
        address.region,
        address.country,
      ]
        .filter(Boolean)
        .join(", ")
    : null;

const headerOf = (
  quote: QuoteSnapshot,
): Record<ComparedField, string | null> => ({
  customer: quote.customer.name,
  contact: quote.contact?.name ?? null,
  billTo: addressText(quote.billTo),
  shipTo: addressText(quote.shipTo),
  reference: quote.reference,
  expiresOn: quote.expiresOn,
  currency: quote.currency,
  taxPercent: quote.taxPercent,
  terms: quote.terms,
  customerNotes: quote.customerNotes,
});

const lineText = (line: SnapshotLine) => ({
  description: line.description,
  customerPartNumber: line.customerPartNumber,
  unitCode: line.unitCode,
  noQuote: line.noQuote ? "yes" : null,
  note: line.note,
});

function offer({
  id: _id,
  quantity: _q,
  priceSource: _s,
  ...rest
}: SnapshotBreak) {
  return rest;
}

function changedBreaks(
  before: readonly SnapshotBreak[],
  after: readonly SnapshotBreak[],
): ComparedBreak[] {
  const quantities = [
    ...new Set([...before, ...after].map((entry) => entry.quantity)),
  ].sort((a, b) => compareDecimal(a, b));
  return quantities.flatMap((quantity) => {
    const was = before.find((entry) => entry.quantity === quantity);
    const is = after.find((entry) => entry.quantity === quantity);
    if (
      was &&
      is &&
      compareDecimal(was.unitPrice, is.unitPrice) === 0 &&
      compareDecimal(was.discountPercent, is.discountPercent) === 0 &&
      was.leadTimeDays === is.leadTimeDays
    ) {
      return [];
    }
    return [
      {
        quantity,
        before: was ? offer(was) : null,
        after: is ? offer(is) : null,
      },
    ];
  });
}

/**
 * Pairs lines by item, else by text; several lines of one item pair in
 * order. What finds no partner was added or removed.
 */
function pairLines(
  before: readonly SnapshotLine[],
  after: readonly SnapshotLine[],
): [SnapshotLine | null, SnapshotLine | null][] {
  const key = (line: SnapshotLine) =>
    line.itemId ?? `${line.kind}:${line.description.trim().toLowerCase()}`;
  const left = [...before];
  const pairs = after.map((line): [SnapshotLine | null, SnapshotLine] => {
    const index = left.findIndex((entry) => key(entry) === key(line));
    const [match] = index < 0 ? [] : left.splice(index, 1);
    return [match ?? null, line];
  });
  return [...pairs, ...left.map((line): [SnapshotLine, null] => [line, null])];
}

export function compareQuotes(before: QuoteSnapshot, after: QuoteSnapshot) {
  const was = headerOf(before);
  const is = headerOf(after);
  const lines = pairLines(before.lines, after.lines);
  const changes = lines.flatMap(([old, now]): ComparedLine[] => {
    const line = now ?? old;
    if (!line) return [];
    const about = {
      itemNumber: line.itemNumber,
      description: line.description,
    };
    if (!old || !now) {
      return [
        {
          ...about,
          change: now ? "added" : "removed",
          fields: [],
          breaks: changedBreaks(old?.breaks ?? [], now?.breaks ?? []),
        },
      ];
    }
    const a = lineText(old);
    const b = lineText(now);
    const fields = COMPARED_LINE_FIELDS.flatMap((field) =>
      a[field] === b[field]
        ? []
        : [{ field, before: a[field], after: b[field] }],
    );
    const breaks = changedBreaks(old.breaks, now.breaks);
    return fields.length + breaks.length === 0
      ? []
      : [{ ...about, change: "changed", fields, breaks }];
  });
  return {
    fields: COMPARED_FIELDS.flatMap((field) =>
      was[field] === is[field]
        ? []
        : [{ field, before: was[field], after: is[field] }],
    ),
    lines: changes,
    sameLines: lines.length - changes.length,
  };
}
