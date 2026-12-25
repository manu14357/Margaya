import PDFDocument from "pdfkit";
import { isPrintablePng } from "../utils/png";
import {
  bundledFont,
  cjkFaceFor,
  cjkFont,
  type FontScript,
  type FontWeight,
  printableText,
  scriptRuns,
} from "./fonts";
import { qrMatrix } from "./qr";
import type {
  PdfBlock,
  PdfColumn,
  PdfKeyValue,
  PdfPaper,
  PdfSpec,
  PdfValue,
} from "./spec";
import {
  applyPdfLayout,
  DEFAULT_PDF_LAYOUT,
  fillPdfVariables,
  layoutFor,
  outlineOf,
  PDF_ACCENTS,
  type PdfLayout,
  reportOutline,
  sectionTitle,
} from "./template";
import { type PdfTranslate, pdfLocale, pdfTranslator } from "./text";

// The PDF engine: one fixed layout for every document, drawn with our own
// line breaking so text in several scripts (Latin with Devanagari, CJK
// inside an English sentence) measures exactly as it draws. Lines break at
// spaces and between CJK characters; a word wider than its column breaks at
// its own separators (- / _ . ,) and never gets a drawn hyphen, so part
// numbers stay readable.

export type RenderPdfOptions = {
  /** The requester's locale; unknown tags print in en-US. */
  locale: string;
  /** Printed in every footer. */
  workspaceName: string;
  /** IANA zone for the generated-at time; UTC when left out. */
  timeZone?: string;
  /** Defaults to Letter for en-US and A4 for every other locale. */
  paper?: PdfPaper;
  /** The generated-at time; now when left out (tests pin it). */
  now?: Date;
  /**
   * The workspace whose PDF layout (pdf/template.ts) the document prints
   * with; plain when left out.
   */
  workspaceId?: string;
};

const MARGIN = 48;
const FOOTER_SPACE = 30;
const COLORS = {
  text: "#111827",
  muted: "#6b7280",
  rule: "#d1d5db",
  header: "#f3f4f6",
};
const SIZES = { title: 18, subtitle: 11, heading: 12, body: 10, small: 8 };
const FOOTER_TEXT_SPACE = 12;
const STANDARD_FONTS: Partial<
  Record<PdfLayout["font"], Record<FontWeight, string>>
> = {
  serif: { regular: "Times-Roman", bold: "Times-Bold" },
  mono: { regular: "Courier", bold: "Courier-Bold" },
};
// What the standard PDF fonts encode (WinAnsi, roughly Latin-1).
const WIN_ANSI = /^[\x20-\x7e\xa0-\xff]*$/;
const LINE = 1.4;
const NO_LINE_START = new Set([
  ..."、。，．・：；？！）」』】〕〉》〙〗ー々ゝゞヽヾ",
]);
const BREAK_AFTER = new Set([..."-/_.,"]);

type Doc = PDFKit.PDFDocument;

type Unit = {
  text: string;
  script: FontScript;
  kind: "space" | "cjk" | "word";
};
type Placed = { text: string; script: FontScript; x: number; width: number };
type Line = { units: Placed[]; width: number };
type Style = {
  size: number;
  weight: FontWeight;
  color: string;
};

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

class Layout {
  readonly doc: Doc;
  readonly t: PdfTranslate;
  readonly locale: string;
  readonly timeZone: string;
  readonly design: PdfLayout;
  /** What {{name}} in the layout's header and footer text prints. */
  variables: Record<string, string> = {};
  private registered = new Set<string>();
  private hasCjk: boolean | null = null;
  y = MARGIN;

  constructor(
    doc: Doc,
    t: PdfTranslate,
    locale: string,
    timeZone: string,
    design: PdfLayout = DEFAULT_PDF_LAYOUT,
  ) {
    this.doc = doc;
    this.t = t;
    this.locale = locale;
    this.timeZone = timeZone;
    this.design = design;
  }

  /** The layout's accent: titles and headings, and table header rows. */
  get accent() {
    return PDF_ACCENTS[this.design.accent] ?? PDF_ACCENTS.slate;
  }

  get left() {
    return MARGIN;
  }
  get width() {
    return this.doc.page.width - MARGIN * 2;
  }
  get bottom() {
    return (
      this.doc.page.height -
      MARGIN -
      FOOTER_SPACE -
      (this.design.footerText ? FOOTER_TEXT_SPACE : 0)
    );
  }

