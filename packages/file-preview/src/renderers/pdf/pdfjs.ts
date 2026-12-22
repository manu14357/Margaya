import type { PDFDocumentLoadingTask } from "pdfjs-dist";
import { PdfAssetFactory } from "./assets";

export type PdfLib = typeof import("pdfjs-dist");

// Canvas pixels per page, kept under what browsers allocate reliably.
export const MAX_CANVAS_PIXELS = 16_000_000;

let libPromise: Promise<PdfLib> | null = null;

/** The PDF library with its worker, loaded once. */
export function loadPdfjs(): Promise<PdfLib> {
  libPromise ??= Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ])
    .then(([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    })
    .catch((error: unknown) => {
      libPromise = null;
      throw error;
    });
  return libPromise;
}

export function openPdf(lib: PdfLib, bytes: Uint8Array) {
  return lib.getDocument({
    // The library moves the buffer to its worker: hand it a copy.
    data: bytes.slice(),
    BinaryDataFactory: PdfAssetFactory,
    cMapPacked: true,
    enableXfa: false,
    stopAtErrors: false,
  } as Parameters<PdfLib["getDocument"]>[0]) as PDFDocumentLoadingTask;
}
