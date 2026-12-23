import { compareDecimal } from "@margaya/apps";
import {
  addressLines,
  loadCompanyProfile,
} from "../../company-profile/service";
import db from "../../database";
import { defaultPaper, pdfFileName, renderPdf } from "../../pdf/render";
import { type RenderedPdf, workspacePrintInfo } from "../../pdf/service";
import type { PdfBlock, PdfKeyValue, PdfPaper, PdfSpec } from "../../pdf/spec";
import { printedAmount } from "../../purchase-order/money";
import { signedAmount } from "./credits";
import { type BillCaller, billDetail } from "./service";

// A supplier bill or a supplier's credit as a PDF, for our own file: what we
// entered, who approved it and when it was paid. Not the supplier's paper;
// that one is a file on the bill.

type Bill = Awaited<ReturnType<typeof billDetail>>;

/** A day as printed; days have no time zone. */
const day = (value: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`));

export function billPdfSpec(input: {
  bill: Bill;
  company: { name: string; address: string[] };
  locale: string;
}): PdfSpec {
  const { bill, company, locale } = input;
  const credit = bill.kind === "credit";
  const amount = (value: string, decimals?: number) =>
    printedAmount(value, bill.currency, locale, decimals);
  const number = (value: string) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(
      value as unknown as number,
    );
  const facts: PdfKeyValue[] = [
    {
      label: { t: "purchasing:bills.fields.supplier" },
      value: bill.supplierName,
    },
    {
      label: { t: "purchasing:bills.pdf.billedTo" },
      value: [company.name, ...company.address].join("\n"),
    },
  ];
  const fact = (label: PdfKeyValue["label"], value: string | null) => {
    if (value) facts.push({ label, value });
  };
  fact(
    credit
      ? { t: "purchasing:bills.credit.reference" }
      : { t: "purchasing:bills.fields.supplierReference" },
    bill.supplierReference,
  );
  fact(
    { t: "purchasing:bills.credit.ofBill" },
    bill.creditedBill?.number ?? null,
  );
  fact(
    { t: "purchasing:bills.credit.ofReturn" },
    bill.supplierReturn?.number ?? null,
  );
  fact(
    { t: "purchasing:bills.pdf.approvedBy" },
    bill.approvedAt ? bill.approvedByName : null,
  );
  fact(
    credit
      ? { t: "purchasing:bills.credit.usedOn" }
      : { t: "purchasing:bills.fields.paidOn" },
    bill.paidOn ? day(bill.paidOn, locale) : null,
  );
  const blocks: PdfBlock[] = [];
  if (bill.status === "void") {
    blocks.push({ type: "text", text: { t: "purchasing:bills.pdf.voidNote" } });
  } else if (bill.status !== "approved") {
    blocks.push({
      type: "text",
      text: { t: "purchasing:bills.pdf.draftNote" },
    });
  }
  blocks.push(
    { type: "keyValue", rows: facts, columns: 2 },
    { type: "heading", text: { t: "purchasing:bills.lines.title" } },
    {
      type: "table",
      columns: [
        { header: { t: "purchasing:bills.lines.line" }, width: 0.5 },
        {
          header: { t: "purchasing:bills.lines.quantity" },
          width: 0.14,
          align: "right",
        },
        {
          header: { t: "purchasing:bills.lines.unitPrice" },
          width: 0.18,
          align: "right",
        },
        {
          header: { t: "purchasing:bills.lines.amount" },
          width: 0.18,
          align: "right",
        },
      ],
      rows: bill.lines.map((line) => [
        [
          [line.itemNumber, line.description].filter(Boolean).join(" · "),
          line.orderNumber,
        ]
          .filter(Boolean)
          .join("\n"),
        number(line.quantity),
        amount(line.unitPrice, 6),
        amount(signedAmount(line)),
      ]),
      empty: { t: "purchasing:bills.pdf.noLines" },
    },
    {
      type: "totals",
      rows: [
        ...(bill.taxes.length > 0 || compareDecimal(bill.taxTotal, "0") !== 0
          ? [
              {
                label: { t: "purchasing:bills.totals.subtotal" } as const,
                value: amount(bill.subtotal),
              },
              ...bill.taxes.map((tax) => ({
                label: {
                  t: "purchasing:bills.totals.tax" as const,
                  values: {
                    code: tax.code ?? "",
                    rate: number(tax.taxRate),
                  },
                },
                value: amount(tax.tax),
              })),
            ]
          : []),
        {
          label: credit
            ? { t: "purchasing:bills.credit.total" }
            : { t: "purchasing:bills.totals.total" },
          value: amount(bill.total),
        },
        ...(bill.credits.some((one) => one.status === "approved")
          ? [
              {
                label: { t: "purchasing:bills.credit.toPay" } as const,
                value: amount(bill.toPay),
              },
            ]
          : []),
      ],
    },
  );
  if (bill.notes) {
    blocks.push(
      { type: "heading", text: { t: "purchasing:bills.fields.notes" } },
      { type: "text", text: bill.notes },
    );
  }
  return {
    title: credit
      ? { t: "purchasing:bills.credit.badge" }
      : { t: "purchasing:bills.pdf.title" },
    subtitle: `${bill.number} · ${bill.supplierName}`,
    meta: [
      {
        label: credit
          ? { t: "purchasing:bills.credit.date" }
          : { t: "purchasing:bills.fields.billDate" },
        value: day(bill.billDate, locale),
      },
      ...(bill.dueDate
        ? [
            {
              label: { t: "purchasing:bills.fields.dueDate" as const },
              value: day(bill.dueDate, locale),
            },
          ]
        : []),
    ],
    blocks,
    fileName: `${bill.number}${bill.status === "approved" ? "" : `-${bill.status}`}`,
  };
}

export async function renderBillPdf(input: {
  caller: BillCaller;
  billId: string;
  locale: string;
  paper?: PdfPaper;
}): Promise<RenderedPdf> {
  const { workspaceId } = input.caller;
  const [bill, company, workspace] = await Promise.all([
    billDetail(input.caller, input.billId),
    loadCompanyProfile(db, workspaceId),
    workspacePrintInfo(workspaceId),
  ]);
  const spec = billPdfSpec({
    bill,
    company: { name: company.displayName, address: addressLines(company) },
    locale: input.locale,
  });
  const bytes = await renderPdf(spec, {
    workspaceId,
    locale: input.locale,
    workspaceName: workspace.name,
    timeZone: workspace.timeZone,
    paper: input.paper ?? workspace.paper ?? defaultPaper(input.locale),
  });
  return { bytes, fileName: pdfFileName(spec.fileName) };
}
