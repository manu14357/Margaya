import { encode } from "uqr";

// QR codes are drawn in the browser: nothing about a code leaves the device.
// Medium error correction survives smudges and scratches on a label while
// keeping codes for long links small enough to scan from a metre away.

export type QrMatrix = { size: number; data: boolean[][] };

/** The modules of a code for `text`, with a quiet zone of `margin` modules. */
export function qrMatrix(text: string, margin = 4): QrMatrix {
  const result = encode(text, { ecc: "M", border: margin });
  return { size: result.size, data: result.data };
}

/** One SVG path drawing every dark module, in module units. */
export function qrPath({ size, data }: QrMatrix): string {
  const parts: string[] = [];
  for (let y = 0; y < size; y += 1) {
    const row = data[y] ?? [];
    let x = 0;
    while (x < size) {
      if (!row[x]) {
        x += 1;
        continue;
      }
      // Runs of dark modules become one rectangle: a much shorter path.
      let end = x;
      while (end < size && row[end]) end += 1;
      parts.push(`M${x} ${y}h${end - x}v1h${x - end}z`);
      x = end;
    }
  }
  return parts.join("");
}

/** A standalone SVG file of the code, black on white. */
export function qrSvgMarkup(text: string, pixels = 512): string {
  const matrix = qrMatrix(text);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pixels}" height="${pixels}" viewBox="0 0 ${matrix.size} ${matrix.size}" shape-rendering="crispEdges">`,
    `<rect width="${matrix.size}" height="${matrix.size}" fill="#fff"/>`,
    `<path d="${qrPath(matrix)}" fill="#000"/>`,
    "</svg>",
  ].join("");
}

/** A PNG of the code, `pixels` wide, drawn on a canvas. */
export async function qrPngBlob(text: string, pixels = 1024): Promise<Blob> {
  const matrix = qrMatrix(text);
  const scale = Math.max(1, Math.floor(pixels / matrix.size));
  const canvas = document.createElement("canvas");
  canvas.width = matrix.size * scale;
  canvas.height = matrix.size * scale;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is not available");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000";
  matrix.data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) context.fillRect(x * scale, y * scale, scale, scale);
    });
  });
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("No PNG"))),
      "image/png",
    ),
  );
}

/** A file name for a downloaded code: the title, made safe. */
export function qrFileName(title: string, extension: "png" | "svg"): string {
  const base =
    title
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .toLowerCase() || "qr-code";
  return `${base}.${extension}`;
}
