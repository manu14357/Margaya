import { roundDecimal } from "@margaya/apps";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import db from "../database";
import {
  customerTable,
  itemTable,
  salesQuoteLineTable,
  salesQuoteTable,
  salesReasonTable,
} from "../database/schema";
import { itemNumber, lineNames } from "../purchase-order/snapshot";
import {
  loadLinesOf,
  loadQuote,
  loadQuoteLines,
  type QuoteLineRow,
} from "../sales-quote/core";
import type { QuoteReader } from "../sales-quote/queries";
import { effectiveStatus } from "../sales-quote/status";
import { workspaceToday } from "../utils/timezone";

// Earlier quotes that look like this one, found by code: the same item (in
// any revision), the same customer part number, or the same words in a
// line. The same customer lifts a match but is never one by itself.

const RECENT = 300;
const SAME_ITEM = 200;
const MAX_RESULTS = 5;
const MAX_SHOWN_LINES = 3;
/** Shared words, of all words of the shorter text, that make a match. */
const ALIKE = 0.5;

/** Words worth comparing: "Bracket, 40x20 (steel)" → bracket, 40x20, steel. */
export function wordsOf(text: string | null | undefined): Set<string> {
  return new Set(
    (text ?? "")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 2),
  );
}

/** How alike two texts are, 0 to 1, by the shorter one's words. */
export function alike(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  const size = Math.min(a.size, b.size);
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  // One shared word ("steel plate", "steel frame") says little, unless it is
  // all there is.
  return shared >= Math.min(size, 2) && size > 0
    ? shared / Math.max(size, 2)
    : 0;
}

export type ComparedLine = {
  kind: string;
  itemNumber: string | null;
  customerPartNumber: string | null;
  description: string;
};

export type LineMatch = "item" | "part_number" | "words";

const same = (a: string | null, b: string | null) =>
  a !== null && b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Why two lines are about the same kind of work, and how surely (0 to 1). */
export function matchLines(
  a: ComparedLine,
  b: ComparedLine,
): { by: LineMatch; weight: number } | null {
  if (a.kind === "charge" || b.kind === "charge") return null;
  if (same(a.itemNumber, b.itemNumber)) return { by: "item", weight: 1 };
  if (same(a.customerPartNumber, b.customerPartNumber)) {
    return { by: "part_number", weight: 0.9 };
  }
  const score = alike(wordsOf(a.description), wordsOf(b.description));
  return score >= ALIKE ? { by: "words", weight: score * 0.6 } : null;
}

const PAST = [
  "sent",
  "accepted",
  "partly_accepted",
  "lost",
  "expired",
] as const;

