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
import type {
  PdfBlock,
  PdfKeyValue,
  PdfPaper,
  PdfSpec,
  PdfValue,
} from "../pdf/spec";
import { printedAmount } from "../purchase-order/money";
import { hasTaxCodes, salesTaxBreakdown, salesTotals } from "../sales/money";
import { workspaceToday } from "../utils/timezone";
import { loadQuoteLines, type QuoteRow, quoteLabel } from "./core";
import {
  buildQuoteSnapshot,
  postalLines,
  type QuoteSnapshot,
  sentSnapshot,
  taxedBreaks,
} from "./snapshot";

// The quote as a PDF, for the customer. It prints what was sent, or a draft
// as it stands, marked as one. With prices only for people who may see them,
// decided per request; the customer always sees its own.

/** A day as printed; days have no time zone. */
function day(value: string | null, locale: string): string {
  if (!value) return "";
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`));
}

export function quotePdfSpec(input: {
  quote: QuoteSnapshot;
  company: CompanyProfile;
  /** False leaves every price and total off the page. */
  prices: boolean;
  draft: boolean;
  locale: string;
}): PdfSpec {
  const { quote, company, prices, locale } = input;
  const amount = (value: string, decimals?: number) =>
    printedAmount(value, quote.currency, locale, decimals);
  const printed = (value: string, digits = 6) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(
      value as unknown as number,
    );

  const companyLines = [
    company.displayName,
    ...addressLines(company),
    company.phone,
    company.email,
  ].filter(Boolean);
  const customerLines = [
    quote.customer.name,
    ...postalLines(quote.billTo).filter((line) => line !== quote.customer.name),
    quote.contact?.name,
    quote.contact?.email,
    quote.contact?.phone,
  ].filter(Boolean);
  const facts: PdfKeyValue[] = [
    { label: { t: "sales:quotes.pdf.from" }, value: companyLines.join("\n") },
    {
      label: { t: "sales:quotes.fields.customer" },
      value: customerLines.join("\n"),
    },
    {
      label: { t: "sales:quotes.fields.shipTo" },
      value: postalLines(quote.shipTo).join("\n"),
    },
    {
      label: { t: "sales:quotes.fields.reference" },
      value: quote.reference ?? "",
    },
    {
      label: { t: "sales:quotes.pdf.contact" },
      value: quote.owner
        ? [quote.owner.name, quote.owner.email].filter(Boolean).join("\n")
        : "",
    },
  ];
  if (company.taxId) {
    facts.push({
      label: { t: "sales:quotes.pdf.taxId" },
      value: company.taxId,
    });
  }

  // One row per quantity; the line's text stands on its first.
  const rows: PdfValue[][] = quote.lines.flatMap((line): PdfValue[][] => {
    const name = [
      [line.itemNumber, line.description].filter(Boolean).join(" · "),
      line.customerPartNumber,
      line.note,
    ]
      .filter(Boolean)
      .join("\n");
    if (line.noQuote) {
      return [
        [
          name,
          { t: "sales:quotes.lines.noQuote" },
          "",
          ...(prices ? ["", ""] : []),
        ],
      ];
    }
    return line.breaks.map((entry, index): PdfValue[] => [
      index === 0 ? name : "",
      line.kind === "charge"
        ? ""
        : `${printed(entry.quantity)}${line.unitCode ? ` ${line.unitCode}` : ""}`,
      entry.leadTimeDays === null
        ? ""
        : {
            t: "sales:quotes.pdf.leadTime",
            values: { count: entry.leadTimeDays },
          },
      ...(prices
        ? [
            compareDecimal(entry.discountPercent, "0", 3) > 0
              ? `${amount(entry.unitPrice, 6)}\n-${printed(entry.discountPercent, 3)}%`
              : amount(entry.unitPrice, 6),
            amount(entry.amount),
          ]
        : []),
    ]);
  });

  const blocks: PdfBlock[] = [];
  if (input.draft) {
    blocks.push({ type: "text", text: { t: "sales:quotes.pdf.draftNote" } });
  }
  blocks.push(
    { type: "keyValue", rows: facts, columns: 2 },
    { type: "heading", text: { t: "sales:quotes.lines.title" } },
    {
      type: "table",
      columns: [
        {
          header: { t: "sales:quotes.lines.item" },
          width: prices ? 0.4 : 0.6,
        },
        {
          header: { t: "sales:quotes.lines.quantity" },
          width: prices ? 0.14 : 0.2,
          align: "right",
        },
        {
          header: { t: "sales:quotes.lines.leadTime" },
          width: prices ? 0.14 : 0.2,
        },
        ...(prices
          ? [
              {
                header: { t: "sales:quotes.lines.unitPrice" } as const,
                width: 0.15,
                align: "right" as const,
              },
              {
                header: { t: "sales:quotes.lines.amount" } as const,
                width: 0.17,
                align: "right" as const,
              },
            ]
          : []),
      ],
      rows,
      empty: { t: "sales:quotes.lines.empty" },
    },
  );

  const quoted = quote.lines.filter((line) => !line.noQuote);
  const choices = quoted.some((line) => line.breaks.length > 1);
  if (prices && choices) {
    // Several quantities: the customer chooses, so no one total is right.
    blocks.push({
      type: "text",
      text: { t: "sales:quotes.pdf.chooseQuantity" },
    });
    const coded = hasTaxCodes(
      salesTaxBreakdown(
        quoted.flatMap(taxedBreaks),
        quote.taxPercent,
        quote.currency,
      ),
    );
    if (coded) {
      // The rates differ per line, so no one percent is right.
      blocks.push({ type: "text", text: { t: "sales:taxes.pdfByCode" } });
    } else if (Number(quote.taxPercent) !== 0) {
      blocks.push({
        type: "text",
        text: {
          t: "sales:quotes.pdf.taxOnTop",
          values: { percent: printed(quote.taxPercent, 3) },
        },
      });
    }
  } else if (prices) {
    const totals = salesTotals(
      quoted.flatMap(taxedBreaks),
      quote.taxPercent,
      quote.currency,
    );
    blocks.push({
      type: "keyValue",
      rows: [
        {
          label: { t: "sales:quotes.totals.subtotal" },
          value: amount(totals.subtotal),
        },
        ...pdfTaxRows(
          totals.taxes,
          {
            label: {
              t: "sales:quotes.totals.tax",
              values: { percent: printed(quote.taxPercent, 3) },
            },
            value: amount(totals.tax),
          },
          amount,
          (rate) => printed(rate, 3),
        ),
        {
          label: { t: "sales:quotes.totals.total" },
          value: amount(totals.total),
        },
      ],
      columns: 1,
    });
  }
  for (const [label, value] of [
    ["sales:quotes.fields.customerNotes", quote.customerNotes],
    ["sales:quotes.fields.terms", quote.terms],
  ] as const) {
    if (!value) continue;
    blocks.push(
      { type: "heading", text: { t: label } },
      { type: "text", text: value },
    );
  }
  return {
    title: { t: "sales:quotes.pdf.title" },
    subtitle: `${quoteLabel(quote)} · ${company.displayName}`,
    meta: [
      {
        label: { t: "sales:quotes.pdf.date" },
        value: day(quote.quoteDate, locale),
      },
      {
        label: { t: "sales:quotes.fields.expiresOn" },
        value: day(quote.expiresOn, locale),
      },
    ],
    blocks,
    fileName: `${quote.number}${quote.revision > 0 ? `-rev-${quote.revision}` : ""}${input.draft ? "-draft" : ""}`,
  };
}

export async function renderQuotePdf(input: {
  quote: QuoteRow;
  prices: boolean;
  locale: string;
  paper?: PdfPaper;
}): Promise<RenderedPdf> {
  const { quote: row, locale } = input;
  const sent = sentSnapshot(row);
  const [company, workspace] = await Promise.all([
    loadCompanyProfile(db, row.workspaceId),
    workspacePrintInfo(row.workspaceId),
  ]);
  const spec = quotePdfSpec({
    quote:
      sent ??
      (await buildQuoteSnapshot(
        db,
        row,
        await loadQuoteLines(db, row.id),
        await workspaceToday(row.workspaceId),
      )),
    company,
    prices: input.prices,
    draft: sent === null,
    locale,
  });
  const bytes = await renderPdf(spec, {
    workspaceId: row.workspaceId,
    locale,
    workspaceName: workspace.name,
    timeZone: workspace.timeZone,
    paper: input.paper ?? workspace.paper ?? defaultPaper(locale),
  });
  return { bytes, fileName: pdfFileName(spec.fileName) };
}
