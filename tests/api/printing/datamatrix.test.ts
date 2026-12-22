import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

import {
  dataMatrix,
  dataMatrixCodewords,
  dataMatrixZpl,
  placementGrid,
  reedSolomon,
} from "../../../apps/api/src/printing/datamatrix";
import {
  fillPlaceholders,
  gs1Field,
} from "../../../apps/api/src/printing/label-fields";
import {
  labelDataMatrix,
  renderLabelPdf,
  renderLabelZpl,
} from "../../../apps/api/src/printing/label-render";
import { labelElementSchema } from "../../../apps/api/src/printing/schema";

// DataMatrix ECC 200: the codewords, the Reed-Solomon check words of the
// standard's own example, the module placement, the finder pattern, GS1
// mode, and what the label renderers make of it.

describe("codewords", () => {
  it("packs digit pairs and shifts characters by one", () => {
    expect(dataMatrixCodewords("123456")).toEqual([142, 164, 186]);
    expect(dataMatrixCodewords("A1")).toEqual([66, 50]);
    // Bytes above 127 take the upper shift.
    expect(dataMatrixCodewords("é")).toEqual([
      235,
      0xc3 - 127,
      235,
      0xa9 - 127,
    ]);
  });

  it("starts GS1 with FNC1 and writes each group separator as FNC1", () => {
    expect(dataMatrixCodewords("10A\u001d21B", true)).toEqual([
      232, 140, 66, 232, 151, 67,
    ]);
  });
});

describe("Reed-Solomon", () => {
  it("matches the standard's example for 123456 in a 10×10 symbol", () => {
    expect(reedSolomon([142, 164, 186], 5)).toEqual([114, 25, 5, 88, 102]);
  });
});

describe("placement", () => {
  it.each([8, 10, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 40, 44])(
    "places every bit of every codeword once in a %i area",
    (area) => {
      const grid = placementGrid(area, area);
      expect(grid.includes(-1)).toBe(false);
      const words = new Map<number, Set<number>>();
      for (const cell of grid) {
        if (cell < 10) continue;
        const word = Math.floor(cell / 10);
        const bits = words.get(word) ?? new Set<number>();
        expect(bits.has(cell % 10)).toBe(false);
        bits.add(cell % 10);
        words.set(word, bits);
      }
      for (const bits of words.values()) expect(bits.size).toBe(8);
      expect(words.size).toBe(Math.floor((area * area) / 8));
    },
  );
});

describe("symbols", () => {
  it("draws the finder: solid left and bottom, alternating top and right", () => {
    const matrix = dataMatrix("123456");
    expect(matrix?.size).toBe(10);
    const data = matrix?.data ?? [];
    for (let index = 0; index < 10; index += 1) {
      expect(data[index]?.[0]).toBe(true);
      expect(data[9]?.[index]).toBe(true);
      expect(data[0]?.[index]).toBe(index % 2 === 0);
      if (index < 9) expect(data[index]?.[9]).toBe(index % 2 === 1);
    }
  });

  it("picks the smallest size that holds the data, with alignment lines", () => {
    expect(dataMatrix("1234")?.size).toBe(10);
    expect(dataMatrix("12345678")?.size).toBe(12);
    expect(dataMatrix("ABCD")?.size).toBe(12);
    const big = dataMatrix("X".repeat(100));
    expect(big?.size).toBe(40);
    // Two regions a side: an alignment column of solid modules in the middle.
    const data = big?.data ?? [];
    expect(data.every((row) => row[20] === true)).toBe(true);
    expect(dataMatrix("")).toBeNull();
    expect(dataMatrix("X".repeat(200))).toBeNull();
  });

  it("reads bracketed AIs as GS1 and anything else as plain text", () => {
    const gs1 = labelDataMatrix("(01)09501101530003(10)L-1(17)271231");
    const plain = labelDataMatrix("(not gs1)");
    expect(gs1).not.toBeNull();
    expect(plain).not.toBeNull();
    expect(gs1?.data).not.toEqual(dataMatrix("(01)09501101530003")?.data);
  });

  it("prints the same matrix in ZPL as a graphic field", () => {
    const matrix = dataMatrix("123456");
    if (!matrix) throw new Error("no symbol");
    const zpl = dataMatrixZpl(matrix, 4);
    // 40 dots wide: 5 bytes a row, 40 rows.
    expect(zpl.startsWith("^GFA,200,200,5,")).toBe(true);
    expect(zpl.length - "^GFA,200,200,5,".length).toBe(200 * 2);
  });
});

describe("the gs1 field and the renderers", () => {
  it("builds the element string from a label's fields", () => {
    expect(gs1Field("item", { gtin: "09501101530003" })).toBe(
      "(01)09501101530003",
    );
    expect(
      gs1Field("lot", {
        gtin: "09501101530003",
        number: "L-24051",
        expires_on: "2027-12-01",
      }),
    ).toBe("(01)09501101530003(17)271201(10)L-24051");
    expect(gs1Field("serial", { gtin: "09501101530003", number: "SN 1" })).toBe(
      "(01)09501101530003",
    );
    expect(gs1Field("serial", { gtin: "09501101530003", number: "SN1" })).toBe(
      "(01)09501101530003(21)SN1",
    );
    expect(gs1Field("handling_unit", { number: "003123456789012345" })).toBe(
      "(00)003123456789012345",
    );
    expect(gs1Field("lot", { number: "L-1" })).toBe("");
    expect(gs1Field("bin", { code: "A-1" })).toBe("");
  });

  it("renders a DataMatrix element in the PDF and in ZPL", async () => {
    const design = {
      widthMm: 50,
      heightMm: 30,
      elements: [
        {
          id: "dm",
          type: "datamatrix" as const,
          x: 2,
          y: 2,
          w: 20,
          h: 20,
          field: "gs1",
        },
      ],
    };
    const data = { gs1: "(01)09501101530003(10)L-1" };
    const zpl = await renderLabelZpl(design, data, { dpi: 203 });
    expect(zpl).toMatch(/\^FO16,16\^GFA,\d+,\d+,\d+,[0-9A-F]+\^FS/);
    const pdf = await renderLabelPdf(design, data);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    // Nothing to encode: nothing drawn.
    expect(await renderLabelZpl(design, {}, { dpi: 203 })).not.toContain(
      "^GFA",
    );
  });
});

describe("field names with digits", () => {
  it("lets a design use the gs1 field, in an element and in text", () => {
    const element = {
      id: "a",
      type: "datamatrix",
      x: 2,
      y: 2,
      w: 20,
      h: 20,
      field: "gs1",
    };
    expect(labelElementSchema.safeParse(element).success).toBe(true);
    expect(
      labelElementSchema.safeParse({ ...element, field: "1gs" }).success,
    ).toBe(false);
    expect(fillPlaceholders("GS1 {gs1}", { gs1: "(01)1" })).toBe("GS1 (01)1");
  });
});