export async function similarQuotes(reader: QuoteReader, quoteId: string) {
  const { workspaceId } = reader;
  const quote = await loadQuote(db, workspaceId, quoteId);
  const [own, today] = await Promise.all([
    loadQuoteLines(db, quote.id),
    workspaceToday(workspaceId),
  ]);
  const { items: ownItems } = await lineNames(db, own);
  const numbers = [
    ...new Set([...ownItems.values()].map((item) => item.number)),
  ];
  const past = and(
    eq(salesQuoteTable.workspaceId, workspaceId),
    inArray(salesQuoteTable.status, [...PAST]),
    // Another revision of the same quote is not another quote.
    ne(salesQuoteTable.number, quote.number),
  );
  const newest = desc(salesQuoteTable.createdAt);
  const [recent, sameItem] = await Promise.all([
    db
      .select({ id: salesQuoteTable.id })
      .from(salesQuoteTable)
      .where(past)
      .orderBy(newest)
      .limit(RECENT),
    numbers.length > 0
      ? db
          .selectDistinct({
            id: salesQuoteTable.id,
            createdAt: salesQuoteTable.createdAt,
          })
          .from(salesQuoteTable)
          .innerJoin(
            salesQuoteLineTable,
            eq(salesQuoteLineTable.quoteId, salesQuoteTable.id),
          )
          .innerJoin(itemTable, eq(itemTable.id, salesQuoteLineTable.itemId))
          .where(and(past, inArray(itemTable.number, numbers)))
          .orderBy(newest)
          .limit(SAME_ITEM)
      : [],
  ]);
  const ids = [...new Set([...recent, ...sameItem].map(({ id }) => id))];
  if (ids.length === 0 || own.length === 0) return { quotes: [] };
  const linesOf = await loadLinesOf(db, ids);
  const every = [...linesOf.values()].flat();
  const { items, units } = await lineNames(db, every);
  const compared = (
    line: QuoteLineRow,
    names: ReadonlyMap<string, { number: string }>,
  ): ComparedLine => ({
    kind: line.kind,
    itemNumber: (line.itemId && names.get(line.itemId)?.number) || null,
    customerPartNumber: line.customerPartNumber,
    description: line.description,
  });
  const wanted = own.map((line) => compared(line, ownItems));

  const matched = ids.flatMap((id) => {
    const found = (linesOf.get(id) ?? []).flatMap((line) => {
      const other = compared(line, items);
      const best = wanted
        .flatMap((one) => matchLines(one, other) ?? [])
        .sort((a, b) => b.weight - a.weight)[0];
      return best ? [{ line, ...best }] : [];
    });
    if (found.length === 0) return [];
    found.sort((a, b) => b.weight - a.weight);
    return [{ id, found }];
  });
  if (matched.length === 0) return { quotes: [] };
  const heads = await db
    .select({
      quote: salesQuoteTable,
      customer: { id: customerTable.id, name: customerTable.name },
      lostReason: salesReasonTable.name,
    })
    .from(salesQuoteTable)
    .innerJoin(customerTable, eq(customerTable.id, salesQuoteTable.customerId))
    .leftJoin(
      salesReasonTable,
      eq(salesReasonTable.id, salesQuoteTable.lostReasonId),
    )
    .where(
      inArray(
        salesQuoteTable.id,
        matched.map(({ id }) => id),
      ),
    );
  const headOf = new Map(heads.map((head) => [head.quote.id, head]));
  const ranked = matched
    .flatMap(({ id, found }) => {
      const head = headOf.get(id);
      if (!head) return [];
      const sameCustomer = head.customer.id === quote.customerId;
      const score =
        found.reduce((sum, { weight }) => sum + weight, 0) /
          Math.max(own.length, 1) +
        (sameCustomer ? 0.3 : 0);
      return [{ head, found, sameCustomer, score }];
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        +b.head.quote.createdAt - +a.head.quote.createdAt ||
        b.head.quote.revision - a.head.quote.revision,
    );
  // The best revision of each quote speaks for it.
  const seen = new Set<string>();
  const quotes = ranked.filter(({ head }) => {
    if (seen.has(head.quote.number)) return false;
    seen.add(head.quote.number);
    return true;
  });
  return {
    quotes: quotes
      .slice(0, MAX_RESULTS)
      .map(({ head, found, sameCustomer }) => ({
        id: head.quote.id,
        number: head.quote.number,
        revision: head.quote.revision,
        status: effectiveStatus(head.quote, today),
        customer: head.customer,
        sameCustomer,
        currency: head.quote.currency,
        createdAt: head.quote.createdAt,
        lostReason: head.lostReason,
        moreLines: Math.max(found.length - MAX_SHOWN_LINES, 0),
        lines: found.slice(0, MAX_SHOWN_LINES).map(({ line, by }) => {
          const item = line.itemId ? items.get(line.itemId) : undefined;
          return {
            id: line.id,
            by,
            item: item
              ? { id: item.id, number: itemNumber(item), name: item.name }
              : null,
            description: line.description,
            unitCode:
              (line.unitId && units.get(line.unitId)) || item?.unitCode || null,
            breaks: line.breaks.map((entry) => ({
              quantity: roundDecimal(entry.quantity),
              unitPrice:
                reader.prices && entry.priceSource !== null
                  ? roundDecimal(entry.unitPrice)
                  : null,
              leadTimeDays: entry.leadTimeDays,
              accepted: line.acceptedBreakId === entry.id,
            })),
          };
        }),
      })),
  };
}
