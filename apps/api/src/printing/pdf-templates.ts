import type { AppKey } from "@margaya/apps";
import { and, desc, eq } from "drizzle-orm";
import type { Context } from "hono";
import { assertRecordAccess } from "../app-record/access";
import { getAppRecordType } from "../app-record/registry";
import db from "../database";
import {
  changeRequestTable,
  inspectionLotTable,
  inventoryDocumentTable,
  itemTable,
  type PdfTemplateSettings,
  pdfTemplateTable,
  purchaseOrderTable,
  qualityIssueTable,
  salesInvoiceTable,
  salesOrderTable,
  salesQuoteTable,
  serviceJobTable,
  serviceReturnTable,
  supplierCarTable,
  supplierQuoteTable,
  workInstructionTable,
  workOrderTable,
} from "../database/schema";
import { findRecordPdfDocument, renderRecordPdf } from "../pdf/service";
import {
  DEFAULT_PDF_LAYOUT,
  MAX_FOOTER_TEXT,
  MAX_HEADER_TEXT,
  MAX_SECTION_TITLE,
  PDF_ACCENT_KEYS,
  PDF_FONTS,
  type PdfAccent,
  type PdfFont,
  type PdfLayout,
  type PdfOutline,
  setPdfTemplateLoader,
  withPdfTemplate,
} from "../pdf/template";
import { renderOrderPdf } from "../purchase-order/pdf";
import { maySeePrices } from "../purchasing/platform";
import { renderRequestPdf } from "../rfq/pdf";
import { maySeeSalesPrices } from "../sales/platform";
import { renderInvoicePdf } from "../sales-invoice/pdf";
import { renderConfirmation } from "../sales-order/pdf";
import { renderQuotePdf } from "../sales-quote/pdf";
import { renderEstimatePdf } from "../service-job/estimate-pdf";
import { loadServiceJob } from "../service-job/service";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { publishPrintingChange } from "./types";

// PDF layouts per workspace: one default for every document, and an own
// layout for any document that needs one. Stored as data (pdf_template)
// and read by the one renderer (pdf/template.ts). The editor's preview runs
// the real document code on the newest record of that kind the person may
// see, with the draft layout, and answers the sections and columns that
// document has; without such a record it shows a plain sample.

export const DEFAULT_DOCUMENT = "default";

type Sample = (input: {
  c: Context;
  workspaceId: string;
  recordId: string;
  locale: string;
}) => Promise<unknown>;

type DocumentDefinition = {
  id: string;
  /** The title key the document prints with: how the renderer finds it. */
  titleKey: string;
  appKey: AppKey;
  sample?: {
    recordType: string;
    /** The newest rows of the workspace, newest first. */
    candidates: (workspaceId: string) => Promise<string[]>;
    /**
     * A right the document needs on top of the record's own (seeing prices,
     * reading the bill of materials). Without it: the plain sample.
     */
    may?: (c: Context) => Promise<boolean>;
    render: Sample;
  };
};

const newest =
  (table: { id: unknown; workspaceId: unknown; createdAt: unknown }) =>
  async (workspaceId: string): Promise<string[]> => {
    // biome-ignore lint/suspicious/noExplicitAny: each table has these three columns
    const t = table as any;
    const rows: { id: string }[] = await db
      .select({ id: t.id })
      .from(t)
      .where(eq(t.workspaceId, workspaceId))
      .orderBy(desc(t.createdAt))
      .limit(8);
    return rows.map((row) => row.id);
  };

/** A registered record PDF, drawn as the stored copy would be. */
const recordDocument =
  (recordType: string, key: string): Sample =>
  async ({ c, workspaceId, recordId, locale }) => {
    const document = findRecordPdfDocument(recordType, key);
    if (!document) throw new Error("No such document");
    if (
      document.permission &&
      !(await hasWorkspacePermission(c, document.permission))
    ) {
      throw new Error("Missing a right this document needs");
    }
    const { viewer } = await assertRecordAccess(c, {
      workspaceId,
      recordType,
      recordId,
      need: "read",
    });
    return renderRecordPdf({ document, viewer, recordId, recordType, locale });
  };

const registry = (
  id: string,
  titleKey: string,
  appKey: AppKey,
  recordType: string,
  key: string,
  table: Parameters<typeof newest>[0],
): DocumentDefinition => ({
  id,
  titleKey,
  appKey,
  sample: {
    recordType,
    candidates: newest(table),
    render: recordDocument(recordType, key),
  },
});

