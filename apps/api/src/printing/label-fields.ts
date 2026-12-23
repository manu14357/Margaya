import type { LabelElement, LabelKind } from "../database/schema";

// What each kind of label can print, sample values for the designer, and the
// standard layout a kind prints with until someone designs their own.

export const LABEL_FIELDS: Record<LabelKind, readonly string[]> = {
  item: [
    "number",
    "revision",
    "name",
    "description",
    "unit",
    "gtin",
    "gs1",
    "today",
  ],
  lot: [
    "number",
    "item_number",
    "item_name",
    "manufactured_on",
    "expires_on",
    "supplier_lot",
    "gtin",
    "gs1",
    "today",
  ],
  serial: [
    "number",
    "item_number",
    "item_name",
    "manufactured_on",
    "expires_on",
    "gtin",
    "gs1",
    "today",
  ],
  bin: ["code", "name", "site", "today"],
  handling_unit: ["number", "type", "contents", "destination", "gs1", "today"],
  shipping: [
    "number",
    "partner",
    "reference",
    "carrier",
    "tracking",
    "site",
    "date",
    "today",
  ],
  work_order: [
    "number",
    "item_number",
    "item_name",
    "quantity",
    "unit",
    "due_date",
    "customer",
    "site",
    "link",
    "today",
  ],
  operation: [
    "number",
    "operation",
    "work_center",
    "order_number",
    "item_number",
    "item_name",
    "quantity",
    "unit",
    "link",
    "today",
  ],
  asset: ["code", "name", "location", "link", "today"],
  gauge: ["number", "code", "name", "next_due", "link", "today"],
  tool: ["number", "name", "serial", "location", "site", "link", "today"],
};

export const LABEL_SAMPLES: Record<LabelKind, Record<string, string>> = {
  item: {
    number: "P-1001",
    revision: "B",
    name: "Bracket, steel",
    description: "Laser cut, 3 mm",
    unit: "pcs",
    gtin: "09501101530003",
    gs1: "(01)09501101530003",
  },
  lot: {
    number: "L-24051",
    item_number: "P-1001",
    item_name: "Bracket, steel",
    manufactured_on: "2026-12-01",
    expires_on: "2027-12-01",
    supplier_lot: "S-88812",
    gtin: "09501101530003",
    gs1: "(01)09501101530003(17)271201(10)L-24051",
  },
  serial: {
    number: "SN-000123",
    item_number: "A-2000",
    item_name: "Pump assembly",
    manufactured_on: "2026-12-01",
    expires_on: "",
    gtin: "09501101530010",
    gs1: "(01)09501101530010(21)SN-000123",
  },
  bin: { code: "A-01-03", name: "Aisle A, shelf 1", site: "MAIN" },
  handling_unit: {
    number: "003123456789012345",
    type: "Pallet",
    contents: "40 × P-1001",
    destination: "Customer dock 2",
    gs1: "(00)003123456789012345",
  },
  shipping: {
    number: "SHP-0042",
    partner: "Harrow Valley Foods",
    reference: "SO-0107",
    carrier: "Road freight",
    tracking: "TRK123456",
    site: "MAIN",
    date: "2026-12-12",
  },
  work_order: {
    number: "WO-0107",
    item_number: "A-2000",
    item_name: "Pump assembly",
    quantity: "25",
    unit: "pcs",
    due_date: "2026-12-20",
    customer: "Harrow Valley Foods",
    site: "MAIN",
    link: "https://margaya.example/wo/WO-0107",
  },
  operation: {
    number: "WO-0107 · 2",
    operation: "Weld",
    work_center: "Welding cell 2",
    order_number: "WO-0107",
    item_number: "A-2000",
    item_name: "Pump assembly",
    quantity: "25",
    unit: "pcs",
    link: "https://margaya.example/op/WO-0107-20",
  },
  asset: {
    code: "CNC-04",
    name: "5-axis mill",
    location: "Hall B",
    link: "https://margaya.example/asset/CNC-04",
  },
  gauge: {
    number: "G-0031",
    code: "CAL-031",
    name: "Micrometer 0-25 mm",
    next_due: "2027-03-01",
    link: "https://margaya.example/gauge/G-0031",
  },
  tool: {
    number: "T-0450",
    name: "Drill 8.5 mm",
    serial: "DR-88412",
    location: "Crib A, drawer 3",
    site: "MAIN",
    link: "https://margaya.example/tool/T-0450",
  },
};

