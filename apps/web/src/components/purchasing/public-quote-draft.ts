import { addDecimal, multiplyDecimal, roundDecimal } from "@margaya/apps";
import { isQuantity } from "@/components/inventory/quantity";
import type {
  PublicQuote,
  QuoteAnswer,
} from "@/fetchers/purchasing/public-supplier";
import { typedDecimal } from "@/lib/typed-decimal";

// What a supplier has typed so far on the quote page: plain text until it is
// sent, checked in one place, and kept on the device so a reload or a closed
// tab loses nothing.

export type PriceDraft = {
  quantity: string;
  unitPrice: string;
  setupPrice: string;
  leadTimeDays: string;
};
export type LineDraft = {
  noBid: boolean;
  partNumber: string;
  note: string;
  prices: PriceDraft[];
};
export type QuoteDraft = {
  name: string;
  reference: string;
  validUntil: string;
  shippingCost: string;
  note: string;
  lines: Record<string, LineDraft>;
};
export type DraftProblem =
  | { code: "price" | "days"; lineId: string }
  | { code: "shipping" | "name" | "empty" };

const plain = (value: string | null) =>
  value?.includes(".") ? value.replace(/\.?0+$/, "") : (value ?? "");
const notZero = (value: string | null) =>
  value && /[1-9]/.test(value) ? plain(value) : "";

/** The saved answer, or an empty one, as editable text. */
export function draftOf(quote: PublicQuote): QuoteDraft {
  return {
    name: quote.answer.name ?? "",
    reference: quote.answer.reference ?? "",
    validUntil: quote.answer.validUntil ?? "",
    shippingCost: notZero(quote.answer.shippingCost),
    note: quote.answer.note ?? "",
    lines: Object.fromEntries(
      quote.lines.map((line) => [
        line.id,
        {
          noBid: line.noBid,
          partNumber: line.supplierPartNumber ?? "",
          note: line.supplierNote ?? "",
          prices: line.prices.map((price) => ({
            quantity: price.quantity,
            unitPrice: plain(price.unitPrice),
            setupPrice: notZero(price.setupPrice),
            leadTimeDays: price.leadTimeDays?.toString() ?? "",
          })),
        },
      ]),
    ),
  };
}

const price = (text: string): string | null | undefined => {
  const value = typedDecimal(text);
  if (!value) return null;
  return isQuantity(value, true) ? value : undefined;
};

/** Quantity x unit price plus setup, rounded to the currency; null if blank. */
export function priceTotal(row: PriceDraft, digits: number): string | null {
  const unit = price(row.unitPrice);
  const setup = price(row.setupPrice);
  if (!unit || setup === undefined) return null;
  return roundDecimal(
    addDecimal(multiplyDecimal(row.quantity, unit, 12), setup ?? "0", 12),
    digits,
  );
}

/** The answer as the API takes it, or the first thing to put right. */
export function answerOf(
  quote: PublicQuote,
  draft: QuoteDraft,
): { answer: QuoteAnswer } | { problem: DraftProblem } {
  let priced = 0;
  const lines: QuoteAnswer["lines"] = [];
  for (const line of quote.lines) {
    const typed = draft.lines[line.id];
    if (!typed) return { problem: { code: "price", lineId: line.id } };
    const prices: QuoteAnswer["lines"][number]["prices"] = [];
    for (const row of typed.prices) {
      const unitPrice = typed.noBid ? null : price(row.unitPrice);
      const setupPrice = typed.noBid ? null : price(row.setupPrice);
      if (unitPrice === undefined || setupPrice === undefined) {
        return { problem: { code: "price", lineId: line.id } };
      }
      const days = typed.noBid ? "" : row.leadTimeDays.trim();
      if (days && !(/^\d{1,4}$/.test(days) && Number(days) <= 3_650)) {
        return { problem: { code: "days", lineId: line.id } };
      }
      if (unitPrice !== null) priced += 1;
      prices.push({
        quantity: row.quantity,
        unitPrice,
        // Without a price there is no offer to attach these to.
        setupPrice: unitPrice === null ? null : setupPrice,
        leadTimeDays: unitPrice === null || !days ? null : Number(days),
      });
    }
    lines.push({
      lineId: line.id,
      noBid: typed.noBid,
      supplierPartNumber: typed.partNumber.trim() || null,
      note: typed.note.trim() || null,
      prices,
    });
  }
  if (priced === 0) return { problem: { code: "empty" } };
  const shippingCost = price(draft.shippingCost);
  const places = shippingCost?.split(".")[1]?.length ?? 0;
  if (shippingCost === undefined || places > quote.currencyDigits) {
    return { problem: { code: "shipping" } };
  }
  if (!draft.name.trim()) return { problem: { code: "name" } };
  return {
    answer: {
      name: draft.name.trim(),
      currency: quote.currency,
      reference: draft.reference.trim() || null,
      validUntil: draft.validUntil || null,
      shippingCost: shippingCost ?? "0",
      note: draft.note.trim() || null,
      lines,
    },
  };
}

// The key says which request it is, never the link: the token stays out of
// storage. Prices typed in another currency are no draft of this one.
const storageKey = (quote: PublicQuote) =>
  `margaya:supplier-quote:${quote.company.name}:${quote.number}:${quote.currency}`;

export function saveDraft(quote: PublicQuote, draft: QuoteDraft): void {
  try {
    localStorage.setItem(storageKey(quote), JSON.stringify(draft));
  } catch {
    // Private windows and full disks: typing still works.
  }
}

export function clearDraft(quote: PublicQuote): void {
  try {
    localStorage.removeItem(storageKey(quote));
  } catch {
    // Nothing was kept.
  }
}

const isText = (value: unknown): value is string => typeof value === "string";

/** A kept draft, if it still fits the lines and quantities asked for. */
export function loadDraft(quote: PublicQuote): QuoteDraft | null {
  let saved: unknown;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey(quote)) ?? "null");
  } catch {
    return null;
  }
  if (!saved || typeof saved !== "object") return null;
  const draft = saved as QuoteDraft;
  const fits =
    [
      draft.name,
      draft.reference,
      draft.validUntil,
      draft.shippingCost,
      draft.note,
    ].every(isText) &&
    Boolean(draft.lines) &&
    quote.lines.every((line) => {
      const kept = draft.lines[line.id];
      return (
        typeof kept?.noBid === "boolean" &&
        isText(kept.partNumber) &&
        isText(kept.note) &&
        Array.isArray(kept.prices) &&
        kept.prices.length === line.prices.length &&
        kept.prices.every(
          (row, index) =>
            row?.quantity === line.prices[index]?.quantity &&
            isText(row.unitPrice) &&
            isText(row.setupPrice) &&
            isText(row.leadTimeDays),
        )
      );
    });
  return fits ? draft : null;
}
