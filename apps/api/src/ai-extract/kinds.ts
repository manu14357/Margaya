import type { AppKey } from "@margaya/apps";
import type { DocumentReadingKind } from "../database/schema";
import type { ValueType } from "./values";

// What is looked for in each kind of document. `ask` goes into the prompt
// next to the key; the rest decides who may read which kind and what the
// values become.

export type FieldSpec = {
  key: string;
  type: ValueType;
  ask: string;
  /** Hidden from, and never saved for, people who may not see the prices. */
  price?: true;
};

export type PartyType = "supplier" | "customer";

export type KindSpec = {
  /** AI and the app itself must be on for it, and the ledger counts it. */
  app: AppKey;
  /** What making the draft needs; reading the document needs the same. */
  permission: Record<string, string[]>;
  party: PartyType;
  /** The record type a draft becomes; null adds the file to records. */
  makes: string | null;
  /** How the prompt names it. */
  noun: string;
  fields: readonly FieldSpec[];
  lines: readonly FieldSpec[];
};

const text = (key: string, ask: string): FieldSpec => ({
  key,
  type: "text",
  ask,
});
const day = (key: string, ask: string): FieldSpec => ({
  key,
  type: "date",
  ask,
});
const money = (key: string, ask: string): FieldSpec => ({
  key,
  type: "number",
  ask,
  price: true,
});

const PARTY = [
  text("party_name", "the company that sent the document, not who it is for"),
  text("party_tax_id", "the sender's tax or VAT number"),
  text("party_email", "the sender's email address"),
];

const PART = text(
  "part_number",
  "the sender's own part, article or drawing number",
);
const OUR_PART = text(
  "our_part_number",
  "the receiver's part number, when both are printed",
);
const DESCRIPTION = text("description", "what the line is for, in full");
const QUANTITY: FieldSpec = {
  key: "quantity",
  type: "number",
  ask: "the quantity only, without its unit",
};
const UNIT = text("unit", "the unit of the quantity, as printed");
const UNIT_PRICE = money(
  "unit_price",
  "the price of one unit, before any total",
);
const AMOUNT = money("amount", "the line's total");
const CURRENCY: FieldSpec = {
  key: "currency",
  type: "currency",
  ask: "the currency code or sign",
};

export const KINDS: Record<DocumentReadingKind, KindSpec> = {
  supplier_bill: {
    app: "purchasing",
    permission: { supplier_bill: ["create"] },
    party: "supplier",
    makes: "supplier_bill",
    noun: "a supplier's invoice",
    fields: [
      ...PARTY,
      text("reference", "the invoice number"),
      day("bill_date", "the invoice date"),
      day("due_date", "the day it must be paid, only when a date is printed"),
      text("order_number", "the buyer's purchase order number"),
      CURRENCY,
      money("subtotal", "the total before tax"),
      money("tax_total", "the tax in total"),
      money("total", "the total to pay"),
    ],
    lines: [
      PART,
      OUR_PART,
      DESCRIPTION,
      QUANTITY,
      UNIT,
      UNIT_PRICE,
      { key: "tax_percent", type: "percent", ask: "the line's tax rate" },
      AMOUNT,
    ],
  },
  supplier_quote: {
    app: "purchasing",
    permission: { rfq: ["create"] },
    party: "supplier",
    makes: "supplier_quote",
    noun: "a supplier's quote or offer",
    fields: [
      ...PARTY,
      text("reference", "the supplier's quote number"),
      text("order_number", "the buyer's own request number"),
      day("valid_until", "the last day the prices hold, only when printed"),
      CURRENCY,
      money("shipping_cost", "shipping or freight for the whole quote"),
      money("total", "the quote's total"),
    ],
    lines: [
      PART,
      OUR_PART,
      DESCRIPTION,
      QUANTITY,
      UNIT,
      UNIT_PRICE,
      money("setup_price", "a one-off setup or tooling charge of the line"),
      {
        key: "lead_time_days",
        type: "days",
        ask: "the lead time as printed, with its unit",
      },
      AMOUNT,
    ],
  },
  customer_request: {
    app: "sales",
    permission: { sales_quote: ["create"] },
    party: "customer",
    makes: "sales_quote",
    noun: "a customer's request for a quote, or a list of drawings to quote",
    fields: [
      ...PARTY,
      text("reference", "the customer's request number"),
      day("needed_by", "when the goods are wanted"),
    ],
    lines: [
      PART,
      OUR_PART,
      text("revision", "the drawing or part revision"),
      DESCRIPTION,
      QUANTITY,
      UNIT,
      text("note", "material, finish, tolerance or other wishes of the line"),
    ],
  },
  customer_order: {
    app: "sales",
    permission: { sales_order: ["create"] },
    party: "customer",
    makes: "sales_order",
    noun: "a customer's purchase order",
    fields: [
      ...PARTY,
      text("reference", "the customer's order number"),
      day("order_date", "the date of the order"),
      day("promised_date", "the delivery date asked for the whole order"),
      CURRENCY,
      money("total", "the order's total"),
    ],
    lines: [
      PART,
      OUR_PART,
      DESCRIPTION,
      QUANTITY,
      UNIT,
      UNIT_PRICE,
      { key: "discount_percent", type: "percent", ask: "the line's discount" },
      day("promised_date", "the line's own delivery date"),
      AMOUNT,
    ],
  },
  certificate: {
    app: "lots",
    permission: { lot: ["update"] },
    party: "supplier",
    makes: null,
    noun: "a supplier's material or test certificate",
    fields: [
      ...PARTY,
      text("reference", "the certificate number"),
      day("certificate_date", "the date of the certificate"),
      text("order_number", "the buyer's purchase order number"),
      text("material", "the material or grade"),
      text("standard", "the standard certified against"),
    ],
    lines: [
      text("lot_number", "the heat, batch, lot or charge number"),
      PART,
      OUR_PART,
      DESCRIPTION,
      QUANTITY,
      UNIT,
    ],
  },
  packing_slip: {
    app: "inventory",
    permission: { stock: ["read", "move"] },
    party: "supplier",
    makes: "inventory_document",
    noun: "a supplier's packing slip or delivery note",
    fields: [
      ...PARTY,
      text("reference", "the packing slip number"),
      day("ship_date", "the day it was sent"),
      text("order_number", "the buyer's purchase order number"),
      text("carrier", "who carried it"),
      text("tracking_number", "the tracking or waybill number"),
    ],
    lines: [
      PART,
      OUR_PART,
      DESCRIPTION,
      {
        ...QUANTITY,
        ask: "the quantity shipped in this delivery, not the ordered one",
      },
      UNIT,
      text("lot_number", "the lot, batch, heat or serial number"),
    ],
  },
};

export const fieldOf = (
  specs: readonly FieldSpec[],
  key: string,
): FieldSpec | undefined => specs.find((spec) => spec.key === key);
