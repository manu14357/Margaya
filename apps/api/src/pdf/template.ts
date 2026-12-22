import { AsyncLocalStorage } from "node:async_hooks";
import type { PdfBlock, PdfColumn, PdfSpec } from "./spec";

// PDF layouts a workspace edits (Settings → Documents and printing): data the
// one renderer reads, never code or HTML. A layout picks an accent colour and
// a font from safe lists, a logo, header and footer text, and which sections
// and columns print. A section is a heading and the blocks after it, up to
// the next heading, named by the heading's text key; a column is named by
// its header key. Documents are named by their title key, so every document
// gets its layout without knowing about layouts.
//
//
// A layout can also rename a section's heading, print sections in its own
// order, and put a few variables ({{workspace}}, {{document}},
// {{reference}}, {{date}}) in its header and footer text. Renamed headings
// are the workspace's own words and print as written in every language.
//
// The printing module loads a workspace's layouts (setPdfTemplateLoader);
// the editor's preview renders a draft layout through the real document
// code inside withPdfTemplate(), which also reports the document's sections
// and columns.

export const PDF_ACCENTS = {
  slate: { text: "#111827", tint: "#f3f4f6" },
  green: { text: "#14532d", tint: "#dcfce7" },
  blue: { text: "#1e3a8a", tint: "#dbeafe" },
  teal: { text: "#134e4a", tint: "#ccfbf1" },
  purple: { text: "#581c87", tint: "#f3e8ff" },
  red: { text: "#7f1d1d", tint: "#fee2e2" },
  amber: { text: "#78350f", tint: "#fef3c7" },
} as const;
export type PdfAccent = keyof typeof PDF_ACCENTS;
export const PDF_ACCENT_KEYS = Object.keys(PDF_ACCENTS) as PdfAccent[];

/** Sans is the bundled font for every script; serif and mono print Latin text. */
export const PDF_FONTS = ["sans", "serif", "mono"] as const;
export type PdfFont = (typeof PDF_FONTS)[number];

/** The heading of a record's signature manifest; never hidden. */
export const SIGNATURES_HEADING = "pdf:signatures.title";
/** The heading of a one-off note printed on a single copy (pdf/service.ts). */
export const NOTE_HEADING = "pdf:note.title";
// Sections a layout can't hide, rename or move: the note stays on top and
// the signatures where the document put them.
const PINNED = new Set([SIGNATURES_HEADING, NOTE_HEADING]);

export const MAX_SECTION_TITLE = 120;

/** What header and footer text may print, as {{name}}. */
export const PDF_VARIABLES = [
  "workspace",
  "document",
  "reference",
  "date",
] as const;
export type PdfVariable = (typeof PDF_VARIABLES)[number];

/** Text with each known {{name}} replaced; unknown names print as written. */
export function fillPdfVariables(
  text: string,
  values: Partial<Record<string, string>>,
): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) => {
    const value = values[name];
    return value === undefined ? match : value;
  });
}

export const MAX_HEADER_TEXT = 300;
export const MAX_FOOTER_TEXT = 200;

/** A layout ready for the renderer. */
export type PdfLayout = {
  accent: PdfAccent;
  font: PdfFont;
  logo: Uint8Array | null;
  /** Drawn faintly in the middle of every page, behind the text. */
  watermark: Uint8Array | null;
  headerText: string | null;
  footerText: string | null;
  hiddenSections: ReadonlySet<string>;
  hiddenColumns: ReadonlySet<string>;
  /** Own wording per section key; {{name}} reads the heading's values. */
  sectionTitles: ReadonlyMap<string, string>;
  /** Section keys in print order; sections not listed follow, as they were. */
  sectionOrder: readonly string[];
};

export const DEFAULT_PDF_LAYOUT: PdfLayout = {
  accent: "slate",
  font: "sans",
  logo: null,
  watermark: null,
  headerText: null,
  footerText: null,
  hiddenSections: new Set(),
  hiddenColumns: new Set(),
  sectionTitles: new Map(),
  sectionOrder: [],
};

/** What a document has that a layout can hide. */
export type PdfOutline = { sections: string[]; columns: string[] };

export type PdfLayoutLoader = (
  workspaceId: string,
  document: string,
) => Promise<PdfLayout | null>;

let loader: PdfLayoutLoader | null = null;

/** The printing module registers how a workspace's layouts are read. */
export function setPdfTemplateLoader(next: PdfLayoutLoader | null) {
  loader = next;
}

type PreviewContext = {
  layout: PdfLayout;
  outline?: PdfOutline;
  document?: string;
};

const preview = new AsyncLocalStorage<PreviewContext>();

/**
 * Runs `render` with a draft layout in place of the saved one and returns
 * the outline and title key of the last document it rendered (the editor's
 * preview).
 */