export const PDF_DOCUMENTS: readonly DocumentDefinition[] = [
  {
    id: "quote",
    titleKey: "sales:quotes.pdf.title",
    appKey: "sales",
    sample: {
      recordType: "sales_quote",
      candidates: newest(salesQuoteTable),
      render: async ({ c, workspaceId, recordId, locale }) => {
        const [quote] = await db
          .select()
          .from(salesQuoteTable)
          .where(
            and(
              eq(salesQuoteTable.id, recordId),
              eq(salesQuoteTable.workspaceId, workspaceId),
            ),
          )
          .limit(1);
        if (!quote) throw new Error("No quote");
        return renderQuotePdf({
          quote,
          prices: await maySeeSalesPrices(c),
          locale,
        });
      },
    },
  },
  {
    id: "sales_order",
    titleKey: "sales:orders.pdf.title",
    appKey: "sales",
    sample: {
      recordType: "sales_order",
      candidates: newest(salesOrderTable),
      render: async ({ c, workspaceId, recordId, locale }) =>
        renderConfirmation({
          workspaceId,
          orderId: recordId,
          locale,
          prices: await maySeeSalesPrices(c),
        }),
    },
  },
  {
    id: "packing_slip",
    titleKey: "sales:orders.pdf.slipTitle",
    appKey: "sales",
  },
  {
    id: "invoice",
    titleKey: "sales:invoices.pdf.title",
    appKey: "sales",
    sample: {
      recordType: "sales_invoice",
      candidates: newest(salesInvoiceTable),
      render: async ({ c, workspaceId, recordId, locale }) =>
        renderInvoicePdf({
          workspaceId,
          invoiceId: recordId,
          locale,
          prices: await maySeeSalesPrices(c),
        }),
    },
  },
  {
    id: "purchase_order",
    titleKey: "purchasing:orders.pdf.title",
    appKey: "purchasing",
    sample: {
      recordType: "purchase_order",
      candidates: newest(purchaseOrderTable),
      render: async ({ c, workspaceId, recordId, locale }) =>
        renderOrderPdf({
          workspaceId,
          orderId: recordId,
          locale,
          prices: await maySeePrices(c),
        }),
    },
  },
  {
    id: "quote_request",
    titleKey: "purchasing:quotes.pdf.title",
    appKey: "purchasing",
    sample: {
      recordType: "supplier_quote",
      candidates: newest(supplierQuoteTable),
      render: async ({ workspaceId, recordId, locale }) =>
        renderRequestPdf({ workspaceId, quoteId: recordId, locale }),
    },
  },
  {
    id: "service_estimate",
    titleKey: "service:jobs.estimate.pdf.title",
    appKey: "service",
    sample: {
      recordType: "service_job",
      candidates: newest(serviceJobTable),
      // An estimate is all prices: without the right to see them there is
      // nothing of it to show.
      may: maySeeSalesPrices,
      render: async ({ workspaceId, recordId, locale }) =>
        renderEstimatePdf({
          job: await loadServiceJob(db, workspaceId, recordId),
          locale,
        }),
    },
  },
  registry(
    "service_report",
    "service:jobs.report.title",
    "service",
    "service_job",
    "report",
    serviceJobTable,
  ),
  registry(
    "service_return",
    "service:returns.pdf.title",
    "service",
    "service_return",
    "return-slip",
    serviceReturnTable,
  ),
  registry(
    "ncr",
    "quality:report.title",
    "quality",
    "quality_issue",
    "report",
    qualityIssueTable,
  ),
  registry(
    "inspection_report",
    "quality:lots.report.title",
    "quality",
    "inspection_lot",
    "report",
    inspectionLotTable,
  ),
  registry(
    "supplier_car",
    "quality:scar.pdf.title",
    "quality",
    "supplier_car",
    "report",
    supplierCarTable,
  ),
  registry(
    "certificate",
    "quality:coc.title",
    "quality",
    "work_order",
    "certificate",
    workOrderTable,
  ),
  registry(
    "traveler",
    "production:orders.traveler.title",
    "production",
    "work_order",
    "traveler",
    workOrderTable,
  ),
  {
    id: "production_record",
    titleKey: "production:records.title",
    appKey: "production",
  },
  registry(
    "work_instruction",
    "production:instructions.pdf.title",
    "production",
    "work_instruction",
    "instruction",
    workInstructionTable,
  ),
  registry(
    "item_sheet",
    "pdf:itemSheet.title",
    "items",
    "item",
    "sheet",
    itemTable,
  ),
  registry("bom", "pdf:bom.title", "items", "item", "bom", itemTable),
  registry(
    "change_request",
    "changeRequests:pdf.title",
    "items",
    "change_request",
    "summary",
    changeRequestTable,
  ),
  registry(
    "stock_receipt",
    "inventory:documents.pdf.receipt",
    "inventory",
    "inventory_document",
    "receipt",
    inventoryDocumentTable,
  ),
  registry(
    "stock_issue",
    "inventory:documents.pdf.issueSlip",
    "inventory",
    "inventory_document",
    "issue-slip",
    inventoryDocumentTable,
  ),
  registry(
    "stock_packing_slip",
    "inventory:documents.pdf.packingSlip",
    "inventory",
    "inventory_document",
    "packing-slip",
    inventoryDocumentTable,
  ),
];

