import type { QrLabel } from "./targets";

// Printable label sheets. Sizes follow common sticker sheets on A4 and US
// Letter; every measure is in millimetres so the print matches the paper.

export type LabelSheetId =
  | "a4-3x7"
  | "a4-2x4"
  | "a4-3x4-square"
  | "letter-2x5"
  | "letter-2x3"
  | "a4-1";

export type LabelSheet = {
  id: LabelSheetId;
  paper: "A4" | "Letter";
  pageWidth: number;
  pageHeight: number;
  columns: number;
  rows: number;
  labelWidth: number;
  labelHeight: number;
  /** Space between labels. */
  gapX: number;
  gapY: number;
};

const A4 = { paper: "A4" as const, pageWidth: 210, pageHeight: 297 };
const LETTER = {
  paper: "Letter" as const,
  pageWidth: 215.9,
  pageHeight: 279.4,
};

export const LABEL_SHEETS: readonly LabelSheet[] = [
  {
    id: "a4-3x7",
    ...A4,
    columns: 3,
    rows: 7,
    labelWidth: 63.5,
    labelHeight: 38.1,
    gapX: 2.5,
    gapY: 0,
  },
  {
    id: "a4-2x4",
    ...A4,
    columns: 2,
    rows: 4,
    labelWidth: 99.1,
    labelHeight: 67.7,
    gapX: 2.5,
    gapY: 0,
  },
  {
    id: "a4-3x4-square",
    ...A4,
    columns: 3,
    rows: 4,
    labelWidth: 60,
    labelHeight: 60,
    gapX: 5,
    gapY: 5,
  },
  {
    id: "letter-2x5",
    ...LETTER,
    columns: 2,
    rows: 5,
    labelWidth: 101.6,
    labelHeight: 50.8,
    gapX: 4.8,
    gapY: 0,
  },
  {
    id: "letter-2x3",
    ...LETTER,
    columns: 2,
    rows: 3,
    labelWidth: 101.6,
    labelHeight: 84.7,
    gapX: 4.8,
    gapY: 0,
  },
  {
    id: "a4-1",
    ...A4,
    columns: 1,
    rows: 1,
    labelWidth: 150,
    labelHeight: 180,
    gapX: 0,
    gapY: 0,
  },
];

export const DEFAULT_LABEL_SHEET: LabelSheetId = "a4-3x7";
export const MAX_LABEL_COPIES = 50;
/** One print run; more labels than this belong in several runs. */
export const MAX_LABELS_PER_PRINT = 500;

export function labelSheet(id: string): LabelSheet {
  return (
    LABEL_SHEETS.find((sheet) => sheet.id === id) ??
    (LABEL_SHEETS[0] as LabelSheet)
  );
}

/** Page margins that centre the grid on the paper. */
export function sheetMargins(sheet: LabelSheet) {
  const gridWidth =
    sheet.columns * sheet.labelWidth + (sheet.columns - 1) * sheet.gapX;
  const gridHeight =
    sheet.rows * sheet.labelHeight + (sheet.rows - 1) * sheet.gapY;
  return {
    left: Math.max(0, (sheet.pageWidth - gridWidth) / 2),
    top: Math.max(0, (sheet.pageHeight - gridHeight) / 2),
  };
}

/**
 * The code's side in mm: as large as the label allows once a title line
 * (and a second line when there is a subtitle) sits under it, never under
 * 15 mm, the smallest size phone cameras read reliably at arm's length.
 */
export function labelCodeSize(sheet: LabelSheet, lines = 1): number {
  const padding = 3;
  const lineHeight = sheet.labelHeight >= 60 ? 6 : 4.2;
  const byHeight = sheet.labelHeight - padding * 2 - lines * lineHeight;
  const byWidth = sheet.labelWidth - padding * 2;
  return Math.max(15, Math.floor(Math.min(byHeight, byWidth) * 10) / 10);
}

/**
 * Labels laid out on pages: each label `copies` times in a row, starting
 * after `skip` used positions on the first sheet (a part-used sheet).
 * Empty cells are null.
 */
export function paginateLabels(
  labels: readonly QrLabel[],
  sheet: LabelSheet,
  { copies = 1, skip = 0 }: { copies?: number; skip?: number } = {},
): (QrLabel | null)[][] {
  const perPage = sheet.columns * sheet.rows;
  const count = Math.min(MAX_LABEL_COPIES, Math.max(1, Math.floor(copies)));
  const offset = Math.min(perPage - 1, Math.max(0, Math.floor(skip)));
  const cells: (QrLabel | null)[] = Array.from({ length: offset }, () => null);
  for (const label of labels) {
    for (let copy = 0; copy < count; copy += 1) {
      if (cells.length - offset >= MAX_LABELS_PER_PRINT) break;
      cells.push(label);
    }
  }
  if (cells.length === offset) return [];
  const pages: (QrLabel | null)[][] = [];
  for (let start = 0; start < cells.length; start += perPage) {
    const page = cells.slice(start, start + perPage);
    while (page.length < perPage) page.push(null);
    pages.push(page);
  }
  return pages;
}
