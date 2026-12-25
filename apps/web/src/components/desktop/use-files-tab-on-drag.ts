import { type DragEvent, useEffect, useRef } from "react";
import { isDesktopApp } from "@/lib/desktop";

/** How long a file must hover before the page turns to its files. */
export const FILES_TAB_DELAY_MS = 400;

/**
 * Inside the desktop app, a file dragged from the desktop onto a record that
 * shows another tab opens the record's Files tab, whose drop zone then takes
 * it: a file dropped anywhere else on the page would do nothing. It waits a
 * moment, so a drag that only crosses the window changes nothing, and leaves
 * places that take the file themselves (a 3D model, an editor) alone. No
 * handlers in a browser.
 */
export function useFilesTabOnDrag(openFiles: (() => void) | null): {
  onDragOver?: (event: DragEvent<HTMLElement>) => void;
  onDragLeave?: (event: DragEvent<HTMLElement>) => void;
} {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(openFiles);
  useEffect(() => {
    latest.current = openFiles;
  });
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  if (!openFiles || !isDesktopApp()) return {};
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  return {
    onDragOver: (event) => {
      if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) {
        return;
      }
      if (event.defaultPrevented) return cancel();
      timer.current ??= setTimeout(() => {
        timer.current = null;
        latest.current?.();
      }, FILES_TAB_DELAY_MS);
    },
    onDragLeave: (event) => {
      const to = event.relatedTarget;
      // Moving between the page's own parts is not leaving it.
      if (to instanceof Node && event.currentTarget.contains(to)) return;
      cancel();
    },
  };
}
