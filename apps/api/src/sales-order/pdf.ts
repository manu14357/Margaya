import { compareDecimal, roundDecimal } from "@margaya/apps";
import { and, asc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  addressLines,
  type CompanyProfile,
  loadCompanyProfile,
} from "../company-profile/service";
import db from "../database";
import {
  customerContactTable,
  customerTable,
  inventoryDocumentLineLotTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  siteTable,
  userTable,
} from "../database/schema";
import { pdfTaxRows, withTaxLabels } from "../finance/sales-tax";
import { defaultPaper, pdfFileName, renderPdf } from "../pdf/render";
import { type RenderedPdf, workspacePrintInfo } from "../pdf/service";
import type { PdfBlock, PdfKeyValue, PdfPaper, PdfSpec } from "../pdf/spec";
import { printedAmount } from "../purchase-order/money";
import { hasTaxCodes, salesLineAmount } from "../sales/money";
import { SALES_ORDER_RECORD_TYPE } from "../sales/types";
import { postalLines } from "../sales-invoice/snapshot";
import { copiedAddresses } from "./confirm";
import { loadOrder, loadOrderLines, type OrderRow } from "./core";
import { describedLines } from "./queries";
import { billableQuantity, orderTotals, quantityToShip } from "./status";

// What goes to the customer on paper: the order confirmation, with prices
// for people who may see them, and the packing slip of one shipment, which
// never has any. Both have a route of their own, next to the order's rights.

