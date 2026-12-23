import { compareDecimal } from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  addressLines,
  type CompanyProfile,
  loadCompanyProfile,
} from "../company-profile/service";
import db from "../database";
import { purchaseOrderRevisionTable } from "../database/schema";
import { defaultPaper, pdfFileName, renderPdf } from "../pdf/render";
import { type RenderedPdf, workspacePrintInfo } from "../pdf/service";
import type { PdfBlock, PdfKeyValue, PdfPaper, PdfSpec } from "../pdf/spec";
import { lastRevision, loadOrder, loadOrderLines } from "./core";
import { printedAmount } from "./money";
import { buildSnapshot, type OrderSnapshot, readSnapshot } from "./snapshot";
import { isOpenStatus } from "./status";

// The order as a PDF, for the supplier. It prints a released revision, or
// the current text marked as a draft. It has its own route instead of the
// shared record one because it prints prices: only for people who may see
// them, decided per request.

/** A day as printed; days have no time zone. */
function day(value: string | null, locale: string): string {
  if (!value) return "";
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`));
}

export function orderPdfSpec(input: {
  order: OrderSnapshot;
  company: CompanyProfile;
  /** False leaves every price and total off the page. */
  prices: boolean;
  /** Not released, or changed since. */
  draft: boolean;
  locale: string;
}): PdfSpec {
  const { order, company, prices, locale } = input;
  const amount = (value: string, decimals?: number) =>
    printedAmount(value, order.currency, locale, decimals);

  const meta: PdfKeyValue[] = [
    {
      label: { t: "purchasing:orders.pdf.revision" },
      value: String(order.revision),
    },
    {
      label: { t: "purchasing:orders.fields.orderDate" },
      value: day(order.orderDate, locale),
    },
    {
      label: { t: "purchasing:orders.fields.requiredDate" },
      value: day(order.requiredDate, locale),
    },
  ];
  const companyLines = [
    company.displayName,
    ...addressLines(company),
    company.phone,
    company.email,
  ].filter(Boolean);
  const supplierLines = [
    order.supplier.name,
    ...order.supplier.address,
    order.contact?.name,
    order.contact?.email,
    order.contact?.phone,
  ].filter(Boolean);

  const facts: PdfKeyValue[] = [
    {
      label: { t: "purchasing:orders.pdf.from" },
      value: companyLines.join("\n"),
    },
    {
      label: { t: "purchasing:orders.fields.supplier" },
      value: supplierLines.join("\n"),
    },
    {
      label: { t: "purchasing:orders.fields.shipTo" },
      value: order.shipTo ?? "",
    },
    {
      label: { t: "purchasing:orders.fields.paymentTerms" },
      value: order.paymentTerms ?? "",
    },
    {
      label: { t: "purchasing:orders.fields.buyer" },
      value: order.buyer
        ? [order.buyer.name, order.buyer.email].filter(Boolean).join("\n")
        : "",
    },
    {
      label: { t: "purchasing:orders.fields.supplierReference" },
      value: order.supplierReference ?? "",
    },
  ];
  // Shipping terms only when the order has them.
  const shipping = [order.shippingMethod, order.incoterm, order.carrier].filter(
    Boolean,
  );
  if (shipping.length > 0) {
    facts.push({
      label: { t: "purchasing:orders.fields.shipping" },
      value: shipping.join(" · "),
    });
  }
  if (order.supplier.accountNumber) {
    facts.push({
      label: { t: "purchasing:orders.pdf.account" },
      value: order.supplier.accountNumber,
    });
  }
  if (company.taxId) {
    facts.push({
      label: { t: "purchasing:orders.pdf.taxId" },
      value: company.taxId,
    });
  }

  const blocks: PdfBlock[] = [];
  if (input.draft) {
    blocks.push({
      type: "text",
      text: { t: "purchasing:orders.pdf.draftNote" },
    });
  }
  blocks.push(
    { type: "keyValue", rows: facts, columns: 2 },
    { type: "heading", text: { t: "purchasing:orders.lines.title" } },
    {
      type: "table",
      columns: [
        {
          header: { t: "purchasing:orders.lines.item" },
          width: prices ? 0.4 : 0.56,
        },
        {
          header: { t: "purchasing:orders.lines.quantity" },
          width: 0.15,
          align: "right",
        },
        { header: { t: "purchasing:orders.lines.required" }, width: 0.15 },
        ...(prices
          ? [
              {
                header: { t: "purchasing:orders.lines.unitPrice" } as const,
                width: 0.14,
                align: "right" as const,
              },
              {
                header: { t: "purchasing:orders.lines.amount" } as const,
                width: 0.16,
                align: "right" as const,
              },
            ]
          : []),
      ],
      rows: order.lines.map((line) => {
        const parts = [
          [line.itemNumber, line.description].filter(Boolean).join(" · "),
          line.supplierPartNumber,
          line.note,
        ].filter(Boolean);
        const quantity = `${new Intl.NumberFormat(locale, {
          maximumFractionDigits: 6,
        }).format(line.quantity as unknown as number)}${
          line.unitCode ? ` ${line.unitCode}` : ""
        }`;
        const setup =
          prices && compareDecimal(line.setupPrice, "0", 4) > 0
            ? {
                t: "purchasing:orders.pdf.priceAndSetup" as const,
                values: {
                  price: amount(line.unitPrice, 6),
                  setup: amount(line.setupPrice, 4),
                },
              }
            : amount(line.unitPrice, 6);
        return [
          parts.join("\n"),
          quantity,
          day(line.requiredDate ?? order.requiredDate, locale),
          ...(prices ? [setup, amount(line.amount)] : []),
        ];
      }),
      empty: { t: "purchasing:orders.lines.empty" },
    },
  );
  if (prices) {
    blocks.push({
      type: "keyValue",
      rows: [
        {
          label: { t: "purchasing:orders.totals.subtotal" },
          value: amount(order.subtotal),
        },
        {
          label: { t: "purchasing:orders.totals.shipping" },
          value: amount(order.shippingCost),
        },
        // One row per tax code when lines carry codes.
        ...(order.taxes && order.taxes.length > 0
          ? order.taxes.map((row) => ({
              label: {
                t: "purchasing:taxes.pdfRow" as const,
                values: { code: row.code, rate: row.rate },
              },
              value: amount(row.tax),
            }))
          : [
              {
                label: { t: "purchasing:orders.totals.tax" as const },
                value: amount(order.taxAmount),
              },
            ]),
        {
          label: { t: "purchasing:orders.totals.total" },
          value: amount(order.total),
        },
      ],
      columns: 1,
    });
  }
  if (order.supplierNotes) {
    blocks.push(
      { type: "heading", text: { t: "purchasing:orders.pdf.notes" } },
      { type: "text", text: order.supplierNotes },
    );
  }
  return {
    title: { t: "purchasing:orders.pdf.title" },
    subtitle: `${order.number} · ${company.displayName}`,
    meta,
    blocks,
    fileName: `${order.number}-${input.draft ? "draft" : `rev-${order.revision}`}`,
  };
}

/**
 * The text to print: the revision asked for, "current" for the order as it
 * stands, or the last release. Before the first release that is the draft.
 */
async function printedText(
  workspaceId: string,
  orderId: string,
  revision: number | "current" | null,
): Promise<{ order: OrderSnapshot; draft: boolean }> {
  const order = await loadOrder(db, workspaceId, orderId);
  if (typeof revision === "number") {
    const [row] = await db
      .select({ snapshot: purchaseOrderRevisionTable.snapshot })
      .from(purchaseOrderRevisionTable)
      .where(
        and(
          eq(purchaseOrderRevisionTable.orderId, order.id),
          eq(purchaseOrderRevisionTable.revision, revision),
        ),
      )
      .limit(1);
    if (!row) throw new HTTPException(404, { message: "Revision not found" });
    return { order: readSnapshot(row.snapshot), draft: false };
  }
  const released =
    revision === null && (isOpenStatus(order.status) || order.closedAt)
      ? await lastRevision(db, order.id)
      : null;
  if (released) {
    return { order: readSnapshot(released.snapshot), draft: false };
  }
  return {
    order: await buildSnapshot(db, order, await loadOrderLines(db, order.id)),
    draft: true,
  };
}

export async function renderOrderPdf(input: {
  workspaceId: string;
  orderId: string;
  revision?: number | "current" | null;
  prices: boolean;
  locale: string;
  paper?: PdfPaper;
}): Promise<RenderedPdf> {
  const { workspaceId, locale } = input;
  const [{ order, draft }, company, workspace] = await Promise.all([
    printedText(workspaceId, input.orderId, input.revision ?? null),
    loadCompanyProfile(db, workspaceId),
    workspacePrintInfo(workspaceId),
  ]);
  const spec = orderPdfSpec({
    order,
    company,
    prices: input.prices,
    draft,
    locale,
  });
  const bytes = await renderPdf(spec, {
    workspaceId: workspaceId,
    locale,
    workspaceName: workspace.name,
    timeZone: workspace.timeZone,
    paper: input.paper ?? workspace.paper ?? defaultPaper(locale),
  });
  return { bytes, fileName: pdfFileName(spec.fileName) };
}
