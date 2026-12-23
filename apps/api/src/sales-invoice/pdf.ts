import { compareDecimal } from "@margaya/apps";
import {
  addressLines,
  type CompanyProfile,
  loadCompanyProfile,
} from "../company-profile/service";
import db from "../database";
import { pdfTaxRows } from "../finance/sales-tax";
import { defaultPaper, pdfFileName, renderPdf } from "../pdf/render";
import { type RenderedPdf, workspacePrintInfo } from "../pdf/service";
import type { PdfBlock, PdfKeyValue, PdfPaper, PdfSpec } from "../pdf/spec";
import { printedAmount } from "../purchase-order/money";
import { hasTaxCodes } from "../sales/money";
import { loadInvoice, loadInvoiceLines } from "./core";
import {
  buildSnapshot,
  type InvoiceSnapshot,
  postalLines,
  sentSnapshot,
} from "./snapshot";

// The invoice as a PDF, for the customer. A sent one prints what was sent; a
// draft prints as it stands, marked as a draft. It has a route of its own
// because it prints prices.

/** A day as printed; days have no time zone. */
function day(value: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`));
}

const number = (value: string, locale: string, digits = 6) =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(
    value as unknown as number,
  );

export function invoicePdfSpec(input: {
  invoice: InvoiceSnapshot;
  company: CompanyProfile;
  /** False leaves every price and total off the page. */
  prices: boolean;
  status: "draft" | "sent" | "voided";
  locale: string;
}): PdfSpec {
  const { invoice, company, prices, locale } = input;
  const amount = (value: string, decimals?: number) =>
    printedAmount(value, invoice.currency, locale, decimals);

  const facts: PdfKeyValue[] = [
    {
      label: { t: "sales:invoices.pdf.from" },
      value: [
        company.displayName,
        ...addressLines(company),
        company.phone,
        company.email,
      ]
        .filter(Boolean)
        .join("\n"),
    },
    {
      label: { t: "sales:invoices.pdf.billTo" },
      value: [
        invoice.customer.name,
        ...postalLines(invoice.billTo),
        invoice.contact?.name,
        invoice.contact?.email,
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];
  const fact = (label: PdfKeyValue["label"], value: string | null) => {
    if (value) facts.push({ label, value });
  };
  // A credit note made from a return refers to the return.
  fact(
    invoice.kind === "credit_note"
      ? { t: "sales:invoices.fields.creditReference" }
      : { t: "sales:invoices.fields.customerPo" },
    invoice.customerPo,
  );
  fact({ t: "sales:invoices.fields.order" }, invoice.orderNumber);
  fact({ t: "sales:invoices.fields.job" }, invoice.jobNumber);
  fact({ t: "sales:invoices.pdf.ourTaxId" }, company.taxId);
  fact({ t: "sales:invoices.pdf.customerTaxId" }, invoice.customer.taxId);

  const discounts =
    prices &&
    invoice.lines.some((line) => compareDecimal(line.discountPercent, "0") > 0);
  const blocks: PdfBlock[] = [];
  if (input.status === "draft") {
    blocks.push({ type: "text", text: { t: "sales:invoices.pdf.draftNote" } });
  }
  if (input.status === "voided") {
    blocks.push({ type: "text", text: { t: "sales:invoices.pdf.voidNote" } });
  }
  blocks.push(
    { type: "keyValue", rows: facts, columns: 2 },
    { type: "heading", text: { t: "sales:invoices.lines.title" } },
    {
      type: "table",
      columns: [
        {
          header: { t: "sales:invoices.lines.description" },
          width: prices ? (discounts ? 0.38 : 0.5) : 0.8,
        },
        {
          header: { t: "sales:invoices.lines.quantity" },
          width: prices ? 0.16 : 0.2,
          align: "right",
        },
        ...(prices
          ? [
              {
                header: { t: "sales:invoices.lines.unitPrice" } as const,
                width: 0.17,
                align: "right" as const,
              },
              ...(discounts
                ? [
                    {
                      header: { t: "sales:invoices.lines.discount" } as const,
                      width: 0.12,
                      align: "right" as const,
                    },
                  ]
                : []),
              {
                header: { t: "sales:invoices.lines.amount" } as const,
                width: 0.17,
                align: "right" as const,
              },
            ]
          : []),
      ],
      rows: invoice.lines.map((line) => [
        [
          [line.itemNumber, line.description].filter(Boolean).join(" · "),
          line.customerPartNumber,
        ]
          .filter(Boolean)
          .join("\n"),
        [number(line.quantity, locale), line.unitCode]
          .filter(Boolean)
          .join(" "),
        ...(prices
          ? [
              amount(line.unitPrice, 6),
              ...(discounts
                ? [
                    compareDecimal(line.discountPercent, "0") > 0
                      ? `${number(line.discountPercent, locale, 3)} %`
                      : "",
                  ]
                : []),
              amount(line.amount),
            ]
          : []),
      ]),
      empty: { t: "sales:invoices.lines.empty" },
    },
  );
  if (prices) {
    const taxed =
      hasTaxCodes(invoice.taxes) || compareDecimal(invoice.taxPercent, "0") > 0;
    blocks.push({
      type: "totals",
      rows: [
        ...(taxed
          ? [
              {
                label: { t: "sales:invoices.totals.subtotal" } as const,
                value: amount(invoice.subtotal),
              },
              ...pdfTaxRows(
                invoice.taxes,
                {
                  label: {
                    t: "sales:invoices.totals.tax" as const,
                    values: { percent: number(invoice.taxPercent, locale, 3) },
                  },
                  value: amount(invoice.tax),
                },
                amount,
                (rate) => number(rate, locale, 3),
              ),
            ]
          : []),
        {
          label: { t: "sales:invoices.totals.total" },
          value: amount(invoice.total),
        },
      ],
    });
  }
  if (invoice.customerNotes) {
    blocks.push(
      { type: "heading", text: { t: "sales:invoices.pdf.notes" } },
      { type: "text", text: invoice.customerNotes },
    );
  }
  if (invoice.terms) {
    blocks.push(
      { type: "heading", text: { t: "sales:invoices.fields.terms" } },
      { type: "text", text: invoice.terms },
    );
  }
  return {
    title:
      invoice.kind === "credit_note"
        ? { t: "sales:invoices.pdf.creditNoteTitle" }
        : { t: "sales:invoices.pdf.title" },
    subtitle: `${invoice.number} · ${company.displayName}`,
    meta: [
      {
        label: { t: "sales:invoices.fields.invoiceDate" },
        value: day(invoice.invoiceDate, locale),
      },
      ...(invoice.kind === "credit_note"
        ? []
        : [
            {
              label: { t: "sales:invoices.fields.dueDate" as const },
              value: day(invoice.dueDate, locale),
            },
          ]),
    ],
    blocks,
    fileName: `${invoice.number}${input.status === "sent" ? "" : `-${input.status}`}`,
  };
}

export async function renderInvoicePdf(input: {
  workspaceId: string;
  invoiceId: string;
  prices: boolean;
  locale: string;
  paper?: PdfPaper;
}): Promise<RenderedPdf> {
  const { workspaceId, locale } = input;
  const row = await loadInvoice(db, workspaceId, input.invoiceId);
  const [invoice, company, workspace] = await Promise.all([
    sentSnapshot(row) ??
      loadInvoiceLines(db, row.id).then((lines) =>
        buildSnapshot(db, row, lines),
      ),
    loadCompanyProfile(db, workspaceId),
    workspacePrintInfo(workspaceId),
  ]);
  const spec = invoicePdfSpec({
    invoice,
    company,
    prices: input.prices,
    status:
      row.status === "draft" || row.status === "voided" ? row.status : "sent",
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
