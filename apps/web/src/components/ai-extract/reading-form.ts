import {
  addDecimal,
  compareDecimal,
  isDecimalString,
  multiplyDecimal,
} from "@margaya/apps";
import type {
  DocumentMatch,
  DocumentReading,
  DocumentReadingKind,
  DraftInput,
} from "@/fetchers/ai-extract/readings";

// What the review page edits, kept apart from the page so it can be tested:
// the fields of each kind (the API's list, in its order), the form state, the
// totals worked out in code and the body sent to make the draft.

export type ValueType = "text" | "date" | "number" | "percent" | "days";
export type FieldDef = { key: string; type: ValueType; price?: boolean };

const text = (key: string): FieldDef => ({ key, type: "text" });
const day = (key: string): FieldDef => ({ key, type: "date" });
const money = (key: string): FieldDef => ({ key, type: "number", price: true });
const PARTY = [text("party_name"), text("party_tax_id"), text("party_email")];
const LINE = [
  text("part_number"),
  text("our_part_number"),
  text("description"),
  { key: "quantity", type: "number" } as FieldDef,
  text("unit"),
];
// A currency is three letters; a text field with a check is enough here.
const CURRENCY = text("currency");

export type KindDef = {
  app: "purchasing" | "sales" | "lots" | "inventory";
  party: "supplier" | "customer";
  /** The kind can take a purchase order or an existing quote. */
  order: boolean;
  fields: FieldDef[];
  lines: FieldDef[];
};

export const KINDS: Record<DocumentReadingKind, KindDef> = {
  supplier_bill: {
    app: "purchasing",
    party: "supplier",
    order: true,
    fields: [
      ...PARTY,
      text("reference"),
      day("bill_date"),
      day("due_date"),
      text("order_number"),
      CURRENCY,
      money("subtotal"),
      money("tax_total"),
      money("total"),
    ],
    lines: [
      ...LINE,
      money("unit_price"),
      { key: "tax_percent", type: "percent" },
      money("amount"),
    ],
  },
  supplier_quote: {
    app: "purchasing",
    party: "supplier",
    order: true,
    fields: [
      ...PARTY,
      text("reference"),
      text("order_number"),
      day("valid_until"),
      CURRENCY,
      money("shipping_cost"),
      money("total"),
    ],
    lines: [
      ...LINE,
      money("unit_price"),
      money("setup_price"),
      { key: "lead_time_days", type: "days" },
      money("amount"),
    ],
  },
  customer_request: {
    app: "sales",
    party: "customer",
    order: true,
    fields: [...PARTY, text("reference"), day("needed_by")],
    lines: [
      text("part_number"),
      text("our_part_number"),
      text("revision"),
      text("description"),
      { key: "quantity", type: "number" },
      text("unit"),
      text("note"),
    ],
  },
  customer_order: {
    app: "sales",
    party: "customer",
    order: false,
    fields: [
      ...PARTY,
      text("reference"),
      day("order_date"),
      day("promised_date"),
      CURRENCY,
      money("total"),
    ],
    lines: [
      ...LINE,
      money("unit_price"),
      { key: "discount_percent", type: "percent" },
      day("promised_date"),
      money("amount"),
    ],
  },
  certificate: {
    app: "lots",
    party: "supplier",
    order: false,
    fields: [
      ...PARTY,
      text("reference"),
      day("certificate_date"),
      text("order_number"),
      text("material"),
      text("standard"),
    ],
    lines: [text("lot_number"), ...LINE],
  },
  packing_slip: {
    app: "inventory",
    party: "supplier",
    order: true,
    fields: [
      ...PARTY,
      text("reference"),
      day("ship_date"),
      text("order_number"),
      text("carrier"),
      text("tracking_number"),
    ],
    lines: [...LINE, text("lot_number")],
  },
};

/** The kinds a file on this record can be read as, most likely first. */
export function kindsForRecord(recordType: string): DocumentReadingKind[] {
  switch (recordType) {
    case "supplier":
      return ["supplier_bill", "supplier_quote", "certificate"];
    case "purchase_order":
      return ["supplier_bill", "packing_slip", "certificate"];
    case "supplier_quote":
      return ["supplier_quote"];
    case "customer":
    case "sales_quote":
      return ["customer_request", "customer_order"];
    default:
      return [];
  }
}

/** Only PDFs, JPEGs and PNGs can be read. */
export function isReadableFile(file: { fileName: string; mimeType?: string }) {
  const type = file.mimeType ?? "";
  return (
    type === "application/pdf" ||
    /^image\/(png|jpe?g)$/.test(type) ||
    /\.(pdf|png|jpe?g)$/i.test(file.fileName)
  );
}

export type LineForm = {
  /** Lines never move, so their place in the document names them. */
  key: string;
  include: boolean;
  itemId: string | null;
  orderLineId: string | null;
  values: Record<string, string>;
};

