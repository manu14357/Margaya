import { storedCopyViewer } from "../app-record/access";
import { getAppRecordType } from "../app-record/registry";
import { storeRecordFile } from "../record-file/service";
import { storageDriver } from "../storage/s3";
import { pdfFileName, renderPdf } from "./render";
import {
  findRecordPdfDocument,
  renderRecordPdf,
  userLocale,
  workspacePrintInfo,
} from "./service";
import type { PdfSpec } from "./spec";

// Stores a rendered PDF with its record, as a record file of kind "pdf"
// (evidence, for example a change request's summary at release). A failed
// store never undoes the action that asked for it: this logs and returns
// null instead of throwing, so callers run it after their own commit.

export type StoredRecordPdf = {
  fileId: string;
  objectKey: string;
  fileName: string;
  size: number;
};

export type StoreRecordPdfInput = {
  workspaceId: string;
  recordType: string;
  recordId: string;
  /** Who the copy is made for; their locale prints it unless `locale` is set. */
  actorId: string;
  locale?: string;
} & (
  | {
      /** A registered document of the record type, by key. */ document: string;
    }
  | { /** Or a spec the caller built itself. */ spec: PdfSpec }
);

export async function storeRecordPdf(
  input: StoreRecordPdfInput,
): Promise<StoredRecordPdf | null> {
  try {
    if (storageDriver() === "none") return null;
    const locale = input.locale ?? (await userLocale(input.actorId));
    let rendered: { bytes: Buffer; fileName: string };
    if ("spec" in input) {
      const workspace = await workspacePrintInfo(input.workspaceId);
      rendered = {
        bytes: await renderPdf(input.spec, {
          workspaceId: input.workspaceId,
          locale,
          workspaceName: workspace.name,
          timeZone: workspace.timeZone,
          paper: workspace.paper ?? undefined,
        }),
        fileName: pdfFileName(input.spec.fileName),
      };
    } else {
      const document = findRecordPdfDocument(input.recordType, input.document);
      if (!document) {
        throw new Error(
          `No PDF document "${input.document}" for ${input.recordType}`,
        );
      }
      rendered = await renderRecordPdf({
        document,
        // Every reader of the record can open the stored copy, so it is not
        // drawn with the rights of whoever caused it.
        viewer: await storedCopyViewer(
          input.workspaceId,
          (
            await getAppRecordType(input.recordType)?.load(input.workspaceId, [
              input.recordId,
            ])
          )?.get(input.recordId)?.projectId ?? null,
        ),
        recordId: input.recordId,
        recordType: input.recordType,
        locale,
      });
    }

    // The shared record-file service writes the bytes, the row and the
    // record's history entry, and removes the bytes if the row fails.
    const { fileId, objectKey } = await storeRecordFile({
      workspaceId: input.workspaceId,
      recordType: input.recordType,
      recordId: input.recordId,
      fileName: rendered.fileName,
      mimeType: "application/pdf",
      bytes: rendered.bytes,
      kind: "pdf",
      actorId: input.actorId,
    });
    return {
      fileId,
      objectKey,
      fileName: rendered.fileName,
      size: rendered.bytes.byteLength,
    };
  } catch (error) {
    console.error(
      `Failed to store a PDF for ${input.recordType} ${input.recordId}:`,
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}
