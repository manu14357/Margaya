import { openPdfPages, type PdfPages } from "@margaya/file-preview";
import { useCallback, useEffect, useState } from "react";
import { HttpError } from "@/lib/http-error";

export type SheetSource = { url: string; kind: "pdf" | "image" };

export type OpenSheet =
  | { kind: "pdf"; pages: PdfPages }
  | { kind: "image"; url: string };

async function openSheet(source: SheetSource): Promise<OpenSheet> {
  const response = await fetch(source.url, { credentials: "include" });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  if (source.kind === "image") {
    return { kind: "image", url: URL.createObjectURL(await response.blob()) };
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { kind: "pdf", pages: await openPdfPages(bytes) };
}

function closeSheet(sheet: OpenSheet) {
  if (sheet.kind === "pdf") sheet.pages.close();
  else URL.revokeObjectURL(sheet.url);
}

/** A drawing's file, open while the caller shows it. */
export function useSheetImage(source: SheetSource | null) {
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const url = source?.url ?? null;
  const kind = source?.kind ?? "pdf";
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks again
  useEffect(() => {
    if (!url) return;
    let gone = false;
    let opened: OpenSheet | null = null;
    setSheet(null);
    setFailed(false);
    openSheet({ url, kind }).then(
      (next) => {
        if (gone) closeSheet(next);
        else {
          opened = next;
          setSheet(next);
        }
      },
      () => {
        if (!gone) setFailed(true);
      },
    );
    return () => {
      gone = true;
      if (opened) closeSheet(opened);
    };
  }, [url, kind, attempt]);
  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  return { sheet, failed, retry };
}
