import { describe, expect, it } from "vitest";
import {
  cjkFaceFor,
  needsCjk,
  printableText,
  scriptRuns,
} from "../../../apps/api/src/pdf/fonts";
import {
  interpolate,
  pdfLocale,
  pdfTranslator,
} from "../../../apps/api/src/pdf/text";

describe("pdfTranslator", () => {
  it("reads the pdf namespace and fills placeholders", () => {
    const t = pdfTranslator("en-US");
    expect(t("pdf:bom.title")).toBe("Bill of materials");
    expect(t("pdf:footer.page", { page: 2, total: 5 })).toBe("Page 2 of 5");
  });

  it("picks the plural form for counts", () => {
    const t = pdfTranslator("en-US");
    expect(t("pdf:bom.truncated", { count: 1 })).toMatch(/first line is/);
    expect(t("pdf:bom.truncated", { count: 2000 })).toMatch(
      /first 2000 lines are/,
    );
  });

  it("falls back to en-US, then to the key", () => {
    // Locale files gain the namespace when they are translated; until
    // then (or for a key one of them misses) the English copy prints.
    expect(pdfTranslator("xx-YY")("pdf:bom.title")).toBe("Bill of materials");
    expect(pdfTranslator("de-DE")("pdf:nothing.here")).toBe("pdf:nothing.here");
  });

  it("leaves unknown placeholders and matches locale tags", () => {
    expect(interpolate("{{a}} {{b}}", { a: 1 })).toBe("1 {{b}}");
    expect(pdfLocale("de")).toBe("de-DE");
    expect(pdfLocale(undefined)).toBe("en-US");
  });
});

describe("scriptRuns", () => {
  it("splits text by the font each part needs", () => {
    expect(scriptRuns("Part 部品 A-1")).toEqual([
      { script: "base", text: "Part " },
      { script: "cjk", text: "部品 " },
      { script: "base", text: "A-1" },
    ]);
  });

  it("draws signs the base font lacks with the font that has them", () => {
    expect(scriptRuns("Ra ≤ 1.6")).toEqual([
      { script: "base", text: "Ra " },
      { script: "cjk", text: "≤ " },
      { script: "base", text: "1.6" },
    ]);
    // The minus sign and ± are in the base font.
    expect(scriptRuns("\u22125 ±0.1")).toEqual([
      { script: "base", text: "\u22125 ±0.1" },
    ]);
    expect(printableText("⌀12 ☐")).toBe("Ø12 □");
  });

  it("keeps Devanagari clusters and spaces in one run", () => {
    expect(scriptRuns("लेज़र स्टील")).toEqual([
      { script: "deva", text: "लेज़र स्टील" },
    ]);
  });

  it("puts leading spaces in the first run and handles blanks", () => {
    expect(scriptRuns("  東京")).toEqual([{ script: "cjk", text: "  東京" }]);
    expect(scriptRuns("   ")).toEqual([{ script: "base", text: "   " }]);
    expect(scriptRuns("")).toEqual([]);
  });

  it("knows which text needs the CJK collection and which face", () => {
    expect(needsCjk("Bracket")).toBe(false);
    expect(needsCjk("브래킷")).toBe(true);
    expect(cjkFaceFor("ja-JP")).toBe("NotoSansCJKjp-Regular");
    expect(cjkFaceFor("ko-KR")).toBe("NotoSansCJKkr-Regular");
    expect(cjkFaceFor("en-US")).toBe("NotoSansCJKsc-Regular");
  });
});