  text(value: PdfValue): string {
    return formatValue(value, this.t, this.locale, this.timeZone);
  }

  /**
   * Selects the font for a script run; true when bold must be faked. A
   * layout's serif or mono font prints text the standard PDF fonts can
   * encode; anything else keeps the bundled font, measured and drawn alike.
   */
  useFont(
    script: FontScript,
    weight: FontWeight,
    size: number,
    text?: string,
  ): boolean {
    let name: string;
    let fakeBold = false;
    const standard = STANDARD_FONTS[this.design.font];
    if (
      standard &&
      script === "base" &&
      text !== undefined &&
      WIN_ANSI.test(text)
    ) {
      this.doc.font(standard[weight]).fontSize(size);
      return false;
    }
    if (script === "cjk" && this.cjkAvailable()) {
      name = "cjk";
      fakeBold = weight === "bold";
      if (!this.registered.has(name)) {
        this.doc.registerFont(
          name,
          cjkFont() as Buffer,
          cjkFaceFor(this.locale),
        );
        this.registered.add(name);
      }
    } else {
      const family = script === "deva" ? "deva" : "base";
      name = `${family}-${weight}`;
      if (!this.registered.has(name)) {
        this.doc.registerFont(name, bundledFont(family, weight));
        this.registered.add(name);
      }
    }
    this.doc.font(name).fontSize(size);
    return fakeBold;
  }

  private cjkAvailable() {
    this.hasCjk ??= cjkFont() !== null;
    return this.hasCjk;
  }

  measure(text: string, script: FontScript, style: Style) {
    this.useFont(script, style.weight, style.size, text);
    return this.doc.widthOfString(text);
  }

  /** Text in units: spaces, single CJK characters and words. */
  private units(text: string): Unit[] {
    const out: Unit[] = [];
    for (const run of scriptRuns(printableText(text))) {
      for (const part of run.text.split(/(\s+)/u)) {
        if (!part) continue;
        if (/^\s+$/u.test(part)) {
          out.push({ text: " ", script: run.script, kind: "space" });
        } else if (run.script === "cjk") {
          for (const { segment } of graphemes.segment(part)) {
            const last = out[out.length - 1];
            if (last && last.kind === "cjk" && NO_LINE_START.has(segment)) {
              last.text += segment;
            } else {
              out.push({ text: segment, script: "cjk", kind: "cjk" });
            }
          }
        } else {
          out.push({ text: part, script: run.script, kind: "word" });
        }
      }
    }
    return out;
  }

  /** Lines of `text` no wider than `width` (paragraphs split on newlines). */
  lines(text: string, width: number, style: Style): Line[] {
    const lines: Line[] = [];
    for (const paragraph of text.split(/\r?\n/)) {
      lines.push(...this.paragraphLines(paragraph, width, style));
    }
    return lines.length > 0 ? lines : [{ units: [], width: 0 }];
  }

  private paragraphLines(text: string, width: number, style: Style): Line[] {
    const units = this.units(text);
    // Words: units with no break opportunity between them.
    const words: (Unit[] | Unit)[] = [];
    let word: Unit[] = [];
    const flush = () => {
      if (word.length > 0) words.push(word);
      word = [];
    };
    for (const unit of units) {
      if (unit.kind === "space") {
        flush();
        words.push(unit);
        continue;
      }
      const previous = word[word.length - 1];
      if (previous && (previous.kind === "cjk" || unit.kind === "cjk")) flush();
      word.push(unit);
    }
    flush();

    const lines: Line[] = [];
    let current: Placed[] = [];
    let x = 0;
    let space: Unit | null = null;
    const newLine = () => {
      lines.push({ units: current, width: x });
      current = [];
      x = 0;
      space = null;
    };
    const place = (unit: Unit, unitWidth: number) => {
      current.push({
        text: unit.text,
        script: unit.script,
        x,
        width: unitWidth,
      });
      x += unitWidth;
    };

    for (const item of words) {
      if (!Array.isArray(item)) {
        if (current.length > 0) space = item;
        continue;
      }
      const widths = item.map((unit) =>
        this.measure(unit.text, unit.script, style),
      );
      const total = widths.reduce((sum, value) => sum + value, 0);
      const spaceWidth = space
        ? this.measure(" ", (space as Unit).script, style)
        : 0;
      if (current.length > 0 && x + spaceWidth + total > width) newLine();
      if (total > width) {
        for (const chunk of this.splitWide(item, width - x, width, style)) {
          if (current.length > 0 && x + chunk.width > width) newLine();
          for (const piece of chunk.units) place(piece.unit, piece.width);
        }
        continue;
      }
      if (space && current.length > 0) place(space, spaceWidth);
      space = null;
      for (const [index, unit] of item.entries()) {
        place(unit, widths[index] ?? 0);
      }
    }
    if (current.length > 0 || lines.length === 0) newLine();
    return lines;
  }

