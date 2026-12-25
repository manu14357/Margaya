import { useEffect, useRef } from "react";

/**
 * Scrolls a suggestion into view when it opens and when its answer is
 * complete (`status` changes): it can start below the fold or grow past it.
 * It never moves a page that already shows it.
 */
export function useKeepInView<T extends HTMLElement>(
  open: boolean,
  status: string,
) {
  const ref = useRef<T | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: status is a trigger
  useEffect(() => {
    if (!open) return;
    // After the suggestion has its place and its text.
    const frame = window.requestAnimationFrame(() =>
      ref.current?.scrollIntoView?.({ block: "nearest" }),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [open, status]);
  return ref;
}
