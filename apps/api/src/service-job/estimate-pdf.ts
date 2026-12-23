import { compareDecimal } from "@margaya/apps";
import {
  addressLines,
  type CompanyProfile,
  loadCompanyProfile,
} from "../company-profile/service";
import db from "../database";
import { defaultPaper, pdfFileName, renderPdf } from "../pdf/render";
import { type RenderedPdf, workspacePrintInfo } from "../pdf/service";
import type { PdfKeyValue, PdfPaper, PdfSpec } from "../pdf/spec";
import { printedAmount } from "../purchase-order/money";
import { buildEstimate, type EstimateSnapshot, estimateOf } from "./estimate";
import type { ServiceJobRow } from "./service";

// The estimate as a PDF, for the customer. One that was sent prints what was
// sent. It has routes of its own because it prints prices.

const number = (value: string, locale: string, digits = 6) =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(
    value as unknown as number,
  );

export const unitText = (unit: {
  name: string;
  serialNumber: string | null;
}): string => [unit.name, unit.serialNumber].filter(Boolean).join(" · ");

export const companyText = (company: CompanyProfile): string =>
  [company.displayName, ...addressLines(company), company.phone, company.email]
    .filter(Boolean)
    .join("\n");

export function estimatePdfSpec(input: {
  estimate: EstimateSnapshot;
  company: CompanyProfile;
  draft: boolean;
  locale: string;
}): PdfSpec {
  const { estimate, company, locale } = input;
  const amount = (value: string, decimals?: number) =>
    printedAmount(value, estimate.currency, locale, decimals);
  const facts: PdfKeyValue[] = [
    {
      label: { t: "service:jobs.estimate.pdf.from" },
      value: companyText(company),
    },
    {
      label: { t: "service:jobs.estimate.pdf.for" },
      value: [estimate.customer.name, estimate.contact]
        .filter(Boolean)
        .join("\n"),
    },
  ];
  const fact = (label: PdfKeyValue["label"], value: string | null) => {
    if (value) facts.push({ label, value });
  };
  fact(
    { t: "service:jobs.fields.unit" },
    estimate.unit && unitText(estimate.unit),
  );
  fact(
    { t: "service:jobs.fields.customerReference" },
    estimate.customerReference,
  );
  const taxed = compareDecimal(estimate.taxPercent, "0") > 0;
  return {
    title: { t: "service:jobs.estimate.pdf.title" },
    subtitle: `${estimate.number} · ${company.displayName}`,
    meta: [
      {
        label: { t: "service:jobs.estimate.pdf.date" },
        value: new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeZone: "UTC",
        }).format(new Date(`${estimate.date}T00:00:00Z`)),
      },
    ],
    blocks: [
      ...(input.draft
        ? [
            {
              type: "text" as const,
              text: { t: "service:jobs.estimate.pdf.draftNote" as const },
            },
          ]
        : []),
      { type: "keyValue", rows: facts, columns: 2 },
      ...(
        [
          ["service:jobs.fields.problem", estimate.problem],
          ["service:jobs.fields.findings", estimate.findings],
        ] as const
      ).flatMap(([label, text]) =>
        text
          ? [
              { type: "heading" as const, text: { t: label } },
              { type: "text" as const, text },
            ]
          : [],
      ),
      { type: "heading", text: { t: "service:jobs.estimate.pdf.lines" } },
      {
        type: "table",
        columns: [
          { header: { t: "service:jobs.lines.description" }, width: 0.5 },
          {
            header: { t: "service:jobs.lines.quantity" },
            width: 0.14,
            align: "right",
          },
          {
            header: { t: "service:jobs.lines.unitPrice" },
            width: 0.18,
            align: "right",
          },
          {
            header: { t: "service:jobs.lines.amount" },
            width: 0.18,
            align: "right",
          },
        ],
        rows: estimate.lines.map((line) => [
          line.description,
          number(line.quantity, locale),
          amount(line.unitPrice, 6),
          amount(line.amount),
        ]),
        empty: { t: "service:jobs.estimate.empty" },
      },
      {
        type: "keyValue",
        columns: 1,
        rows: [
          ...(taxed
            ? [
                {
                  label: { t: "service:jobs.totals.subtotal" as const },
                  value: amount(estimate.subtotal),
                },
                {
                  label: {
                    t: "service:jobs.totals.tax" as const,
                    values: { percent: number(estimate.taxPercent, locale, 3) },
                  },
                  value: amount(estimate.tax),
                },
              ]
            : []),
          {
            label: { t: "service:jobs.totals.total" },
            value: amount(estimate.total),
          },
        ],
      },
      {
        type: "text",
        text: {
          t:
            estimate.billing === "fixed"
              ? "service:jobs.estimate.pdf.fixedNote"
              : "service:jobs.estimate.pdf.timeNote",
        },
      },
      ...(estimate.terms
        ? [
            {
              type: "heading" as const,
              text: { t: "service:jobs.estimate.pdf.terms" as const },
            },
            { type: "text" as const, text: estimate.terms },
          ]
        : []),
    ],
    fileName: `${estimate.number}-estimate`,
  };
}

/** The estimate with the customer, else the one being prepared. */
export async function renderEstimatePdf(input: {
  job: ServiceJobRow;
  locale: string;
  paper?: PdfPaper;
}): Promise<RenderedPdf> {
  const { job, locale } = input;
  const sent = estimateOf(job);
  const [estimate, company, workspace] = await Promise.all([
    sent ?? buildEstimate(db, job),
    loadCompanyProfile(db, job.workspaceId),
    workspacePrintInfo(job.workspaceId),
  ]);
  const spec = estimatePdfSpec({ estimate, company, draft: !sent, locale });
  const bytes = await renderPdf(spec, {
    workspaceId: job.workspaceId,
    locale,
    workspaceName: workspace.name,
    timeZone: workspace.timeZone,
    paper: input.paper ?? workspace.paper ?? defaultPaper(locale),
  });
  return { bytes, fileName: pdfFileName(spec.fileName) };
}