const BY_ID = new Map(PDF_DOCUMENTS.map((document) => [document.id, document]));
const BY_TITLE = new Map(
  PDF_DOCUMENTS.map((document) => [document.titleKey, document.id]),
);

export function pdfDocument(id: string) {
  return BY_ID.get(id);
}

export type PdfTemplateRow = typeof pdfTemplateTable.$inferSelect;

/** Stored settings made safe: unknown accents and fonts fall back. */
export function cleanSettings(
  settings: PdfTemplateSettings | null | undefined,
): Required<PdfTemplateSettings> & { font: PdfFont } {
  const accent = PDF_ACCENT_KEYS.includes(settings?.accent as PdfAccent)
    ? (settings?.accent as PdfAccent)
    : "slate";
  const font = (PDF_FONTS as readonly string[]).includes(settings?.font ?? "")
    ? (settings?.font as PdfFont)
    : "sans";
  const text = (value: string | null | undefined, max: number) => {
    const trimmed = value?.trim() ?? "";
    return trimmed ? trimmed.slice(0, max) : null;
  };
  const keys = (values: string[] | undefined) =>
    [
      ...new Set((values ?? []).filter((v) => /^[\w:.-]{1,120}$/.test(v))),
    ].slice(0, 100);
  const titles: Record<string, string> = {};
  for (const [key, value] of Object.entries(settings?.sectionTitles ?? {})) {
    const title =
      typeof value === "string" ? text(value, MAX_SECTION_TITLE) : null;
    if (title && keys([key]).length === 1 && Object.keys(titles).length < 100) {
      titles[key] = title.replace(/\s+/g, " ");
    }
  }
  return {
    accent,
    font,
    showLogo: settings?.showLogo !== false,
    showWatermark: settings?.showWatermark !== false,
    headerText: text(settings?.headerText, MAX_HEADER_TEXT),
    footerText: text(settings?.footerText, MAX_FOOTER_TEXT),
    hiddenSections: keys(settings?.hiddenSections),
    hiddenColumns: keys(settings?.hiddenColumns),
    sectionTitles: titles,
    sectionOrder: keys(settings?.sectionOrder),
  };
}

export function toLayout(
  settings: PdfTemplateSettings | null | undefined,
  logo: Uint8Array | null,
  watermark: Uint8Array | null = null,
): PdfLayout {
  const clean = cleanSettings(settings);
  return {
    accent: clean.accent as PdfAccent,
    font: clean.font as PdfFont,
    logo: clean.showLogo ? logo : null,
    watermark: clean.showWatermark ? watermark : null,
    headerText: clean.headerText,
    footerText: clean.footerText,
    hiddenSections: new Set(clean.hiddenSections),
    hiddenColumns: new Set(clean.hiddenColumns),
    sectionTitles: new Map(Object.entries(clean.sectionTitles)),
    sectionOrder: clean.sectionOrder,
  };
}

export async function loadPdfTemplates(workspaceId: string) {
  return db
    .select()
    .from(pdfTemplateTable)
    .where(eq(pdfTemplateTable.workspaceId, workspaceId));
}

/** The layout a document prints with (the renderer's loader). */
export async function layoutForDocument(
  workspaceId: string,
  titleKey: string,
): Promise<PdfLayout | null> {
  const rows = await loadPdfTemplates(workspaceId);
  if (rows.length === 0) return null;
  const fallback = rows.find((row) => row.document === DEFAULT_DOCUMENT);
  const documentId = BY_TITLE.get(titleKey);
  const own = documentId
    ? rows.find((row) => row.document === documentId)
    : undefined;
  const chosen = own ?? fallback;
  if (!chosen) return null;
  const logo = fallback?.logoData ? new Uint8Array(fallback.logoData) : null;
  const watermark = fallback?.watermarkData
    ? new Uint8Array(fallback.watermarkData)
    : null;
  return toLayout(chosen.settings, logo, watermark);
}

setPdfTemplateLoader(layoutForDocument);

export async function savePdfTemplate(input: {
  workspaceId: string;
  userId: string;
  document: string;
  settings: PdfTemplateSettings;
}) {
  const settings = cleanSettings(input.settings);
  await db
    .insert(pdfTemplateTable)
    .values({
      workspaceId: input.workspaceId,
      document: input.document,
      settings,
      updatedBy: input.userId,
    })
    .onConflictDoUpdate({
      target: [pdfTemplateTable.workspaceId, pdfTemplateTable.document],
      set: { settings, updatedBy: input.userId, updatedAt: new Date() },
    });
  publishPrintingChange({
    workspaceId: input.workspaceId,
    userId: input.userId,
    recordType: "pdf_template",
    recordId: input.document,
    action: "updated",
    name: input.document,
  });
}

