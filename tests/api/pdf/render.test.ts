import { existsSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CJK_FONT_FILE,
  fontDirectories,
  resetFontCache,
} from "../../../apps/api/src/pdf/fonts";
import { setQrEncoderForTests } from "../../../apps/api/src/pdf/qr";
import {
  defaultPaper,
  formatValue,
  isRasterImage,
  pdfFileName,
  renderPdf,
} from "../../../apps/api/src/pdf/render";
import type { PdfSpec } from "../../../apps/api/src/pdf/spec";
import { pdfTranslator } from "../../../apps/api/src/pdf/text";
import { drawnCharacters, embeddedFonts } from "./pdf-inspect";

// One render per locale of the 20, with record data in that locale's
// script: the right font must be embedded and the script's characters
// drawn with it. CJK needs the on-demand collection (pdf:fonts); without it
// the test proves the graceful fallback instead.

const SAMPLES: Record<string, string> = {
  "en-US": "Mounting bracket, laser-cut steel",
  "az-AZ": "Bərkitmə kronşteyni, lazerlə kəsilmiş polad",
  "de-DE": "Halterung, lasergeschnittener Stahl, Größe",
  "el-GR": "Βραχίονας στήριξης, χάλυβας κοπής λέιζερ",
  "es-ES": "Soporte de montaje, acero cortado con láser",
  "fr-FR": "Support de fixation, acier découpé au laser",
  "hi-IN": "माउंटिंग ब्रैकेट, लेज़र से कटा स्टील, क्षेत्र",
  "id-ID": "Braket pemasangan, baja potong laser",
  "it-IT": "Staffa di montaggio, acciaio tagliato al laser",
  "ja-JP": "取付ブラケット、レーザー切断鋼",
  "ko-KR": "장착 브래킷, 레이저 절단 강철",
  "mk-MK": "Носач за монтажа, ласерски сечен челик, ѓ ќ",
  "nl-NL": "Montagebeugel, lasergesneden staal",
  "pl-PL": "Wspornik montażowy, stal cięta laserowo, źdźbło",
  "pt-BR": "Suporte de montagem, aço cortado a laser",
  "ru-RU": "Монтажный кронштейн, сталь лазерной резки",
  "tr-TR": "Montaj braketi, lazerle kesilmiş çelik, ığüşö",
  "uk-UA": "Монтажний кронштейн, сталь лазерного різання, їє",
  "vi-VN": "Giá đỡ lắp đặt, thép cắt bằng laser, Đường",
  "zh-CN": "安装支架，激光切割钢材",
};

const SCRIPT_FONT: Record<string, string> = {
  "hi-IN": "NotoSansDevanagari-Regular",
  "ja-JP": "NotoSansCJKjp-Regular",
  "ko-KR": "NotoSansCJKkr-Regular",
  "zh-CN": "NotoSansCJKsc-Regular",
};

const hasCjkFont = fontDirectories().some((dir) =>
  existsSync(path.join(dir, CJK_FONT_FILE)),
);

function spec(text: string): PdfSpec {
  return {
    title: { t: "pdf:itemSheet.title" },
    subtitle: `IT-00042 · ${text}`,
    meta: [
      {
        label: { t: "pdf:item.status" },
        value: { t: "pdf:item.revisionStatuses.released" },
      },
    ],
    headerQr: "IT-00042",
    blocks: [
      { type: "heading", text: { t: "pdf:itemSheet.details" } },
      {
        type: "keyValue",
        rows: [
          { label: { t: "pdf:item.name" }, value: text },
          {
            label: { t: "pdf:item.releasedAt" },
            value: { date: new Date("2026-12-01T09:00:00Z") },
          },
        ],
      },
      {
        type: "table",
        columns: [
          { header: { t: "pdf:item.number" }, width: 0.3 },
          { header: { t: "pdf:item.name" } },
          { header: { t: "pdf:bom.quantityPer" }, width: 0.15, align: "right" },
        ],
        rows: [["IT-00043", text, { number: "1234.5" }]],
      },
      {
        type: "totals",
        rows: [
          { label: { t: "sales:invoices.totals.subtotal" }, value: "$1.00" },
          { label: { t: "sales:invoices.totals.total" }, value: "$1.08" },
        ],
      },
      { type: "text", text },
    ],
    fileName: "item-IT-00042",
  };
}

