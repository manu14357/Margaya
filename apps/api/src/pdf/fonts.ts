import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Fonts for server PDFs. Every font is under the SIL Open Font License.
//
// - Latin, Greek, Cyrillic and Vietnamese: Noto Sans (regular and bold),
//   kept in the repo under apps/api/assets/fonts.
// - Devanagari: Noto Sans Devanagari (regular and bold), in the repo too.
// - Chinese, Japanese and Korean, and signs such as ≤ and →: one Noto Sans CJK collection (regular,
//   about 19 MB), too big for the repo. It is read on demand, only when a
//   document prints CJK text, from the fonts folder (the image downloads it
//   there at build time; `pnpm --filter @margaya/api pdf:fonts` does it
//   locally) or from the system font folders of common Linux packages. Bold
//   CJK text is drawn with a thin outline instead of a second 19 MB file.
//   Without the file the rest of the document still prints, and CJK
//   characters show as empty boxes; a warning is logged once.
//
// MARGAYA_PDF_FONTS_DIR points at another fonts folder.

export type FontScript = "base" | "deva" | "cjk";
export type FontWeight = "regular" | "bold";

export const CJK_FONT_FILE = "NotoSansCJK-Regular.ttc";

const BUNDLED = {
  base: { regular: "NotoSans-Regular.ttf", bold: "NotoSans-Bold.ttf" },
  deva: {
    regular: "NotoSansDevanagari-Regular.ttf",
    bold: "NotoSansDevanagari-Bold.ttf",
  },
} as const;

const SYSTEM_CJK_PATHS = [
  "/usr/share/fonts/noto/NotoSansCJK-Regular.ttc",
  "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
  "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
  "/usr/share/fonts/google-noto-cjk/NotoSansCJK-Regular.ttc",
];

/** The CJK face in the collection that suits a locale's glyph shapes. */
export function cjkFaceFor(locale: string): string {
  if (locale.startsWith("ja")) return "NotoSansCJKjp-Regular";
  if (locale.startsWith("ko")) return "NotoSansCJKkr-Regular";
  return "NotoSansCJKsc-Regular";
}

/** Folders searched for font files, first match wins. */
export function fontDirectories(): string[] {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dirs = [
    process.env.MARGAYA_PDF_FONTS_DIR,
    // src/pdf/fonts.ts, and the bundled dist/index.js.
    path.resolve(here, "../../assets/fonts"),
    path.resolve(here, "../assets/fonts"),
    path.resolve(process.cwd(), "assets/fonts"),
    path.resolve(process.cwd(), "apps/api/assets/fonts"),
  ];
  return [...new Set(dirs.filter((dir): dir is string => Boolean(dir)))];
}

function findFile(name: string, extra: readonly string[] = []) {
  for (const dir of fontDirectories()) {
    const candidate = path.join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return extra.find((candidate) => existsSync(candidate)) ?? null;
}

const cache = new Map<string, Buffer | null>();
let warnedCjk = false;

function load(key: string, find: () => string | null): Buffer | null {
  if (cache.has(key)) return cache.get(key) ?? null;
  const file = find();
  const data = file ? readFileSync(file) : null;
  cache.set(key, data);
  return data;
}

/** A bundled font's bytes. Throws when the install is missing its fonts. */
export function bundledFont(
  script: Exclude<FontScript, "cjk">,
  weight: FontWeight,
): Buffer {
  const name = BUNDLED[script][weight];
  const data = load(`${script}:${weight}`, () => findFile(name));
  if (!data) {
    throw new Error(
      `PDF font ${name} not found. Looked in: ${fontDirectories().join(", ")}`,
    );
  }
  return data;
}

/** The CJK collection's bytes, or null when this install has none. */
export function cjkFont(): Buffer | null {
  const data = load("cjk", () => findFile(CJK_FONT_FILE, SYSTEM_CJK_PATHS));
  if (!data && !warnedCjk) {
    warnedCjk = true;
    console.warn(
      `PDF: ${CJK_FONT_FILE} not found, so Chinese, Japanese and Korean text prints as boxes. Run "pnpm --filter @margaya/api pdf:fonts" or set MARGAYA_PDF_FONTS_DIR.`,
    );
  }
  return data;
}

/** Test helper: forget loaded fonts (for example after changing the env). */
export function resetFontCache() {
  cache.clear();
  warnedCjk = false;
}

// ---------------------------------------------------------------------------
// Script runs

function isDevanagari(code: number) {
  return (
    (code >= 0x0900 && code <= 0x097f) ||
    (code >= 0xa8e0 && code <= 0xa8ff) ||
    (code >= 0x1cd0 && code <= 0x1cff)
  );
}

function isCjk(code: number) {
  return (
    (code >= 0x1100 && code <= 0x11ff) || // Hangul jamo
    (code >= 0x2e80 && code <= 0x2fdf) || // radicals
    (code >= 0x2ff0 && code <= 0x303f) || // CJK symbols and punctuation
    (code >= 0x3040 && code <= 0x33ff) || // kana, bopomofo, compatibility
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0xa960 && code <= 0xa97f) ||
    (code >= 0xac00 && code <= 0xd7ff) || // Hangul syllables
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xffef) || // full- and half-width forms
    (code >= 0x20000 && code <= 0x3134f)
  );
}

/**
 * Signs the base font lacks and the CJK font has: Roman numerals, arrows,
 * comparison and other mathematical signs, circled numbers, shapes and
 * marks. A tolerance of "≤ 0.05" printed as an empty box without them.
 */
function isSymbol(code: number) {
  if (code === 0x2212 || code === 0x25cc) return false; // the base font's own
  return (
    (code >= 0x2160 && code <= 0x217f) ||
    (code >= 0x2190 && code <= 0x23ff) ||
    (code >= 0x2460 && code <= 0x27bf)
  );
}

// In neither font, each with a sign that reads the same.
const LOOKALIKES: Record<string, string> = { "⌀": "Ø", "☐": "□", "✔": "✓" };

/** `text` with the few signs no font here draws replaced by their likes. */
export function printableText(text: string): string {
  return text.replace(/[⌀☐✔]/gu, (sign) => LOOKALIKES[sign] ?? sign);
}

/** Spaces and joiners join the run they sit in instead of starting one. */
function isNeutral(char: string) {
  return /^[\s​-‍⁠]$/u.test(char);
}

export function scriptOf(char: string): FontScript | null {
  if (isNeutral(char)) return null;
  const code = char.codePointAt(0) ?? 0;
  if (isDevanagari(code)) return "deva";
  if (isCjk(code) || isSymbol(code)) return "cjk";
  return "base";
}

export type ScriptRun = { script: FontScript; text: string };

/** `text` split into runs that one font each can draw. */
export function scriptRuns(text: string): ScriptRun[] {
  const runs: ScriptRun[] = [];
  let pending = "";
  for (const char of text) {
    const script = scriptOf(char);
    const last = runs[runs.length - 1];
    if (script === null) {
      if (last) last.text += char;
      else pending += char;
      continue;
    }
    if (last && last.script === script) {
      last.text += char;
    } else {
      runs.push({ script, text: pending + char });
      pending = "";
    }
  }
  if (pending) runs.push({ script: "base", text: pending });
  return runs;
}

/** Whether any character of `text` needs the CJK font. */
export function needsCjk(text: string): boolean {
  for (const char of text) if (scriptOf(char) === "cjk") return true;
  return false;
}