  /** A word wider than a line, cut at its separators or else anywhere. */
  private splitWide(
    word: Unit[],
    firstWidth: number,
    width: number,
    style: Style,
  ): { units: { unit: Unit; width: number }[]; width: number }[] {
    const chars: { text: string; script: FontScript; width: number }[] = [];
    for (const unit of word) {
      for (const { segment } of graphemes.segment(unit.text)) {
        chars.push({
          text: segment,
          script: unit.script,
          width: this.measure(segment, unit.script, style),
        });
      }
    }
    const chunks: (typeof chars)[] = [];
    let start = 0;
    let limit = firstWidth > 0 ? firstWidth : width;
    while (start < chars.length) {
      let used = 0;
      let end = start;
      let cut = -1;
      while (end < chars.length) {
        const char = chars[end] as (typeof chars)[number];
        if (used + char.width > limit && end > start) break;
        used += char.width;
        if (BREAK_AFTER.has(char.text)) cut = end + 1;
        end += 1;
      }
      if (end < chars.length && cut > start) end = cut;
      chunks.push(chars.slice(start, end));
      start = end;
      limit = width;
    }
    return chunks.map((chunk) => {
      const units: { unit: Unit; width: number }[] = [];
      for (const char of chunk) {
        const last = units[units.length - 1];
        if (last && last.unit.script === char.script) {
          last.unit.text += char.text;
          last.width += char.width;
        } else {
          units.push({
            unit: { text: char.text, script: char.script, kind: "word" },
            width: char.width,
          });
        }
      }
      return {
        units,
        width: units.reduce((sum, unit) => sum + unit.width, 0),
      };
    });
  }

  lineHeight(style: Style) {
    return style.size * LINE;
  }

  /** Draws lines from `top`; returns the height used. */
  drawLines(
    lines: Line[],
    x: number,
    top: number,
    style: Style,
    options: { width?: number; align?: "left" | "right" } = {},
  ): number {
    const lineHeight = this.lineHeight(style);
    lines.forEach((line, index) => {
      const offset =
        options.align === "right" && options.width
          ? Math.max(0, options.width - line.width)
          : 0;
      const baseline = top + index * lineHeight + style.size * 1.05;
      for (const unit of line.units) {
        const fakeBold = this.useFont(
          unit.script,
          style.weight,
          style.size,
          unit.text,
        );
        this.doc.fillColor(style.color);
        if (fakeBold) {
          this.doc.lineWidth(style.size * 0.035).strokeColor(style.color);
        }
        this.doc.text(unit.text, x + offset + unit.x, baseline, {
          lineBreak: false,
          baseline: "alphabetic",
          ...(fakeBold ? { fill: true, stroke: true } : {}),
        });
      }
    });
    return lines.length * lineHeight;
  }

  /** Wraps and draws text at the cursor, adding pages as needed. */
  flow(text: string, style: Style, indent = 0) {
    const lineHeight = this.lineHeight(style);
    for (const line of this.lines(text, this.width - indent, style)) {
      this.ensure(lineHeight);
      this.drawLines([line], this.left + indent, this.y, style);
      this.y += lineHeight;
    }
  }

  ensure(height: number): boolean {
    if (this.y + height <= this.bottom) return false;
    this.doc.addPage();
    this.y = MARGIN;
    return true;
  }

  rule(y: number, color = COLORS.rule, from = this.left) {
    this.doc
      .moveTo(from, y)
      .lineTo(this.left + this.width, y)
      .lineWidth(0.6)
      .strokeColor(color)
      .stroke();
  }
}

const bodyStyle: Style = {
  size: SIZES.body,
  weight: "regular",
  color: COLORS.text,
};
const labelStyle: Style = {
  size: SIZES.small,
  weight: "regular",
  color: COLORS.muted,
};
const strongStyle: Style = {
  size: SIZES.body,
  weight: "bold",
  color: COLORS.text,
};

