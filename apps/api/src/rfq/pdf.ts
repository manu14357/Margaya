import { roundDecimal } from "@margaya/apps";
import { eq, inArray } from "drizzle-orm";
import { registerRecordPdfDocument } from "../app-record/registry";
import {
  addressLines,
  type CompanyProfile,
  loadCompanyProfile,
} from "../company-profile/service";
import db from "../database";
import {
  rfqLineTable,
  supplierContactTable,
  supplierTable,
} from "../database/schema";
import { defaultPaper, pdfFileName, renderPdf } from "../pdf/render";
import { type RenderedPdf, workspacePrintInfo } from "../pdf/service";
import type { PdfBlock, PdfKeyValue, PdfSpec } from "../pdf/spec";
import { itemNumber, lineNames } from "../purchase-order/snapshot";
import {
  RFQ_RECORD_TYPE,
  SUPPLIER_QUOTE_RECORD_TYPE,
} from "../purchasing/types";
import { loadQuote, loadQuoteLines, loadRfq, loadRfqLines } from "./core";

// A price request as a PDF: what is asked, with room for the supplier to
// write prices and lead times on paper. It is the same page for everyone who
// may read the request, because it holds nothing to hide: no prices, no
// internal notes and no word about the other suppliers. Sending a request
// attaches each supplier's own copy to the email.

export type RequestPrint = {
  number: string;
  title: string | null;
  dueDate: string | null;
  requiredDate: string | null;
  notes: string | null;
  /** Who it is for; null on the copy that names no supplier. */
  supplier: string[] | null;
  lines: {
    item: string | null;
    description: string;
    supplierPartNumber: string | null;
    quantities: string[];
    unitCode: string | null;
    note: string | null;
  }[];
};

/** Days have no time zone: noon is the same day nearly everywhere. */
const day = (value: string | null) =>
  value ? { date: new Date(`${value}T12:00:00Z`) } : "";