/** The field a kind's barcode and QR code carry by default. */
export const LABEL_KEY_FIELD: Record<LabelKind, string> = {
  item: "number",
  lot: "number",
  serial: "number",
  bin: "code",
  handling_unit: "number",
  shipping: "number",
  work_order: "number",
  operation: "number",
  asset: "code",
  gauge: "number",
  tool: "number",
};

/** What a kind's QR code carries when it differs from the key field. */
const LABEL_QR_FIELD: Partial<Record<LabelKind, string>> = {
  work_order: "link",
  operation: "link",
};

const el = (
  id: string,
  type: LabelElement["type"],
  box: [number, number, number, number],
  extra: Partial<LabelElement> = {},
): LabelElement => ({
  id,
  type,
  x: box[0],
  y: box[1],
  w: box[2],
  h: box[3],
  ...extra,
});

/** A plain, readable layout: title, key number, a barcode and a QR code. */
export function starterLabel(kind: LabelKind): {
  widthMm: number;
  heightMm: number;
  elements: LabelElement[];
} {
  const key = LABEL_KEY_FIELD[kind];
  const title: Record<LabelKind, string> = {
    item: "name",
    lot: "item_name",
    serial: "item_name",
    bin: "name",
    handling_unit: "contents",
    shipping: "partner",
    work_order: "item_name",
    operation: "operation",
    asset: "name",
    gauge: "name",
    tool: "name",
  };
  const detail: Record<LabelKind, string> = {
    item: "{revision} · {unit}",
    lot: "{item_number} · {expires_on}",
    serial: "{item_number}",
    bin: "{site}",
    handling_unit: "{type} · {destination}",
    shipping: "{reference} · {carrier}",
    work_order: "{item_number} · {quantity} {unit} · {due_date}",
    operation: "{work_center} · {item_number}",
    asset: "{location}",
    gauge: "{code} · {next_due}",
    tool: "{serial} · {location}",
  };
  return {
    widthMm: 100,
    heightMm: 50,
    elements: [
      el("title", "field", [4, 4, 64, 8], {
        field: title[kind],
        size: 12,
        bold: true,
      }),
      el("key", "field", [4, 13, 64, 7], { field: key, size: 11 }),
      el("detail", "text", [4, 21, 64, 6], { text: detail[kind], size: 8 }),
      el("qr", "qr", [72, 4, 24, 24], { field: LABEL_QR_FIELD[kind] ?? key }),
      el("rule", "line", [4, 30, 92, 0.4], { thickness: 0.4 }),
      el("barcode", "barcode", [4, 33, 92, 14], { field: key }),
    ],
  };
}

// What a GS1 batch or serial value may hold: letters, digits and the
// punctuation every GS1 symbol carries, brackets left out so that the
// written form reads back. At most 20 characters.
const GS1_TEXT = /^[A-Za-z0-9!"%&'*+,\-./:;<=>?_]{1,20}$/;

/** "YYYY-MM-DD" as GS1's YYMMDD, or null. */
const gs1Day = (value: string | undefined) =>
  value && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? `${value.slice(2, 4)}${value.slice(5, 7)}${value.slice(8, 10)}`
    : null;

/**
 * The label's GS1 element string with AIs in brackets, "" when the record
 * has none: a unit's SSCC (00); an item's GTIN (01) and, for a batch or a
 * serial number, its expiry (17) and number (10 or 21).
 */
export function gs1Field(kind: LabelKind, data: Record<string, string>) {
  if (kind === "handling_unit") {
    return /^\d{18}$/.test(data.number ?? "") ? `(00)${data.number}` : "";
  }
  if (!["item", "lot", "serial"].includes(kind) || !data.gtin) return "";
  const parts = [`(01)${data.gtin}`];
  if (kind === "item") return parts.join("");
  const expires = gs1Day(data.expires_on);
  if (expires) parts.push(`(17)${expires}`);
  const number = data.number ?? "";
  if (GS1_TEXT.test(number)) {
    parts.push(`(${kind === "serial" ? "21" : "10"})${number}`);
  }
  return parts.join("");
}

/** `text` with {field} placeholders filled from `data` ("" when missing). */
export function fillPlaceholders(
  text: string,
  data: Record<string, string>,
): string {
  return text.replace(
    /\{([a-z][a-z0-9_]*)\}/g,
    (_, name: string) => data[name] ?? "",
  );
}

/** What an element prints: its field's value, or its text with fields filled. */
export function elementValue(
  element: LabelElement,
  data: Record<string, string>,
): string {
  if (element.type === "field") return data[element.field ?? ""] ?? "";
  if (element.field) return data[element.field] ?? "";
  return fillPlaceholders(element.text ?? "", data);
}