function imageSize(doc: Doc, data: Uint8Array) {
  if (!isRasterImage(data)) return null;
  try {
    const image = (
      doc as unknown as {
        openImage: (src: Buffer) => { width: number; height: number };
      }
    ).openImage(Buffer.from(data));
    return image.width > 0 && image.height > 0 ? image : null;
  } catch {
    return null;
  }
}

// Checking a PNG unpacks it, and each picture is asked about more than once.
const printable = new WeakMap<Uint8Array, boolean>();

/**
 * PNG or JPEG, the formats PDFs embed without conversion. A PNG is also read
 * through: the writer trusts its header and unpacks it without a limit, so a
 * small file could otherwise take gigabytes.
 */
export function isRasterImage(data: Uint8Array): boolean {
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return true;
  let known = printable.get(data);
  if (known === undefined) {
    known = isPrintablePng(data);
    printable.set(data, known);
  }
  return known;
}

async function drawQr(
  layout: Layout,
  value: string,
  x: number,
  y: number,
  size: number,
) {
  const matrix = await qrMatrix(value);
  const { doc } = layout;
  if (!matrix) {
    // No encoder in this install: print the code so it can still be typed.
    doc.rect(x, y, size, size).lineWidth(0.6).strokeColor(COLORS.rule).stroke();
    const lines = layout.lines(value, size - 6, labelStyle);
    layout.drawLines(lines.slice(0, 4), x + 3, y + 3, labelStyle);
    return;
  }
  const cell = size / matrix.size;
  doc.fillColor("#000000");
  matrix.data.forEach((row, rowIndex) => {
    let column = 0;
    while (column < matrix.size) {
      if (!row[column]) {
        column += 1;
        continue;
      }
      let end = column;
      while (end < matrix.size && row[end]) end += 1;
      doc
        .rect(
          x + column * cell,
          y + rowIndex * cell,
          (end - column) * cell,
          cell,
        )
        .fill();
      column = end;
    }
  });
}

function keyValueGrid(layout: Layout, rows: PdfKeyValue[], columns: number) {
  const gap = 16;
  const columnWidth = (layout.width - gap * (columns - 1)) / columns;
  for (let start = 0; start < rows.length; start += columns) {
    const cells = rows.slice(start, start + columns).map((row) => {
      const label = layout.lines(
        layout.text(row.label),
        columnWidth,
        labelStyle,
      );
      const value = layout.lines(
        layout.text(row.value) || "—",
        columnWidth,
        bodyStyle,
      );
      return {
        label,
        value,
        height:
          label.length * layout.lineHeight(labelStyle) +
          value.length * layout.lineHeight(bodyStyle),
      };
    });
    const height = Math.max(...cells.map((cell) => cell.height)) + 6;
    layout.ensure(height);
    cells.forEach((cell, index) => {
      const x = layout.left + index * (columnWidth + gap);
      const used = layout.drawLines(cell.label, x, layout.y, labelStyle);
      layout.drawLines(cell.value, x, layout.y + used, bodyStyle);
    });
    layout.y += height;
  }
}

/** Sums under a table's amounts: on the right, the last one in bold. */
function drawTotals(layout: Layout, rows: PdfKeyValue[]) {
  // As the cells of the table above (drawTable).
  const pad = 4;
  const width = layout.width * 0.45;
  const left = layout.left + layout.width - width;
  const half = (width - pad * 3) / 2;
  const cells = rows.map((row, index) => {
    const last = index === rows.length - 1;
    const style: Style = {
      size: last ? 10 : 9,
      weight: last ? "bold" : "regular",
      color: COLORS.text,
    };
    const label = layout.lines(layout.text(row.label), half, style);
    const value = layout.lines(layout.text(row.value), half, style);
    const height =
      Math.max(label.length, value.length) * layout.lineHeight(style) + pad;
    return { last, style, label, value, height };
  });
  // The sums stay together.
  layout.ensure(cells.reduce((sum, cell) => sum + cell.height + pad, 0));
  for (const { last, style, label, value, height } of cells) {
    if (last && cells.length > 1) {
      layout.y += pad / 2;
      layout.rule(layout.y, COLORS.rule, left);
      layout.y += pad;
    }
    layout.drawLines(label, left + pad, layout.y, style);
    layout.drawLines(value, left + pad * 2 + half, layout.y, style, {
      width: half,
      align: "right",
    });
    layout.y += height;
  }
  layout.y += 8;
}

