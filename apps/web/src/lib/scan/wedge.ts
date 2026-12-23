// Tells a keyboard-wedge scanner from a person typing. A scanner "types" a
// whole code within milliseconds and ends it with Enter (or Tab); a person
// is far slower. Fed one key at a time, the detector returns the code when
// a fast burst ends.

export type WedgeOptions = {
  /** Longest pause between two characters of one scan, in ms. */
  maxGapMs: number;
  /** Shortest code worth resolving. */
  minLength: number;
  /** Longest code kept; longer bursts are dropped. */
  maxLength: number;
};

export const DEFAULT_WEDGE_OPTIONS: WedgeOptions = {
  maxGapMs: 50,
  minLength: 3,
  maxLength: 512,
};

export type WedgeDetector = {
  /** Feeds one key; returns the scanned code when the burst ended. */
  feed: (key: string, at: number) => string | null;
  reset: () => void;
};

const TERMINATORS = new Set(["Enter", "Tab"]);

export function createWedgeDetector(
  options: Partial<WedgeOptions> = {},
): WedgeDetector {
  const settings = { ...DEFAULT_WEDGE_OPTIONS, ...options };
  let buffer = "";
  let lastAt = Number.NEGATIVE_INFINITY;

  const reset = () => {
    buffer = "";
    lastAt = Number.NEGATIVE_INFINITY;
  };

  return {
    reset,
    feed(key, at) {
      const gap = at - lastAt;
      if (TERMINATORS.has(key)) {
        const code = buffer;
        const fast = gap <= settings.maxGapMs;
        reset();
        return fast && code.length >= settings.minLength ? code : null;
      }
      // Only printable single characters belong to a code; Shift and other
      // modifiers arrive as named keys and are skipped without a reset.
      if (key.length !== 1) return null;
      if (gap > settings.maxGapMs) buffer = "";
      buffer += key;
      lastAt = at;
      if (buffer.length > settings.maxLength) reset();
      return null;
    },
  };
}

/** Whether keys typed now go into a field, which keeps them for itself. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).tagName !== "string") {
    return false;
  }
  const element = target as HTMLElement;
  if (element.isContentEditable) return true;
  const tag = element.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select";
}
