import type { PurchaseItem } from "@/components/purchasing/purchase-item-picker";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { orNull, readDays } from "@/components/purchasing/supplier-ui";
import type { QuoteLine, QuoteLineInput } from "@/fetchers/sales/quotes";
import { typedDecimal } from "@/lib/typed-decimal";

// What the quote line form holds while someone types, and what it becomes.

export type LineKind = "item" | "other" | "charge";
export type BreakDraft = {
  key: string;
  /** Null: a new quantity. */
  id: string | null;
  quantity: string;
  /** Null until typed: the customer's price list then counts. */
  unitPrice: string | null;
  discount: string;
  leadTime: string;
};
export type LineDraft = {
  kind: LineKind;
  item: PurchaseItem | null;
  description: string;
  partNumber: string;
  unitId: string | null;
  noQuote: boolean;
  reasonId: string | null;
  unitCost: string;
  note: string;
  internalNote: string;
  breaks: BreakDraft[];
};

export const MAX_BREAKS = 8;

let made = 0;
export const newBreak = (quantity = ""): BreakDraft => {
  made += 1;
  return {
    key: `new-${made}`,
    id: null,
    quantity,
    unitPrice: null,
    discount: "",
    leadTime: "",
  };
};

export function quoteLineDraft(
  line: QuoteLine | null,
  canPickItems = true,
): LineDraft {
  const breaks = (line?.breaks ?? []).map(
    (entry): BreakDraft => ({
      key: entry.id,
      id: entry.id,
      quantity: trimZeros(entry.quantity),
      unitPrice:
        entry.priceSource === "manual" && entry.unitPrice !== null
          ? trimZeros(entry.unitPrice)
          : null,
      discount:
        entry.discountPercent && Number(entry.discountPercent) > 0
          ? trimZeros(entry.discountPercent)
          : "",
      leadTime: entry.leadTimeDays === null ? "" : String(entry.leadTimeDays),
    }),
  );
  const kindOf = (saved: QuoteLine): LineKind =>
    saved.kind === "charge" ? "charge" : saved.item ? "item" : "other";
  return {
    kind: line ? kindOf(line) : canPickItems ? "item" : "other",
    item: line?.item
      ? {
          id: line.item.id,
          number: line.item.number,
          revision: "",
          name: line.item.name,
          unit: { id: "", code: line.item.unitCode } as PurchaseItem["unit"],
        }
      : null,
    description: line?.description ?? "",
    partNumber: line?.customerPartNumber ?? "",
    unitId: line?.unitId ?? null,
    noQuote: line?.noQuote ?? false,
    reasonId: line?.noQuoteReason?.id ?? null,
    unitCost: trimZeros(line?.unitCost ?? null),
    note: line?.note ?? "",
    internalNote: line?.internalNote ?? "",
    breaks: breaks.length > 0 ? breaks : [newBreak("1")],
  };
}

/**
 * The line as the API takes it. A price nobody typed is sent as null, so the
 * API reads the price list for the final quantity. Amounts the reader can't
 * see are left out and stay as they are; a cost or part number nobody touched
 * is left out too, so another item brings its own.
 */
export function quoteLineInput(
  draft: LineDraft,
  before: LineDraft,
  sees: { prices: boolean; costs: boolean },
): QuoteLineInput {
  const charge = draft.kind === "charge";
  const noQuote = !charge && draft.noQuote;
  const changed = (key: "partNumber" | "unitCost") =>
    draft[key].trim() !== before[key].trim();
  return {
    kind: charge ? "charge" : "item",
    itemId: draft.kind === "item" ? (draft.item?.id ?? null) : null,
    description: orNull(draft.description),
    ...(changed("partNumber")
      ? { customerPartNumber: orNull(draft.partNumber) }
      : {}),
    ...(draft.kind === "other" ? { unitId: draft.unitId } : {}),
    noQuote,
    noQuoteReasonId: noQuote ? draft.reasonId : null,
    ...(sees.costs && changed("unitCost")
      ? { unitCost: typedDecimal(draft.unitCost) || null }
      : {}),
    note: orNull(draft.note),
    internalNote: orNull(draft.internalNote),
    // A line we don't quote keeps the quantities it had.
    ...(noQuote
      ? {}
      : {
          breaks: (charge ? draft.breaks.slice(0, 1) : draft.breaks).map(
            (entry) => ({
              ...(entry.id ? { id: entry.id } : {}),
              quantity: charge ? "1" : typedDecimal(entry.quantity),
              ...(sees.prices
                ? {
                    unitPrice: entry.unitPrice?.trim()
                      ? typedDecimal(entry.unitPrice)
                      : null,
                    discountPercent: typedDecimal(entry.discount) || "0",
                  }
                : {}),
              leadTimeDays: readDays(entry.leadTime) ?? null,
            }),
          ),
        }),
  };
}