export type ReadingForm = {
  partyId: string | null;
  orderId: string | null;
  siteId: string | null;
  values: Record<string, string>;
  notes: string;
  lines: LineForm[];
  lotIds: string[];
  /** The rate of the totals was put on the lines, once. */
  taxFilled: boolean;
};

/** The fields shown: prices only to people who may see them. */
export function shownFields(fields: readonly FieldDef[], prices: boolean) {
  return fields.filter((field) => prices || !field.price);
}

function valuesOf(cells: DocumentReading["fields"]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const cell of cells) values[cell.key] = cell.value ?? "";
  return values;
}

/** The form as the document was read, before anything is matched. */
export function initialForm(reading: DocumentReading): ReadingForm {
  return {
    partyId: null,
    orderId: null,
    siteId: null,
    values: valuesOf(reading.fields),
    notes: "",
    lines: reading.lines.map((line, index) => ({
      key: `line-${index}`,
      include: true,
      itemId: null,
      orderLineId: null,
      values: valuesOf(line.cells),
    })),
    lotIds: [],
    taxFilled: false,
  };
}

/** Takes what code matched; a choice the person already made stays. */
export function withMatch(
  form: ReadingForm,
  match: DocumentMatch,
): ReadingForm {
  // Many invoices print their one tax rate only beside the totals.
  const rate =
    form.taxFilled || form.lines.some((line) => clean(line.values.tax_percent))
      ? null
      : match.taxRate;
  return {
    ...form,
    taxFilled: form.taxFilled || rate !== null,
    partyId: form.partyId ?? match.party.id,
    orderId: form.orderId ?? match.order.id,
    lines: form.lines.map((line, index) => {
      const found = match.lines[index];
      if (!found) return line;
      return {
        ...line,
        itemId: line.itemId ?? found.itemId,
        orderLineId: line.orderLineId ?? found.orderLineId,
        values: rate ? { ...line.values, tax_percent: rate } : line.values,
      };
    }),
    lotIds:
      form.lotIds.length > 0
        ? form.lotIds
        : match.lots.filter((lot) => lot.line !== null).map((lot) => lot.id),
  };
}

const clean = (value: string | undefined) => (value ?? "").trim();

/** The problem with a typed value, or null when it can be sent. */
export function valueProblem(
  type: ValueType,
  raw: string | undefined,
  key?: string,
): "number" | "positive" | "date" | "days" | "currency" | null {
  const value = clean(raw);
  if (!value) return null;
  if (key === "currency")
    return /^[A-Za-z]{3}$/.test(value) ? null : "currency";
  if (type === "number" || type === "percent") {
    if (!isDecimalString(value)) return "number";
    // No record takes a line of nothing, or of less.
    return key === "quantity" && compareDecimal(value, "0") <= 0
      ? "positive"
      : null;
  }
  if (type === "days") return /^\d{1,4}$/.test(value) ? null : "days";
  if (type === "date") {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
      ? null
      : "date";
  }
  return null;
}

/** Every field that can't be sent as typed. */
export function formProblems(
  kind: DocumentReadingKind,
  form: ReadingForm,
): string[] {
  const spec = KINDS[kind];
  const problems = spec.fields
    .filter((field) =>
      valueProblem(field.type, form.values[field.key], field.key),
    )
    .map((field) => field.key);
  form.lines.forEach((line, index) => {
    // A certificate only goes on lots: its lines are not sent.
    if (!line.include || kind === "certificate") return;
    for (const field of spec.lines) {
      if (valueProblem(field.type, line.values[field.key], field.key)) {
        problems.push(`${index}.${field.key}`);
      }
    }
  });
  return problems;
}

/** What still has to be chosen, as the key of the sentence that says so. */
export function missingPart(
  kind: DocumentReadingKind,
  form: ReadingForm,
): "missing" | "missingLots" | "missingSite" | null {
  const noLine = !form.lines.some((line) => line.include);
  if (kind === "certificate") {
    // It goes on lots as it is, also when no row of it was read.
    return !form.partyId || form.lotIds.length === 0 ? "missingLots" : null;
  }
  if (kind === "packing_slip") {
    // On an order the slip is only filed: the goods are received there.
    return form.orderId || (form.siteId && !noLine) ? null : "missingSite";
  }
  return !form.partyId || noLine ? "missing" : null;
}

const number = (raw: string | undefined) => {
  const value = clean(raw);
  return isDecimalString(value) ? value : null;
};

const MONEY_SCALE = 2;
const differs = (a: string, b: string) =>
  compareDecimal(a, b, MONEY_SCALE) !== 0;

export type TotalRow = {
  key: "lines" | "subtotal" | "tax_total" | "total";
  printed: string | null;
  computed: string;
  differs: boolean;
};

