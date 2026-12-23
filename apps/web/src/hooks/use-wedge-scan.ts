import { useEffect, useRef } from "react";
import { claimScanner } from "@/lib/scan/claim";
import { createWedgeDetector, isEditableTarget } from "@/lib/scan/wedge";

/** Marks a field whose text a scan is wanted in, such as the scan field. */
export const SCAN_TARGET_ATTRIBUTE = "data-scan-target";

/**
 * Hears every scan on the page while `active`, wherever the focus is. A
 * scanner types, so a scan also lands in a focused field: `restore` gets
 * that field's text from before the scan, so a quantity never ends up with
 * half an item number in it. The scan field itself is left alone: its form
 * sends the code.
 */
export function useWedgeScan({
  active,
  onScan,
  onRestore,
}: {
  active: boolean;
  onScan: (code: string) => void;
  /** Called before onScan when the scan typed into another field. */
  onRestore?: (text: string) => void;
}) {
  const handlers = useRef({ onScan, onRestore });
  handlers.current = { onScan, onRestore };

  useEffect(() => {
    if (!active) return;
    const release = claimScanner();
    const detector = createWedgeDetector();
    // The text a focused field held when the latest burst began.
    let before = "";
    let lastAt = Number.NEGATIVE_INFINITY;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.ctrlKey || event.metaKey || event.altKey) {
        detector.reset();
        return;
      }
      if (target?.closest?.(`[${SCAN_TARGET_ATTRIBUTE}]`)) {
        detector.reset();
        return;
      }
      const editable = isEditableTarget(target);
      if (event.key.length === 1) {
        if (event.timeStamp - lastAt > 50) {
          before = editable
            ? ((target as HTMLInputElement | null)?.value ?? "")
            : "";
        }
        lastAt = event.timeStamp;
      }
      const code = detector.feed(event.key, event.timeStamp);
      if (!code) return;
      // The Enter that ends a scan must not press a button or save a field.
      event.preventDefault();
      event.stopPropagation();
      if (editable) handlers.current.onRestore?.(before);
      handlers.current.onScan(code);
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      release();
    };
  }, [active]);
}
