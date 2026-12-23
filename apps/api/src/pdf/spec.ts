import type { PdfTextKey, PdfTextValues } from "./text";

// The block model a document builder returns. Fixed layouts, no template
// editor: a builder lists blocks and the engine lays them out.
//
// Every printed word is a static i18n key (a `PdfLabel`), translated into
// the requester's locale when the PDF renders. Record data (numbers, names,
// quantities) is a plain string and prints as it is. Titles, labels and
// column headers accept only keys, so English can't slip in as data.

/** A static i18n key and its placeholder values. */
export type PdfLabel = { t: PdfTextKey; values?: PdfTextValues };

/** A date (or date and time), printed in the reader's locale and zone. */
export type PdfDate = { date: Date; time?: boolean };

/** A decimal string, printed with the reader's digit grouping. */
export type PdfNumber = { number: string };

/**
 * Record data printed as it is, a translated word (an enum value), or a
 * date or number formatted for the reader, or "label: value" pairs in one
 * cell.
 */
export type PdfValue =
  | string
  | PdfLabel
  | PdfDate
  | PdfNumber
  | { pairs: { label: PdfValue; value: PdfValue }[] };

export type PdfKeyValue = { label: PdfLabel; value: PdfValue };

export type PdfColumn = {
  header: PdfLabel;
  /** Share of the table width; columns without one split what is left. */
  width?: number;
  align?: "left" | "right";
};

export type PdfBlock =
  | { type: "heading"; text: PdfLabel }
  | { type: "text"; text: PdfValue; tone?: "normal" | "muted" }
  | { type: "keyValue"; rows: PdfKeyValue[]; columns?: 1 | 2 }
  /** What a table adds up to, under its last column; the last row stands out. */
  | { type: "totals"; rows: PdfKeyValue[] }
  | {
      type: "table";
      columns: PdfColumn[];
      rows: PdfValue[][];
      /** Printed instead of the table when it has no rows. */
      empty?: PdfLabel;
      /** Rows indented by level (a multi-level BOM). Same length as rows. */
      indent?: number[];
    }
  | {
      type: "image";
      /** PNG or JPEG bytes; anything else is left out. */
      data: Uint8Array;
      width?: number;
      caption?: PdfLabel;
    }
  | {
      /** A page of its own, turned to fit: a drawing with its balloons. */
      type: "sheet";
      /** PNG or JPEG bytes; anything else is left out. */
      data: Uint8Array;
      /** Numbers in a ring; `x` and `y` are shares of the picture. */
      marks: { x: number; y: number; label: string }[];
    }
  | { type: "qr"; value: string; size?: number; caption?: PdfValue }
  | { type: "spacer"; size?: number }
  | {
      /** A record's signature manifest (signature/pdf.ts). */
      type: "signatures";
      rows: PdfSignatureRow[];
    };

export type PdfSignatureRow = {
  name: string;
  meaning: PdfLabel;
  signedAt: Date;
  /** SHA-256 of what was signed, printed shortened. */
  hash: string;
  comment?: string | null;
  /** The signer's own signature picture (PNG or JPEG). */
  image?: Uint8Array | null;
  /** How they signed, when not with their password (a passkey). */
  method?: PdfLabel | null;
};

export type PdfSpec = {
  /** The document's name, for example "Item sheet". */
  title: PdfLabel;
  /** What it is about, for example "P-0042 · Bracket" (record data). */
  subtitle?: string;
  /** Short facts printed under the title. */
  meta?: PdfKeyValue[];
  /** A thumbnail printed beside the title (PNG or JPEG). */
  headerImage?: Uint8Array;
  /** A QR code printed in the top corner, for example the record number. */
  headerQr?: string;
  blocks: PdfBlock[];
  /** The download name without extension, for example "item-P-0042". */
  fileName: string;
};

export type PdfPaper = "A4" | "LETTER";
