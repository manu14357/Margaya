import { inflateSync } from "node:zlib";

// Reads back what a rendered PDF embeds, without a PDF library: the subset
// fonts' names and the characters their ToUnicode maps cover (the glyphs
// that were actually drawn).

export function embeddedFonts(pdf: Buffer): string[] {
  const names = pdf
    .toString("latin1")
    .match(/\/BaseFont \/[A-Z]{6}\+([^\s/]+)/g);
  return [
    ...new Set((names ?? []).map((name) => name.split("+")[1] as string)),
  ];
}

/** Every character the document's fonts map back to Unicode. */
export function drawnCharacters(pdf: Buffer): Set<string> {
  const text = pdf.toString("latin1");
  const chars = new Set<string>();
  const start = /stream\r?\n/g;
  let match: RegExpExecArray | null = start.exec(text);
  while (match) {
    const from = match.index + match[0].length;
    const to = text.indexOf("endstream", from);
    let body = "";
    try {
      body = inflateSync(pdf.subarray(from, to)).toString("latin1");
    } catch {
      // Not a compressed stream (an image or font program).
    }
    if (body.includes("begincmap")) {
      // Destinations sit in the ranges' arrays as UTF-16 code units, one
      // glyph per <...> (several units for a shaped cluster).
      for (const list of body.match(/\[[^\]]*\]/g) ?? []) {
        for (const entry of list.match(/<[^>]*>/g) ?? []) {
          const units = entry
            .slice(1, -1)
            .trim()
            .split(/\s+/)
            .map((hex) => Number.parseInt(hex, 16));
          for (const char of String.fromCharCode(...units)) {
            if ((char.codePointAt(0) ?? 0) > 0x1f) chars.add(char);
          }
        }
      }
    }
    match = start.exec(text);
  }
  return chars;
}
