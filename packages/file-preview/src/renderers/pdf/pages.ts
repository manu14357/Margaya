import { loadPdfjs, MAX_CANVAS_PIXELS, openPdf } from "./pdfjs";

/** A PDF whose pages the host draws itself, to put its own marks on them. */
export type PdfPages = {
  pageCount: number;
  /**
   * Draws a page (from 1) into the canvas at `width` CSS pixels, as sharp as
   * the screen. The canvas keeps its old picture until the new one is ready.
   * Stops without an error when `signal` aborts.
   */
  draw(
    page: number,
    canvas: HTMLCanvasElement,
    width: number,
    signal: AbortSignal,
  ): Promise<void>;
  close(): void;
};

/** Opens a PDF; rejects when it is damaged or locked. */
export async function openPages(bytes: Uint8Array): Promise<PdfPages> {
  const task = openPdf(await loadPdfjs(), bytes);
  const doc = await task.promise;
  return {
    pageCount: doc.numPages,
    async draw(number, canvas, width, signal) {
      const page = await doc.getPage(number);
      if (signal.aborted) return;
      const natural = page.getViewport({ scale: 1 });
      const height = (width * natural.height) / natural.width;
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        Math.sqrt(MAX_CANVAS_PIXELS / (width * height)),
      );
      const viewport = page.getViewport({
        scale: (width * ratio) / natural.width,
      });
      // Drawn aside: setting a canvas's size clears it.
      const sheet = document.createElement("canvas");
      sheet.width = Math.max(1, Math.floor(viewport.width));
      sheet.height = Math.max(1, Math.floor(viewport.height));
      const render = page.render({ canvas: sheet, viewport });
      const stop = () => render.cancel();
      signal.addEventListener("abort", stop);
      try {
        await render.promise;
      } catch (error) {
        if (signal.aborted) return;
        throw error;
      } finally {
        signal.removeEventListener("abort", stop);
      }
      if (signal.aborted) return;
      canvas.width = sheet.width;
      canvas.height = sheet.height;
      canvas.getContext("2d")?.drawImage(sheet, 0, 0);
      sheet.width = 0;
    },
    close: () => void task.destroy(),
  };
}
