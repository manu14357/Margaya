import { yDocToJson } from "@margaya/editor-schema";
import { type PageNoteContent, pageNoteContent } from "@margaya/whiteboard";
import { useEffect, useState } from "react";
import type * as Y from "yjs";

// The page's own document, live, as the blocks its page note draws on the
// canvas. The page screen keeps the page's socket open in canvas mode, so
// the note follows every keystroke (anyone's) without a server round trip;
// boards opened elsewhere read the stored content through the page cards.

/** How long typing settles before the note is rebuilt. */
const SETTLE_MS = 150;

export function pageNoteOf(doc: Y.Doc): PageNoteContent {
  return pageNoteContent(yDocToJson(doc));
}

/** The note content of `doc`, or null without a synced document. */
export function useLivePageNote(
  doc: Y.Doc | null,
  enabled: boolean,
): PageNoteContent | null {
  const [content, setContent] = useState<PageNoteContent | null>(null);
  useEffect(() => {
    if (!doc || !enabled) {
      setContent(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const rebuild = () => {
      timer = null;
      try {
        setContent(pageNoteOf(doc));
      } catch {
        // A document mid-merge can't be read; the next update rebuilds it.
      }
    };
    const schedule = () => {
      if (timer === null) timer = setTimeout(rebuild, SETTLE_MS);
    };
    rebuild();
    doc.on("update", schedule);
    return () => {
      doc.off("update", schedule);
      if (timer !== null) clearTimeout(timer);
    };
  }, [doc, enabled]);
  return content;
}
