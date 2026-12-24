import PDFDocument from "pdfkit";
import type { LabelElement } from "../database/schema";
import {
  bundledFont,
  cjkFaceFor,
  cjkFont,
  type FontScript,
  type FontWeight,
  printableText,
  scriptRuns,
} from "../pdf/fonts";
import { qrMatrix } from "../pdf/qr";
import { gs1ElementString, parseGs1 } from "../scan/gs1";
import { code128FieldData, code128Runs, code128Width } from "./code128";
import { type DataMatrix, dataMatrix, dataMatrixZpl } from "./datamatrix";
import { elementValue } from "./label-fields";

// One label design, two outputs: a PDF with one page per label (any office
// printer, or a download) and ZPL for thermal printers. Both read the same
// elements in millimetres from the top left, so what the designer shows is
// what prints.

export type LabelDesign = {
  widthMm: number;
  heightMm: number;
  elements: readonly LabelElement[];
};

const PT_PER_MM = 72 / 25.4;
/** Room for the human-readable text under a barcode. */
const BARCODE_TEXT_MM = 3.2;

const pt = (mm: number) => mm * PT_PER_MM;

/**
 * The DataMatrix of a value: GS1 when it is written with AIs in brackets
 * ("(01)09501101530003(10)L-1"), plain otherwise.
 */
export function labelDataMatrix(value: string): DataMatrix | null {
  if (value.startsWith("(")) {
    const gs1 = parseGs1(value);
    // Fixed-length fields first, so that only variable ones need FNC1.
    if (gs1) return dataMatrix(gs1ElementString(gs1.elements), true);
  }
  return dataMatrix(value);
}

export async function renderLabelPdf(
  design: LabelDesign,
  data: Record<string, string>,
  copies = 1,
): Promise<Buffer> {
  return renderLabelsPdf(design, [data], copies);
}

/** One page per label: each record's labels in turn, `copies` of each. */
export async function renderLabelsPdf(
  design: LabelDesign,
  records: readonly Record<string, string>[],
  copies = 1,
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: [pt(design.widthMm), pt(design.heightMm)],
    margin: 0,
    autoFirstPage: false,
    info: { Creator: "Margaya", Producer: "Margaya" },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const qrs = new Map<string, Awaited<ReturnType<typeof qrMatrix>>>();
  for (const data of records) {
    for (const element of design.elements) {
      if (element.type !== "qr") continue;
      const value = elementValue(element, data);
      if (value && !qrs.has(value)) qrs.set(value, await qrMatrix(value));
    }
  }
  for (const data of records) {
    for (let copy = 0; copy < Math.max(1, copies); copy += 1) {
      doc.addPage({
        size: [pt(design.widthMm), pt(design.heightMm)],
        margin: 0,
      });
      for (const element of design.elements) {
        drawElement(doc, element, data, qrs);
      }
    }
  }
  doc.end();
  return done;
}

type Doc = PDFKit.PDFDocument;

/**
 * The font that draws a script. Registered once per document by name, so it
 * is embedded once however many labels use it.
 */
function useFont(
  doc: Doc,
  script: FontScript,
  weight: FontWeight,
  all: string,
) {
  const cjk = script === "cjk" ? cjkFont() : null;
  if (cjk) {
    const locale = /[\u3040-\u30ff]/.test(all)
      ? "ja-JP"
      : /[\uac00-\ud7af]/.test(all)
        ? "ko-KR"
        : "zh-CN";
    const face = cjkFaceFor(locale);
    doc.registerFont(face, cjk, face);
    return doc.font(face);
  }
  const family = script === "deva" ? "deva" : "base";
  const name = `label-${family}-${weight}`;
  doc.registerFont(name, bundledFont(family, weight));
  return doc.font(name);
}

type TextBox = {
  x: number;
  y: number;
  w: number;
  h?: number;
  size: number;
  weight: FontWeight;
  align: "left" | "center" | "right";
};