/** A day as printed; days have no time zone. */
function day(value: string | null, locale: string): string {
  if (!value) return "";
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`));
}

const printed = (
  value: string,
  unit: string | null,
  locale: string,
  digits = 6,
) =>
  [
    new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(
      value as unknown as number,
    ),
    unit,
  ]
    .filter(Boolean)
    .join(" ");

async function partiesOf(order: OrderRow) {
  const [[about], addresses] = await Promise.all([
    db
      .select({
        customer: customerTable.name,
        contactName: customerContactTable.name,
        contactEmail: customerContactTable.email,
        contactPhone: customerContactTable.phone,
        ownerName: userTable.name,
        ownerEmail: userTable.email,
      })
      .from(customerTable)
      .leftJoin(
        customerContactTable,
        eq(customerContactTable.id, order.contactId ?? ""),
      )
      .leftJoin(userTable, eq(userTable.id, order.ownerId ?? ""))
      .where(eq(customerTable.id, order.customerId)),
    copiedAddresses(db, order),
  ]);
  if (!about) throw new Error("The order's customer is missing");
  return {
    ...about,
    shipTo: postalLines(order.shipTo ?? addresses.shipTo),
    billTo: postalLines(order.billTo ?? addresses.billTo),
  };
}
type Parties = Awaited<ReturnType<typeof partiesOf>>;

const companyText = (company: CompanyProfile) =>
  [company.displayName, ...addressLines(company), company.phone, company.email]
    .filter(Boolean)
    .join("\n");

const goodsName = (
  entry: Awaited<ReturnType<typeof describedLines>>[number],
) => {
  const { line, item } = entry;
  return [
    [item?.number, line.description].filter(Boolean).join(" · "),
    line.customerPartNumber,
    line.note,
  ]
    .filter(Boolean)
    .join("\n");
};

export function confirmationSpec(input: {
  order: OrderRow;
  lines: Awaited<ReturnType<typeof describedLines>>;
  /** The labels of the lines' tax codes, by id. */
  taxCodes?: ReadonlyMap<string, string>;
  parties: Parties;
  company: CompanyProfile;
  /** False leaves every price and total off the page. */
  prices: boolean;
  locale: string;
}): PdfSpec {
  const { order, lines, parties, company, prices, locale } = input;
  const amount = (value: string, decimals?: number) =>
    printedAmount(value, order.currency, locale, decimals);
  const draft = !order.confirmedAt;
  const facts: PdfKeyValue[] = [
    { label: { t: "sales:orders.pdf.from" }, value: companyText(company) },
    {
      label: { t: "sales:orders.fields.customer" },
      value: [
        parties.customer,
        parties.contactName,
        parties.contactEmail,
        parties.contactPhone,
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];
  const fact = (label: PdfKeyValue["label"], value: string | null) => {
    if (value) facts.push({ label, value });
  };
  fact({ t: "sales:orders.fields.shipTo" }, parties.shipTo.join("\n"));
  fact({ t: "sales:orders.fields.billTo" }, parties.billTo.join("\n"));
  fact({ t: "sales:orders.fields.customerPo" }, order.customerPo);
  fact(
    { t: "sales:orders.fields.shipping" },
    [order.shippingMethod, order.incoterm, order.carrier]
      .filter(Boolean)
      .join(" · "),
  );
  fact(
    { t: "sales:orders.pdf.contact" },
    [parties.ownerName, parties.ownerEmail].filter(Boolean).join("\n"),
  );
  fact({ t: "sales:orders.pdf.taxId" }, company.taxId);

  const discounts =
    prices &&
    lines.some(({ line }) => compareDecimal(line.discountPercent, "0", 3) > 0);
  const blocks: PdfBlock[] = [];
  if (draft) {
    blocks.push({ type: "text", text: { t: "sales:orders.pdf.draftNote" } });
  }
  if (order.status === "cancelled") {
    blocks.push({
      type: "text",
      text: { t: "sales:orders.pdf.cancelledNote" },
    });
  }
  blocks.push(
    { type: "keyValue", rows: facts, columns: 2 },
    { type: "heading", text: { t: "sales:orders.lines.title" } },
    {
      type: "table",
      columns: [
        {
          header: { t: "sales:orders.lines.item" },
          width: prices ? (discounts ? 0.34 : 0.42) : 0.6,
        },
        {
          header: { t: "sales:orders.lines.quantity" },
          width: prices ? 0.14 : 0.2,
          align: "right",
        },
        {
          header: { t: "sales:orders.lines.promised" },
          width: prices ? 0.13 : 0.2,
        },
        ...(prices
          ? [
              {
                header: { t: "sales:orders.lines.unitPrice" } as const,
                width: 0.14,
                align: "right" as const,
              },
              ...(discounts
                ? [
                    {
                      header: { t: "sales:orders.lines.discount" } as const,
                      width: 0.1,
                      align: "right" as const,
                    },
                  ]
                : []),
              {
                header: { t: "sales:orders.lines.amount" } as const,
                width: 0.15,
                align: "right" as const,
              },
            ]
          : []),
      ],
      rows: lines.map((entry) => {
        const { line, unitCode } = entry;
        const charge = line.kind === "charge";
        return [
          goodsName(entry),
          charge ? "" : printed(billableQuantity(line), unitCode, locale),
          charge ? "" : day(line.promisedDate ?? order.promisedDate, locale),
          ...(prices
            ? [
                amount(line.unitPrice, 6),
                ...(discounts
                  ? [
                      compareDecimal(line.discountPercent, "0", 3) > 0
                        ? `${printed(line.discountPercent, null, locale, 3)} %`
                        : "",
                    ]
                  : []),
                amount(
                  salesLineAmount(
                    { ...line, quantity: billableQuantity(line) },
                    order.currency,
                  ),
                ),
              ]
            : []),
        ];
      }),
      empty: { t: "sales:orders.lines.empty" },
    },
  );
  if (prices) {
    const totals = orderTotals(
      order,
      lines.map(({ line }) => ({
        ...line,
        taxCode: line.taxCodeId
          ? (input.taxCodes?.get(line.taxCodeId) ?? null)
          : null,
      })),
    );
    const taxed =
      hasTaxCodes(totals.taxes) || compareDecimal(order.taxPercent, "0", 3) > 0;
    blocks.push({
      type: "keyValue",
      rows: [
        ...(taxed
          ? [
              {
                label: { t: "sales:orders.totals.subtotal" } as const,
                value: amount(totals.subtotal),
              },
              ...pdfTaxRows(
                totals.taxes,
                {
                  label: {
                    t: "sales:orders.totals.tax" as const,
                    values: {
                      percent: printed(order.taxPercent, null, locale, 3),
                    },
                  },
                  value: amount(totals.tax),
                },
                amount,
                (rate) => printed(rate, null, locale, 3),
              ),
            ]
          : []),
        {
          label: { t: "sales:orders.totals.total" },
          value: amount(totals.total),
        },
      ],
      columns: 1,
    });
  }
  for (const [label, value] of [
    ["sales:orders.fields.customerNotes", order.customerNotes],
    ["sales:orders.fields.terms", order.terms],
  ] as const) {
    if (!value) continue;
    blocks.push(
      { type: "heading", text: { t: label } },
      { type: "text", text: value },
    );
  }
  return {
    title: { t: "sales:orders.pdf.title" },
    subtitle: `${order.number} · ${company.displayName}`,
    meta: (
      [
        {
          label: { t: "sales:orders.fields.orderDate" },
          value: day(order.orderDate, locale),
        },
        {
          label: { t: "sales:orders.fields.promisedDate" },
          value: day(order.promisedDate, locale),
        },
      ] satisfies PdfKeyValue[]
    ).filter((row) => row.value),
    blocks,
    fileName: `${order.number}${draft ? "-draft" : ""}`,
  };
}

type PrintInput = {
  workspaceId: string;
  orderId: string;
  locale: string;
  paper?: PdfPaper;
};

async function print(spec: PdfSpec, input: PrintInput): Promise<RenderedPdf> {
  const workspace = await workspacePrintInfo(input.workspaceId);
  const bytes = await renderPdf(spec, {
    workspaceId: input.workspaceId,
    locale: input.locale,
    workspaceName: workspace.name,
    timeZone: workspace.timeZone,
    paper: input.paper ?? workspace.paper ?? defaultPaper(input.locale),
  });
  return { bytes, fileName: pdfFileName(spec.fileName) };
}

export async function renderConfirmation(
  input: PrintInput & { prices: boolean },
): Promise<RenderedPdf> {
  const order = await loadOrder(db, input.workspaceId, input.orderId);
  const [lines, parties, company] = await Promise.all([
    loadOrderLines(db, order.id).then((rows) => describedLines(db, rows)),
    partiesOf(order),
    loadCompanyProfile(db, input.workspaceId),
  ]);
  const labelled = await withTaxLabels(
    db,
    input.workspaceId,
    lines.map(({ line }) => line),
  );
  return print(
    confirmationSpec({
      order,
      lines,
      taxCodes: new Map(
        labelled.flatMap((line) =>
          line.taxCodeId && line.taxCode
            ? [[line.taxCodeId, line.taxCode]]
            : [],
        ),
      ),
      parties,
      company,
      prices: input.prices,
      locale: input.locale,
    }),
    input,
  );
}

/** The lots of one shipment line, as printed under its name. */
async function lotNumbers(lineIds: readonly string[]) {
  const byLine = new Map<string, string[]>();
  if (lineIds.length === 0) return byLine;
  const rows = await db
    .select({
      lineId: inventoryDocumentLineLotTable.lineId,
      number: inventoryDocumentLineLotTable.lotNumber,
      quantity: inventoryDocumentLineLotTable.quantity,
      corrected: inventoryDocumentLineLotTable.correctedQuantity,
    })
    .from(inventoryDocumentLineLotTable)
    .where(inArray(inventoryDocumentLineLotTable.lineId, [...lineIds]))
    .orderBy(asc(inventoryDocumentLineLotTable.position));
  for (const row of rows) {
    if (compareDecimal(row.corrected ?? row.quantity, "0") <= 0) continue;
    byLine.set(row.lineId, [...(byLine.get(row.lineId) ?? []), row.number]);
  }
  return byLine;
}

/**
 * The paper in the box: what is in it, what was ordered and what is still to
 * come. No prices, whoever prints it. 404 unless the shipment is this order's.
 */
export async function renderPackingSlip(
  input: PrintInput & { documentId: string },
): Promise<RenderedPdf> {
  const { workspaceId, locale } = input;
  const order = await loadOrder(db, workspaceId, input.orderId);
  const [shipment] = await db
    .select({ document: inventoryDocumentTable, siteName: siteTable.name })
    .from(inventoryDocumentTable)
    .leftJoin(siteTable, eq(siteTable.id, inventoryDocumentTable.siteId))
    .where(
      and(
        eq(inventoryDocumentTable.id, input.documentId),
        eq(inventoryDocumentTable.workspaceId, workspaceId),
        eq(inventoryDocumentTable.kind, "shipment"),
        eq(inventoryDocumentTable.sourceType, SALES_ORDER_RECORD_TYPE),
        eq(inventoryDocumentTable.sourceId, order.id),
      ),
    )
    .limit(1);
  if (!shipment) {
    throw new HTTPException(404, { message: "Shipment not found" });
  }
  const { document } = shipment;
  const [orderLines, boxed, parties, company] = await Promise.all([
    loadOrderLines(db, order.id).then((rows) => describedLines(db, rows)),
    db
      .select()
      .from(inventoryDocumentLineTable)
      .where(eq(inventoryDocumentLineTable.documentId, document.id))
      .orderBy(asc(inventoryDocumentLineTable.position)),
    partiesOf(order),
    loadCompanyProfile(db, workspaceId),
  ]);
  const lots = await lotNumbers(boxed.map((line) => line.id));
  const byId = new Map(orderLines.map((entry) => [entry.line.id, entry]));
  const rows = boxed.flatMap((line) => {
    const entry = line.sourceLineId ? byId.get(line.sourceLineId) : undefined;
    const quantity = line.correctedQuantity ?? line.quantity;
    if (!entry || compareDecimal(quantity, "0") <= 0) return [];
    const numbers = lots.get(line.id);
    return [
      [
        [goodsName(entry), numbers?.join(", "), line.note]
          .filter(Boolean)
          .join("\n"),
        printed(roundDecimal(entry.line.quantity), entry.unitCode, locale),
        printed(roundDecimal(quantity), entry.unitCode, locale),
        printed(quantityToShip(entry.line), entry.unitCode, locale),
      ],
    ];
  });

  const facts: PdfKeyValue[] = [
    { label: { t: "sales:orders.pdf.from" }, value: companyText(company) },
    {
      label: { t: "sales:orders.fields.shipTo" },
      value: (parties.shipTo.length > 0
        ? parties.shipTo
        : [parties.customer]
      ).join("\n"),
    },
  ];
  for (const [label, value] of [
    ["sales:orders.fields.number", order.number],
    ["sales:orders.fields.customerPo", order.customerPo],
    [
      "sales:orders.fields.shipping",
      [document.shippingMethod, document.incoterm].filter(Boolean).join(" · "),
    ],
    ["sales:orders.ship.carrier", document.carrier],
    ["sales:orders.ship.tracking", document.trackingNumber],
  ] as const) {
    if (value) facts.push({ label: { t: label }, value });
  }
  const blocks: PdfBlock[] = [];
  if (document.status === "voided") {
    blocks.push({ type: "text", text: { t: "sales:orders.pdf.voidedSlip" } });
  }
  blocks.push(
    { type: "keyValue", rows: facts, columns: 2 },
    {
      type: "table",
      columns: [
        { header: { t: "sales:orders.lines.item" }, width: 0.49 },
        {
          header: { t: "sales:orders.lines.ordered" },
          width: 0.17,
          align: "right",
        },
        {
          header: { t: "sales:orders.pdf.inThisBox" },
          width: 0.17,
          align: "right",
        },
        {
          header: { t: "sales:orders.lines.toShip" },
          width: 0.17,
          align: "right",
        },
      ],
      rows,
      empty: { t: "sales:orders.lines.empty" },
    },
  );
  if (document.notes) {
    blocks.push(
      { type: "heading", text: { t: "sales:orders.ship.notes" } },
      { type: "text", text: document.notes },
    );
  }
  return print(
    {
      title: { t: "sales:orders.pdf.slipTitle" },
      subtitle: `${document.number} · ${company.displayName}`,
      meta: [
        {
          label: { t: "sales:orders.ship.date" },
          value: day(document.postingDate, locale),
        },
      ],
      blocks,
      fileName: `${document.number}-packing-slip`,
    },
    input,
  );
}