/** A document goes back to the default layout; the default goes back to plain. */
export async function resetPdfTemplate(input: {
  workspaceId: string;
  userId: string;
  document: string;
}) {
  if (input.document === DEFAULT_DOCUMENT) {
    await db
      .update(pdfTemplateTable)
      .set({ settings: {}, updatedBy: input.userId, updatedAt: new Date() })
      .where(
        and(
          eq(pdfTemplateTable.workspaceId, input.workspaceId),
          eq(pdfTemplateTable.document, DEFAULT_DOCUMENT),
        ),
      );
  } else {
    await db
      .delete(pdfTemplateTable)
      .where(
        and(
          eq(pdfTemplateTable.workspaceId, input.workspaceId),
          eq(pdfTemplateTable.document, input.document),
        ),
      );
  }
  publishPrintingChange({
    workspaceId: input.workspaceId,
    userId: input.userId,
    recordType: "pdf_template",
    recordId: input.document,
    action: "deleted",
    name: input.document,
  });
}

export type LogoSlot = "logo" | "watermark";

export async function savePdfLogo(input: {
  workspaceId: string;
  userId: string;
  mimeType: string | null;
  bytes: Buffer | null;
  slot?: LogoSlot;
}) {
  const picture =
    input.slot === "watermark"
      ? { watermarkMimeType: input.mimeType, watermarkData: input.bytes }
      : { logoMimeType: input.mimeType, logoData: input.bytes };
  await db
    .insert(pdfTemplateTable)
    .values({
      workspaceId: input.workspaceId,
      document: DEFAULT_DOCUMENT,
      settings: {},
      ...picture,
      updatedBy: input.userId,
    })
    .onConflictDoUpdate({
      target: [pdfTemplateTable.workspaceId, pdfTemplateTable.document],
      set: { ...picture, updatedBy: input.userId, updatedAt: new Date() },
    });
  publishPrintingChange({
    workspaceId: input.workspaceId,
    userId: input.userId,
    recordType: "pdf_template",
    recordId: DEFAULT_DOCUMENT,
    action: "updated",
    name: DEFAULT_DOCUMENT,
  });
}

export async function loadPdfLogo(
  workspaceId: string,
  slot: LogoSlot = "logo",
) {
  const [row] = await db
    .select({
      logoMimeType: pdfTemplateTable.logoMimeType,
      logoData: pdfTemplateTable.logoData,
      watermarkMimeType: pdfTemplateTable.watermarkMimeType,
      watermarkData: pdfTemplateTable.watermarkData,
    })
    .from(pdfTemplateTable)
    .where(
      and(
        eq(pdfTemplateTable.workspaceId, workspaceId),
        eq(pdfTemplateTable.document, DEFAULT_DOCUMENT),
      ),
    )
    .limit(1);
  const [mimeType, data] =
    slot === "watermark"
      ? [row?.watermarkMimeType, row?.watermarkData]
      : [row?.logoMimeType, row?.logoData];
  return data && mimeType ? { mimeType, data } : null;
}

export type PdfPreview = {
  pdf: Buffer;
  outline: PdfOutline;
  /** The record the preview was drawn from; null for the plain sample. */
  recordId: string | null;
  recordLabel: string | null;
};

/**
 * Draws `document` with a draft layout: the newest record of its kind the
 * person may see, through the document's own code; else null.
 */
export async function previewDocument(input: {
  c: Context;
  workspaceId: string;
  document: string;
  layout: PdfLayout;
  locale: string;
}): Promise<PdfPreview | null> {
  const definition = BY_ID.get(input.document);
  const sample = definition?.sample;
  if (!sample || (sample.may && !(await sample.may(input.c)))) return null;
  for (const recordId of await sample.candidates(input.workspaceId)) {
    try {
      // The person's own rights decide which records may be drawn.
      await assertRecordAccess(input.c, {
        workspaceId: input.workspaceId,
        recordType: sample.recordType,
        recordId,
        need: "read",
      });
      const { result, outline } = await withPdfTemplate(input.layout, () =>
        sample.render({
          c: input.c,
          workspaceId: input.workspaceId,
          recordId,
          locale: input.locale,
        }),
      );
      const bytes = (result as { bytes?: Buffer } | null)?.bytes;
      if (!bytes || !outline) continue;
      const summary = (
        await getAppRecordType(sample.recordType)?.load(input.workspaceId, [
          recordId,
        ])
      )?.get(recordId);
      return {
        pdf: bytes,
        outline,
        recordId,
        recordLabel: summary?.number ?? summary?.title ?? null,
      };
    } catch {
      // Not readable for this person, or not this kind of document: next.
    }
  }
  return null;
}

export { DEFAULT_PDF_LAYOUT };