export function requestPdfSpec(input: {
  request: RequestPrint;
  company: CompanyProfile;
}): PdfSpec {
  const { request, company } = input;
  const facts: PdfKeyValue[] = [
    {
      label: { t: "purchasing:orders.pdf.from" },
      value: [
        company.displayName,
        ...addressLines(company),
        company.phone,
        company.email,
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];
  if (request.supplier) {
    facts.push({
      label: { t: "purchasing:quotes.form.supplier" },
      value: request.supplier.join("\n"),
    });
  }
  const blocks: PdfBlock[] = [
    { type: "keyValue", rows: facts, columns: 2 },
    { type: "text", text: { t: "purchasing:quotes.pdf.intro" } },
    { type: "heading", text: { t: "purchasing:quotes.lines.title" } },
    {
      type: "table",
      columns: [
        { header: { t: "purchasing:quotes.lines.item" }, width: 0.42 },
        {
          header: { t: "purchasing:quotes.lines.quantity" },
          width: 0.14,
          align: "right",
        },
        { header: { t: "purchasing:quotes.lines.unit" }, width: 0.1 },
        {
          header: { t: "purchasing:quotes.lines.unitPrice" },
          width: 0.17,
          align: "right",
        },
        {
          header: { t: "purchasing:quotes.lines.leadTimeShort" },
          width: 0.17,
          align: "right",
        },
      ],
      // Each quantity has a row of its own, with room for its price.
      rows: request.lines.flatMap((line) =>
        (line.quantities.length > 0 ? line.quantities : [null]).map(
          (asked, index) => [
            index === 0
              ? [
                  [line.item, line.description].filter(Boolean).join(" · "),
                  line.supplierPartNumber,
                  line.note,
                ]
                  .filter(Boolean)
                  .join("\n")
              : "",
            asked === null ? "" : { number: roundDecimal(asked) },
            asked === null ? "" : (line.unitCode ?? ""),
            "",
            "",
          ],
        ),
      ),
    },
  ];
  if (request.notes) {
    blocks.push(
      { type: "heading", text: { t: "purchasing:orders.pdf.notes" } },
      { type: "text", text: request.notes },
    );
  }
  return {
    title: { t: "purchasing:quotes.pdf.title" },
    subtitle: [request.number, request.title].filter(Boolean).join(" · "),
    meta: [
      {
        label: { t: "purchasing:quotes.form.dueDate" },
        value: day(request.dueDate),
      },
      {
        label: { t: "purchasing:quotes.form.requiredDate" },
        value: day(request.requiredDate),
      },
    ],
    blocks,
    fileName: request.number,
  };
}

/** A request's own lines, or one supplier's copy of them. */
type Source = { rfqId: string } | { quoteId: string };

type AskedLine = {
  itemId: string | null;
  unitId: string | null;
  description: string;
  supplierPartNumber: string | null;
  quantities: string[];
  note: string | null;
};

async function printed(
  workspaceId: string,
  source: Source,
): Promise<RequestPrint> {
  const quote =
    "quoteId" in source
      ? await loadQuote(db, workspaceId, source.quoteId)
      : null;
  const rfqId = "rfqId" in source ? source.rfqId : quote?.rfqId;
  const rfq = rfqId ? await loadRfq(db, workspaceId, rfqId) : null;
  let lines: AskedLine[] = [];
  let supplier: string[] | null = null;
  if (quote) {
    const [[who], quoted] = await Promise.all([
      db
        .select({
          name: supplierTable.name,
          contact: supplierContactTable.name,
          email: supplierContactTable.email,
        })
        .from(supplierTable)
        .leftJoin(
          supplierContactTable,
          eq(supplierContactTable.id, quote.contactId ?? ""),
        )
        .where(eq(supplierTable.id, quote.supplierId)),
      loadQuoteLines(db, [quote.id]),
    ]);
    supplier = [who?.name, who?.contact, who?.email].filter(
      (value): value is string => Boolean(value),
    );
    const asked = quoted.flatMap((line) => line.rfqLineId ?? []);
    const notes = new Map(
      asked.length > 0
        ? (
            await db
              .select({ id: rfqLineTable.id, note: rfqLineTable.note })
              .from(rfqLineTable)
              .where(inArray(rfqLineTable.id, asked))
          ).map((line) => [line.id, line.note])
        : [],
    );
    lines = quoted.map((line) => ({
      ...line,
      quantities: line.prices.map((price) => price.quantity),
      note: notes.get(line.rfqLineId ?? "") ?? null,
    }));
  }
  // Before it is sent, a supplier's copy has no lines of its own yet.
  if (lines.length === 0 && rfq) {
    lines = (await loadRfqLines(db, rfq.id)).map((line) => ({
      ...line,
      supplierPartNumber: null,
    }));
  }
  const { items, units } = await lineNames(db, lines);
  return {
    number: rfq?.number ?? quote?.number ?? "",
    title: rfq?.title ?? null,
    dueDate: rfq?.dueDate ?? null,
    requiredDate: rfq?.requiredDate ?? null,
    notes: rfq?.supplierNotes ?? null,
    supplier,
    lines: lines.map((line) => {
      const item = line.itemId ? items.get(line.itemId) : undefined;
      return {
        item: item ? itemNumber(item) : null,
        description: line.description,
        supplierPartNumber: line.supplierPartNumber,
        quantities: line.quantities,
        unitCode: line.unitId ? (units.get(line.unitId) ?? null) : null,
        note: line.note,
      };
    }),
  };
}

async function build(workspaceId: string, source: Source): Promise<PdfSpec> {
  const [request, company] = await Promise.all([
    printed(workspaceId, source),
    loadCompanyProfile(db, workspaceId),
  ]);
  return requestPdfSpec({ request, company });
}

const KEY = "request";
registerRecordPdfDocument(RFQ_RECORD_TYPE, {
  key: KEY,
  build: ({ workspaceId }, rfqId) => build(workspaceId, { rfqId }),
});
registerRecordPdfDocument(SUPPLIER_QUOTE_RECORD_TYPE, {
  key: KEY,
  build: ({ workspaceId }, quoteId) => build(workspaceId, { quoteId }),
});

/** One supplier's copy, for the email to them. */
export async function renderRequestPdf(input: {
  workspaceId: string;
  quoteId: string;
  locale: string;
}): Promise<RenderedPdf> {
  const { workspaceId, locale } = input;
  const [spec, workspace] = await Promise.all([
    build(workspaceId, input),
    workspacePrintInfo(workspaceId),
  ]);
  const bytes = await renderPdf(spec, {
    workspaceId: workspaceId,
    locale,
    workspaceName: workspace.name,
    timeZone: workspace.timeZone,
    paper: workspace.paper ?? defaultPaper(locale),
  });
  return { bytes, fileName: pdfFileName(spec.fileName) };
}