function columnWidths(columns: PdfColumn[], total: number): number[] {
  const fixed = columns.reduce((sum, column) => sum + (column.width ?? 0), 0);
  const free = columns.filter((column) => column.width === undefined).length;
  const rest = Math.max(0, 1 - fixed);
  // Columns that leave some room (one was dropped) share it.
  const scale = free === 0 && fixed > 0 && fixed < 1 ? 1 / fixed : 1;
  return columns.map(
    (column) =>
      total * (column.width ?? (free > 0 ? rest / free : 0)) * scale ||
      total / columns.length,
  );
}

function drawTable(
  layout: Layout,
  block: Extract<PdfBlock, { type: "table" }>,
) {
  if (block.rows.length === 0) {
    if (block.empty) {
      layout.flow(layout.text(block.empty), {
        ...bodyStyle,
        color: COLORS.muted,
      });
      layout.y += 4;
    }
    return;
  }
  const { doc } = layout;
  const pad = 4;
  const size = 9;
  const cellStyle: Style = { size, weight: "regular", color: COLORS.text };
  const headStyle: Style = { size, weight: "bold", color: COLORS.text };
  const widths = columnWidths(block.columns, layout.width);
  const lineHeight = layout.lineHeight(cellStyle);

  const layoutRow = (cells: string[], style: Style, indent = 0) =>
    cells.map((cell, index) => {
      const inset = index === 0 ? indent * 10 : 0;
      return layout.lines(
        cell,
        Math.max(10, (widths[index] ?? 0) - pad * 2 - inset),
        style,
      );
    });
  const heightOf = (lines: ReturnType<typeof layoutRow>) =>
    Math.max(...lines.map((cell) => cell.length)) * lineHeight + pad * 2;

  const drawRow = (
    lines: ReturnType<typeof layoutRow>,
    style: Style,
    fill: string | null,
    indent = 0,
  ) => {
    const height = heightOf(lines);
    if (fill) {
      doc.rect(layout.left, layout.y, layout.width, height).fill(fill);
    }
    let x = layout.left;
    lines.forEach((cell, index) => {
      const width = widths[index] ?? 0;
      const inset = index === 0 ? indent * 10 : 0;
      layout.drawLines(cell, x + pad + inset, layout.y + pad, style, {
        width: width - pad * 2 - inset,
        align: block.columns[index]?.align,
      });
      x += width;
    });
    layout.y += height;
    layout.rule(layout.y);
  };

  const header = layoutRow(
    block.columns.map((column) => layout.text(column.header)),
    headStyle,
  );
  const drawHeader = () => drawRow(header, headStyle, layout.accent.tint);
  layout.ensure(heightOf(header) + lineHeight + pad * 2);
  drawHeader();
  block.rows.forEach((row, rowIndex) => {
    const indent = block.indent?.[rowIndex] ?? 0;
    const lines = layoutRow(
      block.columns.map((_, index) => layout.text(row[index] ?? "")),
      cellStyle,
      indent,
    );
    // A single row never outgrows a page: cut what can't fit.
    const room = layout.bottom - MARGIN - heightOf(header) - pad * 2;
    const maxLines = Math.max(1, Math.floor(room / lineHeight));
    const fitted = lines.map((cell) => cell.slice(0, maxLines));
    if (layout.ensure(heightOf(fitted))) drawHeader();
    drawRow(fitted, cellStyle, null, indent);
  });
  layout.y += 8;
}