export async function withPdfTemplate<T>(
  layout: PdfLayout,
  render: () => Promise<T>,
): Promise<{ result: T; outline: PdfOutline | null; document: string | null }> {
  const context: PreviewContext = { layout };
  const result = await preview.run(context, render);
  return {
    result,
    outline: context.outline ?? null,
    document: context.document ?? null,
  };
}

/** The layout a document prints with: a preview's draft, the saved one, or none. */
export async function layoutFor(
  workspaceId: string | undefined,
  document: string,
): Promise<PdfLayout> {
  const draft = preview.getStore();
  if (draft) return draft.layout;
  if (!workspaceId || !loader) return DEFAULT_PDF_LAYOUT;
  try {
    return (await loader(workspaceId, document)) ?? DEFAULT_PDF_LAYOUT;
  } catch (error) {
    // A layout never fails a print: the document prints plain.
    console.error(
      "Failed to load a PDF layout:",
      error instanceof Error ? error.message : error,
    );
    return DEFAULT_PDF_LAYOUT;
  }
}

/** Tells a running preview what the document had. */
export function reportOutline(document: string, outline: PdfOutline) {
  const draft = preview.getStore();
  if (!draft) return;
  draft.outline = outline;
  draft.document = document;
}

function tableColumns(block: PdfBlock): PdfColumn[] {
  return block.type === "table" ? block.columns : [];
}

/** The sections and columns of a spec, in the order they print. */
export function outlineOf(spec: PdfSpec): PdfOutline {
  const sections: string[] = [];
  const columns: string[] = [];
  for (const block of spec.blocks) {
    if (
      block.type === "heading" &&
      !PINNED.has(block.text.t) &&
      !sections.includes(block.text.t)
    ) {
      sections.push(block.text.t);
    }
    for (const column of tableColumns(block)) {
      if (!columns.includes(column.header.t)) columns.push(column.header.t);
    }
  }
  return { sections, columns };
}

/** A heading as the layout words it, or null to print the document's own. */
export function sectionTitle(
  layout: PdfLayout,
  heading: { t: string; values?: Record<string, unknown> },
): string | null {
  if (PINNED.has(heading.t)) return null;
  const own = layout.sectionTitles.get(heading.t);
  if (!own) return null;
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(heading.values ?? {})) {
    if (typeof value === "string" || typeof value === "number") {
      values[name] = String(value);
    }
  }
  return fillPdfVariables(own, values);
}

/**
 * The blocks with their sections in the layout's order. Blocks before the
 * first heading stay on top and pinned sections keep their place; the other
 * sections fill the remaining places in order.
 */
function orderSections(blocks: PdfBlock[], order: readonly string[]) {
  if (order.length === 0) return blocks;
  const head: PdfBlock[] = [];
  const sections: { key: string; blocks: PdfBlock[] }[] = [];
  for (const block of blocks) {
    if (block.type === "heading") {
      sections.push({ key: block.text.t, blocks: [block] });
    } else if (sections.length === 0) {
      head.push(block);
    } else {
      sections[sections.length - 1]?.blocks.push(block);
    }
  }
  const rank = (key: string) => {
    const index = order.indexOf(key);
    return index === -1 ? order.length : index;
  };
  const movable = sections
    .map((section, index) => ({ section, index }))
    .filter(({ section }) => !PINNED.has(section.key));
  // A stable sort: repeated headings and unlisted sections keep their order.
  const sorted = [...movable].sort(
    (a, b) => rank(a.section.key) - rank(b.section.key) || a.index - b.index,
  );
  const placed = [...sections];
  movable.forEach(({ index }, slot) => {
    placed[index] = (sorted[slot] as (typeof movable)[number]).section;
  });
  return [...head, ...placed.flatMap((section) => section.blocks)];
}

/** The spec without the sections and columns the layout hides, in its order. */
export function applyPdfLayout(spec: PdfSpec, layout: PdfLayout): PdfSpec {
  if (
    layout.hiddenSections.size === 0 &&
    layout.hiddenColumns.size === 0 &&
    layout.sectionOrder.length === 0
  ) {
    return spec;
  }
  const blocks: PdfBlock[] = [];
  let hiding = false;
  for (const block of spec.blocks) {
    if (block.type === "heading") {
      // A record's signatures and a one-off note always print.
      hiding =
        !PINNED.has(block.text.t) && layout.hiddenSections.has(block.text.t);
    }
    if (hiding) continue;
    if (block.type === "table" && layout.hiddenColumns.size > 0) {
      const keep = block.columns.map(
        (column) => !layout.hiddenColumns.has(column.header.t),
      );
      // A table keeps at least one column, or it is no table at all.
      if (!keep.some(Boolean)) continue;
      blocks.push({
        ...block,
        columns: block.columns.filter((_, index) => keep[index]),
        rows: block.rows.map((row) => row.filter((_, index) => keep[index])),
      });
      continue;
    }
    blocks.push(block);
  }
  return { ...spec, blocks: orderSections(blocks, layout.sectionOrder) };
}
