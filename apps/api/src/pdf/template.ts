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

export const MAX_HEADER_TEXT = 300;
export const MAX_FOOTER_TEXT = 200;

/** A layout ready for the renderer. */
export type PdfLayout = {
  accent: PdfAccent;
  font: PdfFont;
  logo: Uint8Array | null;
  headerText: string | null;
  footerText: string | null;
  hiddenSections: ReadonlySet<string>;
  hiddenColumns: ReadonlySet<string>;
};

export const DEFAULT_PDF_LAYOUT: PdfLayout = {
  accent: "slate",
  font: "sans",
  logo: null,
  headerText: null,
  footerText: null,
  hiddenSections: new Set(),
  hiddenColumns: new Set(),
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
      block.text.t !== SIGNATURES_HEADING &&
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

/** The spec without the sections and columns the layout hides. */
export function applyPdfLayout(spec: PdfSpec, layout: PdfLayout): PdfSpec {
  if (layout.hiddenSections.size === 0 && layout.hiddenColumns.size === 0) {
    return spec;
  }
  const blocks: PdfBlock[] = [];
  let hiding = false;
  for (const block of spec.blocks) {
    if (block.type === "heading") {
      // A record's signatures always print.
      hiding =
        block.text.t !== SIGNATURES_HEADING &&
        layout.hiddenSections.has(block.text.t);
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
  return { ...spec, blocks };
}