async function drawBlock(layout: Layout, block: PdfBlock) {
  switch (block.type) {
    case "heading": {
      const style: Style = {
        size: SIZES.heading,
        weight: "bold",
        color: layout.accent.text,
      };
      // Keep a heading with at least two lines of what follows.
      layout.ensure(
        layout.lineHeight(style) + 8 + layout.lineHeight(bodyStyle) * 2,
      );
      layout.y += 6;
      layout.flow(
        sectionTitle(layout.design, block.text) ?? layout.text(block.text),
        style,
      );
      layout.rule(layout.y + 1);
      layout.y += 6;
      return;
    }
    case "text":
      layout.flow(
        layout.text(block.text),
        block.tone === "muted"
          ? { ...bodyStyle, color: COLORS.muted }
          : bodyStyle,
      );
      layout.y += 4;
      return;
    case "keyValue":
      keyValueGrid(layout, block.rows, block.columns ?? 2);
      layout.y += 2;
      return;
    case "totals":
      drawTotals(layout, block.rows);
      return;
    case "table":
      drawTable(layout, block);
      return;
    case "image": {
      const size = imageSize(layout.doc, block.data);
      if (!size) return;
      const width = Math.min(block.width ?? 160, layout.width);
      const height = (size.height / size.width) * width;
      layout.ensure(height + 16);
      layout.doc.image(Buffer.from(block.data), layout.left, layout.y, {
        width,
      });
      layout.y += height + 4;
      if (block.caption) layout.flow(layout.text(block.caption), labelStyle);
      layout.y += 4;
      return;
    }
    case "sheet":
      drawSheet(layout, block);
      return;
    case "qr": {
      const size = block.size ?? 96;
      layout.ensure(size + 18);
      await drawQr(layout, block.value, layout.left, layout.y, size);
      layout.y += size + 4;
      if (block.caption) layout.flow(layout.text(block.caption), labelStyle);
      layout.y += 4;
      return;
    }
    case "spacer":
      layout.y += block.size ?? 12;
      return;
    case "signatures":
      drawSignatures(layout, block.rows);
      return;
  }
}

const MARK_COLOR = "#c81e1e";

/** One picture as large as a page of its own allows, with ringed numbers. */
function drawSheet(
  layout: Layout,
  block: Extract<PdfBlock, { type: "sheet" }>,
) {
  const { doc } = layout;
  const size = imageSize(doc, block.data);
  if (!size) return;
  doc.addPage({
    ...doc.options,
    layout: size.width > size.height ? "landscape" : "portrait",
  });
  const scale = Math.min(
    layout.width / size.width,
    (layout.bottom - MARGIN) / size.height,
  );
  const width = size.width * scale;
  const height = size.height * scale;
  const left = layout.left + (layout.width - width) / 2;
  doc.image(Buffer.from(block.data), left, MARGIN, { width, height });
  doc
    .rect(left, MARGIN, width, height)
    .lineWidth(0.6)
    .strokeColor(COLORS.rule)
    .stroke();
  const style: Style = { size: 7, weight: "bold", color: MARK_COLOR };
  for (const mark of block.marks) {
    const line = layout.lines(mark.label, 100, style)[0];
    if (!line) continue;
    const radius = Math.max(6.5, line.width / 2 + 2.5);
    const x = left + mark.x * width;
    const y = MARGIN + mark.y * height;
    doc
      .circle(x, y, radius)
      .lineWidth(0.9)
      .fillAndStroke("#ffffff", MARK_COLOR);
    layout.drawLines(
      [line],
      x - line.width / 2,
      y - layout.lineHeight(style) / 2 - 0.4,
      style,
    );
  }
  // What follows starts on a page of the document's own shape.
  layout.y = layout.bottom + 1;
}

/** A record's signature manifest: picture, name, meaning, time and hash. */
function drawSignatures(
  layout: Layout,
  rows: Extract<PdfBlock, { type: "signatures" }>["rows"],
) {
  const { doc } = layout;
  const imageBox = { width: 96, height: 32 };
  for (const row of rows) {
    const textLeft = layout.left + imageBox.width + 12;
    const textWidth = layout.width - imageBox.width - 12;
    const lines = [
      [
        row.name,
        layout.text(row.meaning),
        row.method && layout.text(row.method),
      ]
        .filter(Boolean)
        .join(" · "),
      layout.text({ date: row.signedAt, time: true }),
      layout.t("pdf:signatures.hash", { hash: row.hash.slice(0, 16) }),
      ...(row.comment ? [row.comment] : []),
    ];
    const heights = lines.map((text, index) =>
      layout.lines(text, textWidth, index === 0 ? strongStyle : labelStyle),
    );
    const textHeight = heights.reduce(
      (sum, block, index) =>
        sum +
        block.length *
          layout.lineHeight(index === 0 ? strongStyle : labelStyle),
      0,
    );
    const height = Math.max(imageBox.height, textHeight) + 10;
    layout.ensure(height);
    const top = layout.y;
    const size = row.image ? imageSize(doc, row.image) : null;
    if (row.image && size) {
      const scale = Math.min(
        imageBox.width / size.width,
        imageBox.height / size.height,
      );
      doc.image(Buffer.from(row.image), layout.left, top, {
        width: size.width * scale,
        height: size.height * scale,
      });
    }
    let y = top;
    heights.forEach((block, index) => {
      const style = index === 0 ? strongStyle : labelStyle;
      y += layout.drawLines(block, textLeft, y, style);
    });
    layout.y = top + height;
    layout.rule(layout.y - 5);
  }
  layout.y += 4;
}