beforeAll(async () => {
  const uqr = await import("../../../apps/web/node_modules/uqr/dist/index.mjs");
  setQrEncoderForTests(uqr.encode);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("renderPdf in every locale", () => {
  for (const [locale, text] of Object.entries(SAMPLES)) {
    const cjk = ["ja-JP", "ko-KR", "zh-CN"].includes(locale);
    it(`${locale}: embeds a font for its script and draws its characters`, async () => {
      const pdf = await renderPdf(spec(text), {
        locale,
        workspaceName: "Studio North",
        now: new Date("2026-12-09T10:00:00Z"),
      });
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      const fonts = embeddedFonts(pdf);
      expect(fonts).toContain("NotoSans-Regular");
      // Bold text is headings and labels: in a language with its own script
      // they are translated, so the base bold face has nothing to draw.
      if (!SCRIPT_FONT[locale]) expect(fonts).toContain("NotoSans-Bold");
      const drawn = drawnCharacters(pdf);
      const letters = [...text].filter((char) => /\p{L}/u.test(char));
      if (cjk && !hasCjkFont) {
        // Without the collection the rest still prints.
        expect(drawn.has("I")).toBe(true);
        return;
      }
      if (SCRIPT_FONT[locale]) expect(fonts).toContain(SCRIPT_FONT[locale]);
      for (const char of letters)
        expect(drawn, `${locale} ${char}`).toContain(char);
    });
  }
});

describe("renderPdf layout", () => {
  it("prints page numbers in the locale and spreads long tables over pages", async () => {
    const long = spec("Bracket");
    const table = long.blocks[2] as Extract<
      PdfSpec["blocks"][number],
      { type: "table" }
    >;
    table.rows = Array.from({ length: 120 }, (_, index) => [
      `IT-${index}-THIS-IS-A-VERY-LONG-PART-NUMBER-WITHOUT-SPACES-${index}`,
      "Bracket",
      { number: String(index) },
    ]);
    const pdf = await renderPdf(long, { locale: "de-DE", workspaceName: "W" });
    const pages = pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? [];
    expect(pages.length).toBeGreaterThan(2);
  });

  it("prints a QR code as text when no encoder is installed", async () => {
    const withQr = { ...spec("Bracket"), headerQr: "ZQ-77" };
    const drawn = drawnCharacters(
      await renderPdf(withQr, { locale: "en-US", workspaceName: "W" }),
    );
    expect(drawn.has("Z")).toBe(false);
    setQrEncoderForTests(null);
    try {
      const pdf = await renderPdf(withQr, {
        locale: "en-US",
        workspaceName: "W",
      });
      expect(drawnCharacters(pdf).has("Z")).toBe(true);
    } finally {
      const uqr = await import(
        "../../../apps/web/node_modules/uqr/dist/index.mjs"
      );
      setQrEncoderForTests(uqr.encode);
    }
  });

  it("logs once and still renders CJK text when the collection is missing", async () => {
    const previous = process.env.MARGAYA_PDF_FONTS_DIR;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.MARGAYA_PDF_FONTS_DIR = path.resolve("does-not-exist");
    resetFontCache();
    try {
      // Only the bundled fonts' own folder is still searched; skip when the
      // collection sits there (a machine that ran pdf:fonts).
      if (hasCjkFont) return;
      const pdf = await renderPdf(spec("支架"), {
        locale: "zh-CN",
        workspaceName: "W",
      });
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      if (previous === undefined) delete process.env.MARGAYA_PDF_FONTS_DIR;
      else process.env.MARGAYA_PDF_FONTS_DIR = previous;
      resetFontCache();
    }
  });
});

describe("helpers", () => {
  it("picks Letter for en-US and A4 elsewhere", () => {
    expect(defaultPaper("en-US")).toBe("LETTER");
    expect(defaultPaper("de-DE")).toBe("A4");
    expect(defaultPaper("xx")).toBe("LETTER");
  });

  it("formats dates, numbers and labels for the reader", () => {
    const t = pdfTranslator("de-DE");
    expect(formatValue({ number: "1234.5" }, t, "de-DE", "UTC")).toBe(
      "1.234,5",
    );
    expect(
      formatValue(
        { date: new Date("2026-12-01T23:30:00Z") },
        t,
        "en-US",
        "Asia/Tokyo",
      ),
    ).toBe("Dec 2, 2026");
    expect(formatValue("as is", t, "de-DE", "UTC")).toBe("as is");
  });

  it("makes safe file names", () => {
    expect(pdfFileName("item-IT 42/Ä")).toBe("item-IT-42-A.pdf");
    expect(pdfFileName("///")).toBe("document.pdf");
  });

  it("knows PNG and JPEG", () => {
    // The signature alone is not a picture.
    expect(isRasterImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
    expect(isRasterImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(isRasterImage(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBe(false);
  });
});
