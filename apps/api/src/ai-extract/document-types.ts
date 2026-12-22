// What reading a file gives. Positions are fractions of the page (0 to 1)
// from its top left corner, as the page is shown (its own rotation applied),
// so they fit a picture of the page at any size.

export type Box = { x: number; y: number; w: number; h: number };

export type DocumentWord = {
  text: string;
  box: Box;
  /** Clockwise turn of the text in degrees: 0 reads left to right. */
  angle: number;
};

export type DocumentLine = {
  /** Stable within one reading of the file: "<page>:<line>", from 1. */
  id: string;
  text: string;
  box: Box;
  words: DocumentWord[];
};

export type DocumentPage = {
  /** From 1. */
  page: number;
  /** Points (1/72 inch); for a photo, one point per pixel. */
  width: number;
  height: number;
  /** Lines in reading order; empty when the page has no text layer. */
  lines: DocumentLine[];
  /** PNG of the page, only when asked for. */
  image: PageImage | null;
};

export type PageImage = {
  mediaType: "image/png";
  bytes: Uint8Array;
  width: number;
  height: number;
};

export type DocumentKind = "pdf" | "jpeg" | "png";

export type DocumentContent = {
  kind: DocumentKind;
  /** Pages in the file, also those past the limit. */
  pageCount: number;
  pages: DocumentPage[];
  /** Pages or text were left out because of the limits. */
  truncated: boolean;
};

/** Which pages come with a picture. */
export type ImageChoice = "never" | "when_no_text" | "always";

export type DocumentJob = {
  bytes: Uint8Array;
  kind: DocumentKind;
  /** Pages to read, from 1; the first `maxPages` when left out. */
  pages?: number[];
  maxPages: number;
  text: boolean;
  images: ImageChoice;
  /** At most this many pictures. */
  maxImages: number;
  /** Longest side of a picture, in pixels. */
  imageSide: number;
  /** Only this part of the page is drawn; the whole page when left out. */
  area?: Box;
  /** Grey pictures are smaller; models read them as well as colour. */
  grey: boolean;
};

export type DocumentFailure =
  /** Not a file this reader knows, or a broken one. */
  | "unreadable"
  /** The PDF asks for a password. */
  | "locked"
  | "timeout"
  /** The process ran out of memory or stopped. */
  | "too_complex";

export type DocumentAnswer =
  | { ok: true; content: DocumentContent }
  | { ok: false; reason: DocumentFailure };
