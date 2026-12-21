import type { LabelElement, LabelKind } from "../database/schema";

// What each kind of label can print, sample values for the designer, and the
// standard layout a kind prints with until someone designs their own.

export const LABEL_FIELDS: Record<LabelKind, readonly string[]> = {
  item: ["number", "revision", "name", "description", "unit", "today"],
  lot: [
    "number",
    "item_number",
    "item_name",
    "manufactured_on",
    "expires_on",
    "supplier_lot",
    "today",
  ],
  serial: [
    "number",
    "item_number",
    "item_name",
    "manufactured_on",
    "expires_on",
    "today",
  ],
  bin: ["code", "name", "site", "today"],
  handling_unit: ["number", "type", "contents", "destination", "today"],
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
};

export const LABEL_SAMPLES: Record<LabelKind, Record<string, string>> = {
  item: {
    number: "P-1001",
    revision: "B",
    name: "Bracket, steel",
    description: "Laser cut, 3 mm",
    unit: "pcs",
  },
  lot: {
    number: "L-24051",
    item_number: "P-1001",
    item_name: "Bracket, steel",
    manufactured_on: "2026-12-01",
    expires_on: "2027-12-01",
    supplier_lot: "S-88812",
  },
  serial: {
    number: "SN-000123",
    item_number: "A-2000",
    item_name: "Pump assembly",
    manufactured_on: "2026-12-01",
    expires_on: "",
  },
  bin: { code: "A-01-03", name: "Aisle A, shelf 1", site: "MAIN" },
  handling_unit: {
    number: "003123456789012345",
    type: "Pallet",
    contents: "40 × P-1001",
    destination: "Customer dock 2",
  },
  shipping: {
    number: "SHP-0042",
    partner: "Northwind Supply",
    reference: "SO-0107",
    carrier: "Road freight",
    tracking: "TRK123456",
    site: "MAIN",
    date: "2026-12-12",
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
  };
  const detail: Record<LabelKind, string> = {
    item: "{revision} · {unit}",
    lot: "{item_number} · {expires_on}",
    serial: "{item_number}",
    bin: "{site}",
    handling_unit: "{type} · {destination}",
    shipping: "{reference} · {carrier}",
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
      el("qr", "qr", [72, 4, 24, 24], { field: key }),
      el("rule", "line", [4, 30, 92, 0.4], { thickness: 0.4 }),
      el("barcode", "barcode", [4, 33, 92, 14], { field: key }),
    ],
  };
}

/** `text` with {field} placeholders filled from `data` ("" when missing). */
export function fillPlaceholders(
  text: string,
  data: Record<string, string>,
): string {
  return text.replace(/\{([a-z_]+)\}/g, (_, name: string) => data[name] ?? "");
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