/** The layout's watermark, faint and centred, before the page's own ink. */
function drawWatermark(layout: Layout) {
  const { doc, design } = layout;
  if (!design.watermark) return;
  const size = imageSize(doc, design.watermark);
  if (!size) return;
  const { width: pageWidth, height: pageHeight } = doc.page;
  const scale = Math.min(
    (pageWidth * 0.6) / size.width,
    (pageHeight * 0.5) / size.height,
  );
  const width = size.width * scale;
  const height = size.height * scale;
  doc.save();
  doc.opacity(0.08);
  doc.image(
    Buffer.from(design.watermark),
    (pageWidth - width) / 2,
    (pageHeight - height) / 2,
    { width, height },
  );
  doc.restore();
}

/** The layout's logo and header text, above the title. */
function drawBrandBand(layout: Layout) {
  const { doc, design } = layout;
  if (!design.logo && !design.headerText) return;
  const top = layout.y;
  let logoHeight = 0;
  let logoWidth = 0;
  const size = design.logo ? imageSize(doc, design.logo) : null;
  if (design.logo && size) {
    const scale = Math.min(140 / size.width, 40 / size.height);
    logoWidth = size.width * scale;
    logoHeight = size.height * scale;
    doc.image(Buffer.from(design.logo), layout.left, top, {
      width: logoWidth,
      height: logoHeight,
    });
  }
  let textHeight = 0;
  if (design.headerText) {
    const width = layout.width - (logoWidth ? logoWidth + 16 : 0);
    const lines = layout
      .lines(
        fillPdfVariables(design.headerText, layout.variables),
        width,
        labelStyle,
      )
      .slice(0, 5);
    textHeight = layout.drawLines(
      lines,
      layout.left + layout.width - width,
      top,
      labelStyle,
      { width, align: "right" },
    );
  }
  layout.y = top + Math.max(logoHeight, textHeight) + 12;
}

async function drawHeader(layout: Layout, spec: PdfSpec) {
  drawBrandBand(layout);
  const { doc } = layout;
  const qrSize = 64;
  const imageWidth = 72;
  let right = layout.left + layout.width;
  const top = layout.y;
  let asideHeight = 0;
  if (spec.headerQr) {
    right -= qrSize;
    await drawQr(layout, spec.headerQr, right, top, qrSize);
    asideHeight = qrSize;
    right -= 12;
  }
  const image = spec.headerImage ? imageSize(doc, spec.headerImage) : null;
  if (spec.headerImage && image) {
    const height = Math.min(qrSize, (image.height / image.width) * imageWidth);
    const width = (image.width / image.height) * height;
    right -= width;
    doc.image(Buffer.from(spec.headerImage), right, top, { width, height });
    asideHeight = Math.max(asideHeight, height);
    right -= 12;
  }
  const textWidth = right - layout.left;
  const titleStyle: Style = {
    size: SIZES.title,
    weight: "bold",
    color: layout.accent.text,
  };
  let y = top;
  y += layout.drawLines(
    layout.lines(layout.text(spec.title), textWidth, titleStyle),
    layout.left,
    y,
    titleStyle,
  );
  if (spec.subtitle) {
    const style: Style = {
      size: SIZES.subtitle,
      weight: "regular",
      color: COLORS.muted,
    };
    y += layout.drawLines(
      layout.lines(spec.subtitle, textWidth, style),
      layout.left,
      y,
      style,
    );
  }
  layout.y = Math.max(y, top + asideHeight) + 8;
  if (spec.meta?.length) keyValueGrid(layout, spec.meta, 3);
  layout.rule(layout.y);
  layout.y += 10;
}