/**
 * Text in the fonts it needs: item names come in every language of the app,
 * and the base font has no Chinese, Japanese, Korean or Devanagari. The CJK
 * font draws Latin letters too, so such a text is one run; Devanagari and
 * Latin letters take turns.
 */
function drawText(doc: Doc, raw: string, box: TextBox) {
  const text = printableText(raw);
  const { x, y, w, h, size, weight, align } = box;
  const options = {
    width: w,
    lineGap: 0,
    ...(h === undefined ? { lineBreak: false } : { height: h, ellipsis: true }),
  };
  const found = scriptRuns(text);
  const scripts = new Set(found.map((run) => run.script));
  const only = scripts.size === 1 ? found[0]?.script : null;
  const script = only ?? (scripts.has("deva") ? null : "cjk");
  if (script) {
    useFont(doc, script, weight, text).fontSize(size);
    doc.text(text, x, y, { ...options, align });
    return;
  }
  const runs = found.map((run) => {
    useFont(doc, run.script, weight, text).fontSize(size);
    return { ...run, width: doc.widthOfString(run.text) };
  });
  const total = runs.reduce((sum, run) => sum + run.width, 0);
  const fits = total <= w;
  let at =
    !fits || align === "left"
      ? x
      : align === "center"
        ? x + (w - total) / 2
        : x + w - total;
  runs.forEach((run, index) => {
    useFont(doc, run.script, weight, text).fontSize(size);
    if (fits) {
      doc.text(run.text, at, y, { lineBreak: false });
      at += run.width;
    } else {
      const continued = index < runs.length - 1;
      if (index === 0) doc.text(run.text, x, y, { ...options, continued });
      else doc.text(run.text, { continued });
    }
  });
}

function drawElement(
  doc: PDFKit.PDFDocument,
  element: LabelElement,
  data: Record<string, string>,
  qrs: Map<string, Awaited<ReturnType<typeof qrMatrix>>>,
) {
  const x = pt(element.x);
  const y = pt(element.y);
  const w = pt(element.w);
  const h = pt(element.h);
  const thickness = pt(element.thickness ?? 0.3);
  doc.fillColor("#000000").strokeColor("#000000");
  switch (element.type) {
    case "text":
    case "field": {
      const value = elementValue(element, data);
      if (!value) return;
      drawText(doc, value, {
        x,
        y,
        w,
        h,
        size: element.size ?? 10,
        weight: element.bold ? "bold" : "regular",
        align: element.align ?? "left",
      });
      return;
    }
    case "barcode": {
      const value = elementValue(element, data);
      if (!value) return;
      const withText = element.h >= 8;
      const barHeight = withText ? h - pt(BARCODE_TEXT_MM) : h;
      const module = w / code128Width(value);
      let cursor = x;
      code128Runs(value).forEach((width, index) => {
        if (index % 2 === 0) {
          doc.rect(cursor, y, width * module, barHeight).fill();
        }
        cursor += width * module;
      });
      if (withText) {
        drawText(doc, value, {
          x,
          y: y + barHeight + 1,
          w,
          size: 7,
          weight: "regular",
          align: "center",
        });
      }
      return;
    }
    case "qr": {
      const value = elementValue(element, data);
      const matrix = value ? qrs.get(value) : null;
      if (!matrix) return;
      const size = Math.min(w, h);
      const cell = size / matrix.size;
      matrix.data.forEach((row, rowIndex) => {
        row.forEach((dark, column) => {
          if (dark) {
            doc.rect(x + column * cell, y + rowIndex * cell, cell, cell).fill();
          }
        });
      });
      return;
    }
    case "datamatrix": {
      const matrix = labelDataMatrix(elementValue(element, data));
      if (!matrix) return;
      const cell = Math.min(w, h) / matrix.size;
      matrix.data.forEach((row, rowIndex) => {
        row.forEach((dark, column) => {
          if (dark) {
            doc.rect(x + column * cell, y + rowIndex * cell, cell, cell).fill();
          }
        });
      });
      return;
    }
    case "line": {
      if (element.w >= element.h) {
        doc.rect(x, y, w, Math.max(thickness, h)).fill();
      } else {
        doc.rect(x, y, Math.max(thickness, w), h).fill();
      }
      return;
    }
    case "box": {
      doc.lineWidth(thickness).rect(x, y, w, h).stroke();
      return;
    }
  }
}

