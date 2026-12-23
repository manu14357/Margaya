import { eq } from "drizzle-orm";
import {
  type RecordPdfDocument,
  type RecordViewer,
  recordPdfDocuments,
} from "../app-record/registry";
import db from "../database";
import {
  userTable,
  workspaceCompanyProfileTable,
  workspaceTable,
} from "../database/schema";
import { withSignatureManifest } from "../signature/pdf";
import { toPdfPaper, workspacePaperSize } from "./paper";
import { defaultPaper, pdfFileName, renderPdf } from "./render";
import type { PdfPaper, PdfSpec } from "./spec";
import { NOTE_HEADING } from "./template";
import { pdfLocale } from "./text";

// Builds and renders one record's PDF document. The caller has already
// checked access (the route through the app-record gate; storeRecordPdf's
// callers by acting inside their own checked request).

export type RenderedPdf = { bytes: Buffer; fileName: string };

export function findRecordPdfDocument(
  recordType: string,
  key: string,
): RecordPdfDocument | undefined {
  return recordPdfDocuments(recordType).find(
    (document) => document.key === key,
  );
}

/**
 * The workspace's name and time zone, printed in footers, and the paper its
 * documents print on (Settings → General; null while it has no locale, then
 * the reader's language decides).
 */
export async function workspacePrintInfo(workspaceId: string) {
  const [row] = await db
    .select({
      name: workspaceTable.name,
      timeZone: workspaceTable.timezone,
      paperSize: workspaceCompanyProfileTable.paperSize,
    })
    .from(workspaceTable)
    .leftJoin(
      workspaceCompanyProfileTable,
      eq(workspaceCompanyProfileTable.workspaceId, workspaceTable.id),
    )
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  const timeZone = row?.timeZone || "UTC";
  return {
    name: row?.name ?? "",
    timeZone,
    paper: toPdfPaper(
      workspacePaperSize({ paperSize: row?.paperSize, timeZone }),
    ),
  };
}

/** A person's saved interface language, for PDFs made outside a request. */
/** The person's language for a document; the default for nobody. */
export async function userLocale(userId: string | null): Promise<string> {
  if (!userId) return pdfLocale(null);
  const [row] = await db
    .select({ locale: userTable.locale })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  return pdfLocale(row?.locale);
}

export async function renderRecordPdf(input: {
  document: RecordPdfDocument;
  viewer: RecordViewer;
  recordId: string;
  /** The record type, so its signatures print with it. */
  recordType?: string;
  locale: string;
  paper?: PdfPaper;
  /** Printed on this copy only, first under the heading; never stored. */
  note?: string;
}): Promise<RenderedPdf> {
  const [document, workspace] = await Promise.all([
    input.document.build(input.viewer, input.recordId),
    workspacePrintInfo(input.viewer.workspaceId),
  ]);
  const built = withNote(document, input.note);
  const spec = input.recordType
    ? await withSignatureManifest(built, {
        workspaceId: input.viewer.workspaceId,
        recordType: input.recordType,
        recordId: input.recordId,
      })
    : built;
  const bytes = await renderPdf(spec, {
    workspaceId: input.viewer.workspaceId,
    locale: input.locale,
    workspaceName: workspace.name,
    timeZone: workspace.timeZone,
    paper: input.paper ?? workspace.paper ?? defaultPaper(input.locale),
  });
  return { bytes, fileName: pdfFileName(spec.fileName) };
}

/** The spec with a one-off note as its first block, when there is one. */
export function withNote(spec: PdfSpec, note: string | undefined): PdfSpec {
  const text = note?.trim();
  if (!text) return spec;
  return {
    ...spec,
    blocks: [
      { type: "heading", text: { t: NOTE_HEADING } },
      { type: "text", text },
      ...spec.blocks,
    ],
  };
}