export type TotalsCheck = {
  /** Per line: quantity × unit price, less a discount; null without both. */
  lines: {
    computed: string | null;
    printed: string | null;
    differs: boolean;
  }[];
  rows: TotalRow[];
};

/** A line's amount from its quantity, price and discount. */
export function lineAmount(values: Record<string, string>): string | null {
  const quantity = number(values.quantity);
  const price = number(values.unit_price);
  if (quantity === null || price === null) return null;
  const gross = multiplyDecimal(quantity, price, 6);
  const discount = number(values.discount_percent);
  if (discount === null) return gross;
  const less = discount.startsWith("-") ? discount.slice(1) : `-${discount}`;
  const kept = addDecimal("100", less, 6);
  return multiplyDecimal(gross, multiplyDecimal(kept, "0.01", 6), 6);
}

/** Rates on the lines that no purchase tax code stands for, each once. */
export function ratesWithoutCode(
  form: ReadingForm,
  taxRates: readonly string[],
): string[] {
  const rates = form.lines.flatMap((line) => {
    const rate = line.include ? number(line.values.tax_percent) : null;
    return rate !== null &&
      compareDecimal(rate, "0") !== 0 &&
      !taxRates.some((known) => compareDecimal(known, rate) === 0)
      ? [rate]
      : [];
  });
  return [...new Set(rates)];
}

/**
 * The totals worked out in code from the lines the person keeps, beside the
 * ones printed, so a misread figure shows before the draft exists. Only tax
 * the draft will have is counted: a rate on the line, with a tax code for it.
 */
export function checkTotals(
  kind: DocumentReadingKind,
  form: ReadingForm,
  taxRates: readonly string[],
): TotalsCheck | null {
  const spec = KINDS[kind];
  if (!spec.lines.some((field) => field.key === "amount")) return null;
  let sum = "0";
  let tax = "0";
  let taxed = false;
  const uncoded = new Set(ratesWithoutCode(form, taxRates));
  const lines = form.lines.map((line) => {
    const computed = lineAmount(line.values);
    const printed = number(line.values.amount);
    const amount = computed ?? printed;
    if (line.include && amount !== null) {
      sum = addDecimal(sum, amount, 6);
      const rate = number(line.values.tax_percent);
      if (rate !== null && !uncoded.has(rate)) {
        taxed = true;
        tax = addDecimal(
          tax,
          multiplyDecimal(amount, multiplyDecimal(rate, "0.01", 6), 6),
          6,
        );
      }
    }
    return {
      computed,
      printed,
      differs:
        computed !== null && printed !== null && differs(computed, printed),
    };
  });
  const row = (
    key: TotalRow["key"],
    printed: string | null,
    computed: string,
  ): TotalRow => ({
    key,
    printed,
    computed,
    differs: printed !== null && differs(printed, computed),
  });
  const rows: TotalRow[] = [];
  if (kind === "supplier_bill") {
    const printedTax = number(form.values.tax_total);
    rows.push(row("subtotal", number(form.values.subtotal), sum));
    if (taxed || printedTax !== null) {
      rows.push(row("tax_total", printedTax, tax));
    }
    rows.push(row("total", number(form.values.total), addDecimal(sum, tax, 6)));
  } else if (kind === "supplier_quote") {
    const shipping = number(form.values.shipping_cost) ?? "0";
    rows.push(row("lines", null, sum));
    rows.push(
      row("total", number(form.values.total), addDecimal(sum, shipping, 6)),
    );
  } else {
    rows.push(row("total", number(form.values.total), sum));
  }
  return { lines, rows };
}

const sent = (value: string | undefined) => clean(value) || null;

function sentValues(
  fields: readonly FieldDef[],
  values: Record<string, string>,
  prices: boolean,
) {
  const out: Record<string, string | null> = {};
  for (const field of shownFields(fields, prices)) {
    const value = sent(values[field.key]);
    out[field.key] =
      value && field.key === "currency" ? value.toUpperCase() : value;
  }
  return out;
}

/** The body that makes the draft: only the lines kept, only shown fields. */
export function draftBody(
  kind: DocumentReadingKind,
  form: ReadingForm,
  options: { prices: boolean; partyName: string | null },
): DraftInput {
  const spec = KINDS[kind];
  return {
    partyId: form.partyId,
    partyName: options.partyName,
    orderId: form.orderId,
    siteId: kind === "packing_slip" && !form.orderId ? form.siteId : null,
    values: sentValues(spec.fields, form.values, options.prices),
    notes: sent(form.notes),
    lines: form.lines
      .filter((line) => line.include)
      .map((line) => ({
        itemId: line.itemId,
        orderLineId: form.orderId ? line.orderLineId : null,
        values: sentValues(spec.lines, line.values, options.prices),
      })),
    lotIds: kind === "certificate" ? form.lotIds : [],
  };
}