// --- ZPL ---------------------------------------------------------------------

/** Field data with ^, ~ and \ written as hex escapes (used with ^FH). */
export function zplText(value: string): string {
  return value
    .replace(/\\/g, "\\5C")
    .replace(/\^/g, "\\5E")
    .replace(/~/g, "\\7E")
    .replace(/[\r\n]+/g, " ");
}

export async function renderLabelZpl(
  design: LabelDesign,
  data: Record<string, string>,
  options: { dpi: number; copies?: number },
): Promise<string> {
  const dots = (mm: number) =>
    Math.max(0, Math.round((mm * options.dpi) / 25.4));
  const lines = [
    "^XA",
    "^CI28",
    `^PW${dots(design.widthMm)}`,
    `^LL${dots(design.heightMm)}`,
    "^LH0,0",
  ];
  for (const element of design.elements) {
    const x = dots(element.x);
    const y = dots(element.y);
    const w = Math.max(1, dots(element.w));
    const h = Math.max(1, dots(element.h));
    const thickness = Math.max(1, dots(element.thickness ?? 0.3));
    switch (element.type) {
      case "text":
      case "field": {
        const value = elementValue(element, data);
        if (!value) break;
        const font = Math.max(
          10,
          Math.round(((element.size ?? 10) * options.dpi) / 72),
        );
        const maxLines = Math.max(1, Math.floor(h / font));
        const align =
          element.align === "center"
            ? "C"
            : element.align === "right"
              ? "R"
              : "L";
        lines.push(
          `^FO${x},${y}^A0N,${font},${font}^FB${w},${maxLines},0,${align},0^FH\\^FD${zplText(value)}^FS`,
        );
        break;
      }
      case "barcode": {
        const value = elementValue(element, data);
        if (!value) break;
        const withText = element.h >= 8;
        const barHeight = withText ? Math.max(1, h - dots(BARCODE_TEXT_MM)) : h;
        const module = Math.max(
          1,
          Math.min(10, Math.floor(w / code128Width(value))),
        );
        lines.push(
          `^FO${x},${y}^BY${module},3,${barHeight}^BCN,${barHeight},${withText ? "Y" : "N"},N,N,N^FH\\^FD${zplText(code128FieldData(value))}^FS`,
        );
        break;
      }
      case "qr": {
        const value = elementValue(element, data);
        if (!value) break;
        const matrix = await qrMatrix(value);
        const modules = (matrix?.size ?? 25) + 8;
        const magnification = Math.max(
          1,
          Math.min(10, Math.floor(Math.min(w, h) / modules)),
        );
        lines.push(
          `^FO${x},${y}^BQN,2,${magnification}^FH\\^FDQA,${zplText(value)}^FS`,
        );
        break;
      }
      case "datamatrix": {
        const matrix = labelDataMatrix(elementValue(element, data));
        if (!matrix) break;
        const scale = Math.max(1, Math.floor(Math.min(w, h) / matrix.size));
        lines.push(`^FO${x},${y}${dataMatrixZpl(matrix, scale)}^FS`);
        break;
      }
      case "line": {
        lines.push(
          element.w >= element.h
            ? `^FO${x},${y}^GB${w},${thickness},${thickness}^FS`
            : `^FO${x},${y}^GB${thickness},${h},${thickness}^FS`,
        );
        break;
      }
      case "box": {
        lines.push(`^FO${x},${y}^GB${w},${h},${thickness}^FS`);
        break;
      }
    }
  }
  lines.push(`^PQ${Math.max(1, Math.min(500, options.copies ?? 1))}`, "^XZ");
  return `${lines.join("\n")}\n`;
}
