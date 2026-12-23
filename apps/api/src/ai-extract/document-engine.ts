import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { crc32, deflateSync } from "node:zlib";
import { init, type WrappedPdfiumModule } from "@embedpdf/pdfium";
import PDFDocument from "pdfkit";
import { hasUsefulText, round, union, wordsToLines } from "./document-lines";
import type {
  Box,
  DocumentAnswer,
  DocumentJob,
  DocumentPage,
  DocumentWord,
  PageImage,
} from "./document-types";

// Reads PDFs and photos. Only the reader's own process loads this file
// (document-worker.ts): uploads come from anyone, and a file that loops or
// fills the memory must end that process, not the API. A photo becomes a
// page of a PDF first, so everything after that is one path.

/** Characters read from one page; more is a drawing's hatch or a data dump. */
const MAX_PAGE_CHARS = 60_000;
/** A photo larger than this is refused before anything unpacks it. */
const MAX_PHOTO_PIXELS = 60_000_000;
const WHITE = 0xffffffff;
/** Draw annotations (stamps, filled form fields) and tuned text. */
const RENDER_FLAGS = 0x01 | 0x02;
const PASSWORD_ERROR = 4;
/** A square to map page points into; large, because the answer is whole numbers. */
const UNIT = 1_000_000;

/** The engine's memory; its own types leave it out. */
const memoryOf = (pdfium: WrappedPdfiumModule) =>
  (pdfium.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;

let engine: Promise<WrappedPdfiumModule> | null = null;

async function loadEngine(): Promise<WrappedPdfiumModule> {
  const path = createRequire(import.meta.url).resolve(
    "@embedpdf/pdfium/pdfium.wasm",
  );
  const file = readFileSync(path);
  const wasmBinary = file.buffer.slice(
    file.byteOffset,
    file.byteOffset + file.byteLength,
  ) as ArrayBuffer;
  const pdfium = await init({ wasmBinary });
  pdfium.PDFiumExt_Init();
  return pdfium;
}

/** Width and height a photo declares, before anything decodes it. */
export function photoSize(
  bytes: Uint8Array,
  kind: "jpeg" | "png",
): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (kind === "png") {
    if (bytes.length < 24) return null;
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] as number;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Start-of-frame markers; C4, C8 and CC are something else.
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    ) {
      return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

/** The photo as a one-page PDF, turned the way the camera held it. */
async function photoAsPdf(
  bytes: Uint8Array,
  kind: "jpeg" | "png",
): Promise<Uint8Array | null> {
  const size = photoSize(bytes, kind);
  if (!size || size.width < 1 || size.height < 1) return null;
  if (size.width * size.height > MAX_PHOTO_PIXELS) return null;
  const pdf = new PDFDocument({ autoFirstPage: false, margin: 0 });
  const chunks: Buffer[] = [];
  const done = new Promise<void>((resolve, reject) => {
    pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
    pdf.on("end", resolve);
    pdf.on("error", reject);
  });
  // Not in the type: pdfkit turns the picture by its EXIF orientation.
  const image = (
    pdf as unknown as {
      openImage: (source: Buffer) => {
        width: number;
        height: number;
        orientation?: number;
      };
    }
  ).openImage(Buffer.from(bytes));
  const turned = (image.orientation ?? 1) > 4;
  const width = turned ? image.height : image.width;
  const height = turned ? image.width : image.height;
  pdf.addPage({ size: [width, height], margin: 0 });
  pdf.image(image as unknown as Buffer, 0, 0, { width, height });
  pdf.end();
  await done;
  return new Uint8Array(Buffer.concat(chunks));
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** BGRx pixels as a grey or RGB PNG without transparency. */
function toPng(
  pixels: Uint8Array,
  width: number,
  height: number,
  stride: number,
  grey: boolean,
): Uint8Array {
  const channels = grey ? 1 : 3;
  const line = width * channels;
  const rows = Buffer.alloc(height * (line + 1));
  const above = new Uint8Array(line);
  const current = new Uint8Array(line);
  for (let y = 0; y < height; y += 1) {
    const from = y * stride;
    for (let x = 0; x < width; x += 1) {
      const at = from + x * 4;
      const blue = pixels[at] as number;
      const green = pixels[at + 1] as number;
      const red = pixels[at + 2] as number;
      if (grey) {
        current[x] = (red * 77 + green * 150 + blue * 29) >> 8;
      } else {
        current[x * 3] = red;
        current[x * 3 + 1] = green;
        current[x * 3 + 2] = blue;
      }
    }
    // The "up" filter: neighbouring rows look alike, so they pack better.
    const to = y * (line + 1);
    rows[to] = 2;
    for (let x = 0; x < line; x += 1) {
      rows[to + 1 + x] = ((current[x] as number) - (above[x] as number)) & 255;
    }
    above.set(current);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = grey ? 0 : 2;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk("IHDR", header),
      pngChunk("IDAT", deflateSync(rows, { level: 6 })),
      pngChunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

function renderPage(
  pdfium: WrappedPdfiumModule,
  page: number,
  size: { width: number; height: number },
  side: number,
  grey: boolean,
  area: Box = { x: 0, y: 0, w: 1, h: 1 },
): PageImage {
  const scale = side / Math.max(size.width * area.w, size.height * area.h);
  const width = Math.max(1, Math.round(size.width * area.w * scale));
  const height = Math.max(1, Math.round(size.height * area.h * scale));
  const bitmap = pdfium.FPDFBitmap_Create(width, height, 0);
  if (!bitmap) throw new Error("No memory for the page");
  try {
    pdfium.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, WHITE);
    pdfium.FPDF_RenderPageBitmap(
      bitmap,
      page,
      // The page is drawn whole, shifted so its area falls on the picture.
      Math.round(-area.x * size.width * scale),
      Math.round(-area.y * size.height * scale),
      Math.round(size.width * scale),
      Math.round(size.height * scale),
      0,
      RENDER_FLAGS,
    );
    const stride = pdfium.FPDFBitmap_GetStride(bitmap);
    const start = pdfium.FPDFBitmap_GetBuffer(bitmap);
    // The view moves when the memory grows, so it is taken now.
    const pixels = memoryOf(pdfium).subarray(start, start + stride * height);
    return {
      mediaType: "image/png",
      bytes: toPng(pixels, width, height, stride, grey),
      width,
      height,
    };
  } finally {
    pdfium.FPDFBitmap_Destroy(bitmap);
  }
}

type Glyph = { char: string; box: Box; angle: number };

/**
 * Whether two letters that follow each other in the file stand apart: short
 * cells of a table come without a space or a line end between them.
 */
function isApart(
  a: Box,
  b: Box,
  angle: number,
  page: { width: number; height: number },
): boolean {
  const sideways = angle === 90 || angle === 270;
  const [from, to, along, across] = sideways
    ? ([a, b, "y", "x"] as const)
    : ([a, b, "x", "y"] as const);
  const side = { x: "w", y: "h" } as const;
  const scale = { x: page.width, y: page.height };
  const height = Math.max(from[side[across]], to[side[across]]) * scale[across];
  const shift =
    Math.abs(
      from[across] + from[side[across]] / 2 - to[across] - to[side[across]] / 2,
    ) * scale[across];
  const gap =
    (Math.max(from[along], to[along]) -
      Math.min(from[along] + from[side[along]], to[along] + to[side[along]])) *
    scale[along];
  // Slanted letters step sideways too, so only their distance counts.
  const slanted = angle % 90 !== 0;
  return gap > height || shift > height * (slanted ? 1.5 : 0.6);
}

/** The page's words with their places, in the order the file draws them. */
function readWords(
  pdfium: WrappedPdfiumModule,
  page: number,
  shape: { width: number; height: number },
): { words: DocumentWord[]; truncated: boolean } {
  const text = pdfium.FPDFText_LoadPage(page);
  const pageTurn = pdfium.FPDFPage_GetRotation(page) * 90;
  if (!text) return { words: [], truncated: false };
  const { wasmExports, getValue } = pdfium.pdfium;
  const scratch = wasmExports.malloc(16);
  try {
    const total = pdfium.FPDFText_CountChars(text);
    const count = Math.min(total, MAX_PAGE_CHARS);
    const words: DocumentWord[] = [];
    let glyphs: Glyph[] = [];
    const flush = () => {
      if (glyphs.length === 0) return;
      words.push({
        text: glyphs.map((glyph) => glyph.char).join(""),
        box: union(glyphs.map((glyph) => glyph.box)),
        angle: (glyphs[0] as Glyph).angle,
      });
      glyphs = [];
    };
    const place = (x: number, y: number) => {
      pdfium.FPDF_PageToDevice(
        page,
        0,
        0,
        UNIT,
        UNIT,
        0,
        x,
        y,
        scratch,
        scratch + 4,
      );
      return {
        x: getValue(scratch, "i32") / UNIT,
        y: getValue(scratch + 4, "i32") / UNIT,
      };
    };
    for (let at = 0; at < count; at += 1) {
      const code = pdfium.FPDFText_GetUnicode(text, at);
      const char = code > 0 ? String.fromCodePoint(code) : "";
      if (!char || /[\s\p{Cc}]/u.test(char)) {
        flush();
        continue;
      }
      if (!pdfium.FPDFText_GetLooseCharBox(text, at, scratch)) continue;
      const left = getValue(scratch, "float");
      const top = getValue(scratch + 4, "float");
      const right = getValue(scratch + 8, "float");
      const bottom = getValue(scratch + 12, "float");
      const a = place(left, top);
      const b = place(right, bottom);
      const box = {
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        w: Math.abs(b.x - a.x),
        h: Math.abs(b.y - a.y),
      };
      const turn = pdfium.FPDFText_GetCharAngle(text, at);
      const angle =
        (Math.round((Math.max(0, turn) * 180) / Math.PI) + pageTurn) % 360;
      const before = glyphs.at(-1);
      if (
        before &&
        (before.angle !== angle || isApart(before.box, box, angle, shape))
      ) {
        flush();
      }
      glyphs.push({ char, box, angle });
    }
    flush();
    return { words, truncated: total > count };
  } finally {
    wasmExports.free(scratch);
    pdfium.FPDFText_ClosePage(text);
  }
}

/** Runs one job. Throws nothing: a broken file is an answer, not an error. */
export async function readDocumentJob(
  job: DocumentJob,
): Promise<DocumentAnswer> {
  let source: Uint8Array | null = job.bytes;
  if (job.kind !== "pdf") {
    try {
      source = await photoAsPdf(job.bytes, job.kind);
    } catch {
      source = null;
    }
    if (!source) return { ok: false, reason: "unreadable" };
  }
  engine ??= loadEngine();
  const pdfium = await engine;
  const { wasmExports } = pdfium.pdfium;
  const pointer = wasmExports.malloc(source.length);
  if (!pointer) return { ok: false, reason: "too_complex" };
  // Taken after malloc: the view moves when the memory grows.
  memoryOf(pdfium).set(source, pointer);
  const file = pdfium.FPDF_LoadMemDocument(pointer, source.length, "");
  if (!file) {
    const locked = pdfium.FPDF_GetLastError() === PASSWORD_ERROR;
    wasmExports.free(pointer);
    return { ok: false, reason: locked ? "locked" : "unreadable" };
  }
  try {
    const pageCount = pdfium.FPDF_GetPageCount(file);
    if (pageCount < 1) return { ok: false, reason: "unreadable" };
    const numbers = (
      job.pages ?? Array.from({ length: pageCount }, (_, index) => index + 1)
    )
      .filter((number) => number >= 1 && number <= pageCount)
      .slice(0, job.maxPages);
    let truncated = job.pages === undefined && pageCount > job.maxPages;
    let images = 0;
    const pages: DocumentPage[] = [];
    for (const number of numbers) {
      const page = pdfium.FPDF_LoadPage(file, number - 1);
      if (!page) {
        truncated = true;
        continue;
      }
      try {
        const size = {
          width: pdfium.FPDF_GetPageWidthF(page),
          height: pdfium.FPDF_GetPageHeightF(page),
        };
        if (!(size.width > 0) || !(size.height > 0)) {
          truncated = true;
          continue;
        }
        const read = job.text
          ? readWords(pdfium, page, size)
          : { words: [], truncated: false };
        truncated ||= read.truncated;
        const lines = wordsToLines(read.words, number, size);
        const wanted =
          job.images === "always" ||
          (job.images === "when_no_text" && !hasUsefulText(lines));
        let image: PageImage | null = null;
        if (wanted) {
          if (images < job.maxImages) {
            image = renderPage(
              pdfium,
              page,
              size,
              job.imageSide,
              job.grey,
              job.area,
            );
            images += 1;
          } else {
            truncated = true;
          }
        }
        pages.push({
          page: number,
          width: round(size.width),
          height: round(size.height),
          lines,
          image,
        });
      } finally {
        pdfium.FPDF_ClosePage(page);
      }
    }
    return {
      ok: true,
      content: { kind: job.kind, pageCount, pages, truncated },
    };
  } finally {
    pdfium.FPDF_CloseDocument(file);
    wasmExports.free(pointer);
  }
}
