// The rich text that notes and free text hold. It is a flat list of blocks
// (a list item is one block with an indent level, never a nested tree), each
// a list of styled spans, so it stays small, easy to validate and easy to lay
// out on a canvas. The element still keeps a plain-text copy in `text`, which
// search, find on board, AI and older clients read.

export const RICH_BLOCK_TYPES = [
  "paragraph",
  "heading",
  "bulleted",
  "numbered",
  "todo",
  "quote",
  "code",
] as const;
export type RichBlockType = (typeof RICH_BLOCK_TYPES)[number];

/** Inline styles; a span's marks are kept in this order. */
export const RICH_MARKS = [
  "bold",
  "italic",
  "underline",
  "strike",
  "code",
] as const;
export type RichMark = (typeof RICH_MARKS)[number];

export type RichSpan = {
  text: string;
  /** Unique, in RICH_MARKS order; absent when the span is plain. */
  marks?: RichMark[];
  /** http(s) or mailto link, checked like element links. */
  link?: string;
};

export type RichBlock = {
  type: RichBlockType;
  spans: RichSpan[];
  /** Heading level 1..6 (headings only). */
  level?: number;
  /** Ticked to-do (to-dos only). */
  checked?: boolean;
  /** Nesting depth 0..RICH_LIMITS.maxIndent (list blocks only). */
  indent?: number;
};

export const RICH_LIMITS = {
  maxBlocks: 1_000,
  maxSpans: 200,
  maxIndent: 5,
} as const;

export const LIST_BLOCK_TYPES: ReadonlySet<RichBlockType> = new Set([
  "bulleted",
  "numbered",
  "todo",
]);

/** The words of rich text, one line per block. */
export function richPlainText(blocks: readonly RichBlock[]): string {
  return blocks
    .map((block) => block.spans.map((span) => span.text).join(""))
    .join("\n");
}

/** Plain text as paragraphs, one per line. */
export function richFromPlainText(text: string): RichBlock[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => ({
      type: "paragraph" as const,
      spans: line ? [{ text: line }] : [],
    }));
}

/** True when no block holds any visible character. */
export function isRichTextEmpty(blocks: readonly RichBlock[]): boolean {
  return blocks.every((block) =>
    block.spans.every((span) => span.text.trim() === ""),
  );
}

const sameStyle = (a: RichSpan, b: RichSpan) =>
  a.link === b.link &&
  (a.marks?.length ?? 0) === (b.marks?.length ?? 0) &&
  (a.marks ?? []).every((mark, index) => b.marks?.[index] === mark);

/** Joins neighbouring spans of the same style and drops empty ones. */
export function mergeSpans(spans: readonly RichSpan[]): RichSpan[] {
  const out: RichSpan[] = [];
  for (const span of spans) {
    if (!span.text) continue;
    const last = out[out.length - 1];
    if (last && sameStyle(last, span)) {
      out[out.length - 1] = { ...last, text: last.text + span.text };
    } else out.push(span);
  }
  return out;
}

type Raw = Record<string, unknown>;

const isRecord = (value: unknown): value is Raw => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

// Tabs and line breaks are text; every other control character is dropped.
const stripControls = (value: string) => {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x9 || code === 0xa) out += char;
    else if (code >= 0x20 && code !== 0x7f) out += char;
  }
  return out;
};

const intIn = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback;

/**
 * Well-formed rich text from untrusted input, or null when the input is not
 * a list of blocks. Unknown block types read as paragraphs, unknown marks and
 * unsafe links are dropped, and the words stop at `maxLength` characters.
 * `isLink` decides which links survive (the element link rule).
 */
export function parseRichText(
  raw: unknown,
  maxLength: number,
  isLink: (value: unknown) => value is string,
): RichBlock[] | null {
  if (!Array.isArray(raw)) return null;
  const blocks: RichBlock[] = [];
  let budget = maxLength;
  for (const entry of raw.slice(0, RICH_LIMITS.maxBlocks)) {
    if (!isRecord(entry)) continue;
    const type = (RICH_BLOCK_TYPES as readonly unknown[]).includes(entry.type)
      ? (entry.type as RichBlockType)
      : "paragraph";
    const spans: RichSpan[] = [];
    const rawSpans = Array.isArray(entry.spans) ? entry.spans : [];
    for (const rawSpan of rawSpans.slice(0, RICH_LIMITS.maxSpans)) {
      if (budget <= 0) break;
      if (!isRecord(rawSpan) || typeof rawSpan.text !== "string") continue;
      const text = stripControls(rawSpan.text).slice(0, budget);
      if (!text) continue;
      budget -= text.length;
      const span: RichSpan = { text };
      if (Array.isArray(rawSpan.marks)) {
        const marks = RICH_MARKS.filter((mark) =>
          (rawSpan.marks as unknown[]).includes(mark),
        );
        if (marks.length > 0) span.marks = marks;
      }
      if (isLink(rawSpan.link)) span.link = rawSpan.link;
      spans.push(span);
    }
    const block: RichBlock = { type, spans: mergeSpans(spans) };
    if (type === "heading") block.level = intIn(entry.level, 1, 6, 1);
    if (type === "todo") block.checked = entry.checked === true;
    if (LIST_BLOCK_TYPES.has(type)) {
      const indent = intIn(entry.indent, 0, RICH_LIMITS.maxIndent, 0);
      if (indent > 0) block.indent = indent;
    }
    blocks.push(block);
    if (budget <= 0) break;
  }
  return blocks;
}

/**
 * The number each numbered block shows (0 for other blocks). A numbered run
 * at one indent counts up; anything that is not a deeper list item ends it.
 */
export function listNumbers(blocks: readonly RichBlock[]): number[] {
  const counters: number[] = [];
  return blocks.map((block) => {
    if (!LIST_BLOCK_TYPES.has(block.type)) {
      counters.length = 0;
      return 0;
    }
    const indent = block.indent ?? 0;
    counters.length = Math.min(counters.length, indent + 1);
    if (block.type !== "numbered") {
      counters[indent] = 0;
      return 0;
    }
    counters[indent] = (counters[indent] ?? 0) + 1;
    return counters[indent] as number;
  });
}