function drawFooters(
  layout: Layout,
  spec: PdfSpec,
  options: RenderPdfOptions,
  locale: string,
) {
  const { doc } = layout;
  const range = doc.bufferedPageRange();
  const generated = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: options.timeZone || "UTC",
  }).format(options.now ?? new Date());
  const left = layout.t("pdf:footer.generated", {
    workspace: options.workspaceName,
    date: generated,
  });
  for (let index = 0; index < range.count; index += 1) {
    doc.switchToPage(range.start + index);
    const y = doc.page.height - MARGIN - FOOTER_SPACE + 14;
    const pageText = layout.t("pdf:footer.page", {
      page: index + 1,
      total: range.count,
    });
    const pageWidth = layout.lines(pageText, layout.width, labelStyle)[0]
      ?.width as number;
    if (layout.design.footerText) {
      const footer = layout
        .lines(
          fillPdfVariables(layout.design.footerText, layout.variables),
          layout.width,
          labelStyle,
        )
        .slice(0, 1);
      const width = footer[0]?.width ?? 0;
      layout.drawLines(
        footer,
        layout.left + Math.max(0, (layout.width - width) / 2),
        y - 4 - FOOTER_TEXT_SPACE,
        labelStyle,
      );
    }
    layout.rule(y - 4);
    const leftLines = layout.lines(
      `${left} · ${layout.text(spec.title)}`,
      layout.width - pageWidth - 16,
      labelStyle,
    );
    layout.drawLines(leftLines.slice(0, 1), layout.left, y, labelStyle);
    layout.drawLines(
      layout.lines(pageText, layout.width, labelStyle),
      layout.left,
      y,
      labelStyle,
      { width: layout.width, align: "right" },
    );
  }
}

/** A value as printed text in `locale`. */
export function formatValue(
  value: PdfValue,
  t: PdfTranslate,
  locale: string,
  timeZone: string,
): string {
  if (typeof value === "string") return value;
  if ("t" in value) return t(value.t, value.values);
  if ("pairs" in value) {
    const text = (part: PdfValue) => formatValue(part, t, locale, timeZone);
    return value.pairs
      .map((pair) => `${text(pair.label)}: ${text(pair.value) || "—"}`)
      .join("\n");
  }
  if ("date" in value) {
    if (Number.isNaN(value.date.getTime())) return "";
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      ...(value.time ? { timeStyle: "short" } : {}),
      timeZone,
    }).format(value.date);
  }
  const number = Number(value.number);
  if (!Number.isFinite(number)) return value.number;
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(
    number,
  );
}

/** The paper a locale prints on by default. */
export function defaultPaper(locale: string): PdfPaper {
  return pdfLocale(locale) === "en-US" ? "LETTER" : "A4";
}

/** Renders a document spec to PDF bytes in the requester's locale. */
export async function renderPdf(
  fullSpec: PdfSpec,
  options: RenderPdfOptions,
): Promise<Buffer> {
  // The workspace's layout for this document (named by its title key), or a
  // preview's draft; the editor's preview hears what the document had.
  const design = await layoutFor(options.workspaceId, fullSpec.title.t);
  reportOutline(fullSpec.title.t, outlineOf(fullSpec));
  const spec = applyPdfLayout(fullSpec, design);
  const locale = pdfLocale(options.locale);
  const t = pdfTranslator(locale);
  const doc = new PDFDocument({
    size: options.paper ?? defaultPaper(locale),
    margin: MARGIN,
    bufferPages: true,
    autoFirstPage: true,
    lang: locale,
    info: {
      Title: [t(spec.title.t, spec.title.values), spec.subtitle]
        .filter(Boolean)
        .join(" · "),
      Creator: "Margaya",
      Producer: "Margaya",
    },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const layout = new Layout(doc, t, locale, options.timeZone || "UTC", design);
  layout.variables = {
    workspace: options.workspaceName,
    document: t(spec.title.t, spec.title.values),
    reference: spec.subtitle ?? "",
    date: new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeZone: options.timeZone || "UTC",
    }).format(options.now ?? new Date()),
  };
  if (design.watermark) {
    drawWatermark(layout);
    doc.on("pageAdded", () => drawWatermark(layout));
  }
  await drawHeader(layout, spec);
  for (const block of spec.blocks) await drawBlock(layout, block);
  drawFooters(layout, spec, options, locale);
  doc.end();
  return done;
}

/** A safe download name: letters, digits, dot, dash and underscore. */
export function pdfFileName(stem: string): string {
  const clean = stem
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return `${clean || "document"}.pdf`;
}
