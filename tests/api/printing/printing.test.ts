import { describe, expect, it, vi } from "vitest";
import { cjkFont } from "../../../apps/api/src/pdf/fonts";
import { drawnCharacters, embeddedFonts } from "../pdf/pdf-inspect";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

import {
  CODE128_PATTERNS,
  code128FieldData,
  code128Symbols,
  code128Width,
} from "../../../apps/api/src/printing/code128";
import {
  elementValue,
  fillPlaceholders,
  LABEL_FIELDS,
  LABEL_KEY_FIELD,
  starterLabel,
} from "../../../apps/api/src/printing/label-fields";
import {
  renderLabelPdf,
  renderLabelZpl,
  zplText,
} from "../../../apps/api/src/printing/label-render";
import {
  cleanElements,
  formatAllowEntry,
  isHostAllowed,
  normalizeHost,
  parseAllowEntry,
  pickPrinter,
  printsKind,
} from "../../../apps/api/src/printing/service";

describe("code 128", () => {
  it("has 107 patterns of 11 modules, the stop 13", () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    CODE128_PATTERNS.forEach((pattern, index) => {
      const modules = [...pattern].reduce((sum, d) => sum + Number(d), 0);
      expect(modules, `symbol ${index}`).toBe(index === 106 ? 13 : 11);
    });
  });

  it("uses code set B with the checksum for text", () => {
    expect(code128Symbols("A")).toEqual([104, 33, (104 + 33) % 103]);
    expect(code128Width("A")).toBe(3 * 11 + 13);
  });

  it("uses code set C for an even number of digits", () => {
    expect(code128Symbols("1234")).toEqual([
      105,
      12,
      34,
      (105 + 12 + 68) % 103,
    ]);
    // Odd digit counts stay in B.
    expect(code128Symbols("123")[0]).toBe(104);
  });

  it("replaces characters outside printable ASCII", () => {
    expect(code128Symbols("é")[1]).toBe("?".charCodeAt(0) - 32);
  });
});

describe("printer allow-list", () => {
  it("normalizes host names and addresses", () => {
    expect(normalizeHost(" Printer-1.Plant.Local ")).toBe(
      "printer-1.plant.local",
    );
    expect(normalizeHost("192.168.1.50")).toBe("192.168.1.50");
    expect(normalizeHost("[fe80::1]")).toBe("fe80::1");
    expect(normalizeHost("bad host")).toBeNull();
    expect(normalizeHost("http://x")).toBeNull();
  });

  it("parses host, host:port and [v6]:port", () => {
    expect(parseAllowEntry("10.0.0.5")).toEqual({
      host: "10.0.0.5",
      port: null,
    });
    expect(parseAllowEntry("dock-printer:6101")).toEqual({
      host: "dock-printer",
      port: 6101,
    });
    expect(parseAllowEntry("[fe80::1]:9100")).toEqual({
      host: "fe80::1",
      port: 9100,
    });
    expect(parseAllowEntry("dock-printer:0")).toBeNull();
    expect(parseAllowEntry("dock-printer:70000")).toBeNull();
    expect(formatAllowEntry({ host: "fe80::1", port: 9100 })).toBe(
      "[fe80::1]:9100",
    );
  });

  it("allows only listed hosts, port 9100 when none is given", () => {
    const list = ["10.0.0.5", "dock-printer:9101"];
    expect(isHostAllowed("10.0.0.5", 9100, list)).toBe(true);
    expect(isHostAllowed("10.0.0.5", 9101, list)).toBe(false);
    expect(isHostAllowed("DOCK-PRINTER", 9101, list)).toBe(true);
    expect(isHostAllowed("dock-printer", 9100, list)).toBe(false);
    expect(isHostAllowed("10.0.0.6", 9100, list)).toBe(false);
    expect(isHostAllowed("10.0.0.5", 9100, [])).toBe(false);
  });
});

type Printer = Parameters<typeof pickPrinter>[0][number];
const printer = (over: Partial<Printer>): Printer =>
  ({
    id: "p",
    workspaceId: "w",
    name: "P",
    host: "10.0.0.5",
    port: 9100,
    dpi: 203,
    siteId: null,
    workCenterId: null,
    labelKinds: [],
    active: true,
    createdBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  }) as Printer;

describe("printer routing", () => {
  const allowed = ["10.0.0.5", "10.0.0.6", "10.0.0.7"];
  const anywhere = printer({ id: "any" });
  const site = printer({ id: "site", siteId: "s1", host: "10.0.0.6" });
  const center = printer({
    id: "center",
    siteId: "s1",
    workCenterId: "wc1",
    host: "10.0.0.7",
  });

  it("prefers the work center, then the site, then the workspace", () => {
    const all = [anywhere, site, center];
    expect(pickPrinter(all, "item", { workCenterId: "wc1" }, allowed)?.id).toBe(
      "center",
    );
    expect(pickPrinter(all, "item", { siteId: "s1" }, allowed)?.id).toBe(
      "site",
    );
    expect(pickPrinter(all, "item", {}, allowed)?.id).toBe("any");
    expect(pickPrinter(all, "item", { siteId: "s2" }, allowed)?.id).toBe("any");
  });

  it("skips printers that are off, not allowed or for other kinds", () => {
    expect(
      pickPrinter([printer({ active: false })], "item", {}, allowed),
    ).toBeNull();
    expect(pickPrinter([anywhere], "item", {}, ["10.0.0.9"])).toBeNull();
    expect(
      pickPrinter([printer({ labelKinds: ["bin"] })], "item", {}, allowed),
    ).toBeNull();
    expect(
      pickPrinter([printer({ labelKinds: ["bin"] })], "bin", {}, allowed)?.id,
    ).toBe("p");
  });

  it("treats no ticked kinds as every kind", () => {
    expect(printsKind({ labelKinds: [] }, "shipping")).toBe(true);
    expect(printsKind({ labelKinds: ["lot"] }, "shipping")).toBe(false);
  });

  it("skips printers this server never prints to, allow-listed or not", () => {
    for (const host of ["127.0.0.1", "169.254.169.254", "::ffff:127.0.0.1"]) {
      expect(
        isHostAllowed(host, 9100, [formatAllowEntry({ host, port: null })]),
        host,
      ).toBe(false);
    }
    expect(isHostAllowed("10.0.0.5", 22, ["10.0.0.5:22"])).toBe(false);
  });
});

describe("label designs", () => {
  it("starts every kind with fields the kind has", () => {
    for (const kind of Object.keys(
      LABEL_FIELDS,
    ) as (keyof typeof LABEL_FIELDS)[]) {
      const design = starterLabel(kind);
      expect(LABEL_FIELDS[kind]).toContain(LABEL_KEY_FIELD[kind]);
      for (const element of design.elements) {
        if (element.field) expect(LABEL_FIELDS[kind]).toContain(element.field);
        expect(element.x + element.w).toBeLessThanOrEqual(design.widthMm);
        expect(element.y + element.h).toBeLessThanOrEqual(design.heightMm);
      }
    }
  });

  it("fills placeholders and field values", () => {
    const data = { number: "P-1", unit: "pcs" };
    expect(fillPlaceholders("{number} · {unit} {missing}", data)).toBe(
      "P-1 · pcs ",
    );
    expect(
      elementValue(
        { id: "a", type: "field", x: 0, y: 0, w: 1, h: 1, field: "number" },
        data,
      ),
    ).toBe("P-1");
    expect(
      elementValue(
        { id: "b", type: "text", x: 0, y: 0, w: 1, h: 1, text: "#{number}" },
        data,
      ),
    ).toBe("#P-1");
  });

  it("keeps elements on the label and refuses duplicate ids", () => {
    const [cleaned] = cleanElements(
      [{ id: "a", type: "box", x: 95, y: 48, w: 30, h: 30 }],
      100,
      50,
    );
    expect(cleaned?.x).toBe(95);
    expect(cleaned?.w).toBe(5);
    expect(cleaned?.h).toBe(2);
    expect(() =>
      cleanElements(
        [
          { id: "a", type: "box", x: 0, y: 0, w: 1, h: 1 },
          { id: "a", type: "box", x: 0, y: 0, w: 1, h: 1 },
        ],
        100,
        50,
      ),
    ).toThrow();
  });
});

describe("label output", () => {
  const design = starterLabel("item");
  const data = {
    number: "P-1001",
    name: "Bracket ^ ~ \\",
    revision: "B",
    unit: "pcs",
  };

  it("escapes ZPL control characters", () => {
    expect(zplText("a^b~c\\d\ne")).toBe("a\\5Eb\\7Ec\\5Cd e");
  });

  it("writes one ZPL label with the size, fields, barcode and QR code", async () => {
    const zpl = await renderLabelZpl(design, data, { dpi: 203, copies: 3 });
    expect(zpl.startsWith("^XA")).toBe(true);
    expect(zpl.trim().endsWith("^XZ")).toBe(true);
    expect(zpl).toContain("^PW799");
    expect(zpl).toContain("^LL400");
    expect(zpl).toContain("^BC");
    expect(zpl).toContain("^BQN");
    expect(zpl).toContain("^PQ3");
    expect(zpl).toContain("Bracket \\5E \\7E \\5C");
    expect(zpl).not.toMatch(/Bracket \^/);
  });

  /** What a printer encodes for ^BC field data in normal mode. */
  const printedSymbols = (fieldData: string) => {
    const raw = fieldData.replace(/\\([0-9A-F]{2})/g, (_, hex) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
    const start = { ">:": 104, ">;": 105 }[raw.slice(0, 2)];
    if (!start) throw new Error(`no code set in ${raw}`);
    const values = (
      start === 105
        ? (raw.slice(2).match(/../g) ?? []).map(Number)
        : (raw.slice(2).match(/>0|[^>]/g) ?? []).map((part) =>
            part === ">0" ? 30 : part.charCodeAt(0) - 32,
          )
    ) as number[];
    const sum = values.reduce((all, v, index) => all + v * (index + 1), start);
    return [start, ...values, sum % 103];
  };

  it.each([
    ["an 18-digit number", "003456789012345678", 9],
    ["an odd number of digits", "12345678901234567", 17],
    ["two digits", "12", 2],
    ["letters and digits", "HU-000123", 9],
    ["a >", "A>B>;12", 7],
    ["ZPL control characters", "A^B~C\\D", 7],
    ["characters the code has no bars for", "Ré😀", 3],
  ])("prints %s as wide as it was sized", async (_name, value, symbols) => {
    const zpl = await renderLabelZpl(
      {
        widthMm: 100,
        heightMm: 50,
        elements: [
          {
            id: "b",
            type: "barcode",
            x: 5,
            y: 5,
            w: 80,
            h: 15,
            text: "{code}",
          },
        ],
      },
      { code: value },
      { dpi: 203 },
    );
    const match = /\^BY(\d+),.*\^BCN,\d+,Y,N,N,N\^FH\\\^FD(.*)\^FS/.exec(zpl);
    const printed = printedSymbols(match?.[2] ?? "");
    expect(printed).toEqual(code128Symbols(value));
    expect(printed).toHaveLength(symbols + 2);
    const width = printed.length * 11 + 13;
    expect(width).toBe(code128Width(value));
    // Inside its 80 mm box on a 203 dpi printer.
    expect(Number(match?.[1]) * width).toBeLessThanOrEqual(
      Math.round((80 * 203) / 25.4),
    );
  });

  it("names the code set and keeps a > as a >", () => {
    expect(code128FieldData("1234")).toBe(">;1234");
    expect(code128FieldData("123")).toBe(">:123");
    expect(code128FieldData("a>b")).toBe(">:a>0b");
  });

  it("renders a PDF page per copy", async () => {
    const pdf = await renderLabelPdf(design, data, 2);
    const text = pdf.toString("latin1");
    expect(text.startsWith("%PDF")).toBe(true);
    expect(text.match(/\/Type \/Page\b/g)?.length).toBe(2);
  });

  it("draws the letters of every app language on a PDF", async () => {
    const label = (value: string) =>
      renderLabelPdf(
        {
          widthMm: 60,
          heightMm: 30,
          elements: [
            { id: "a", type: "text", x: 2, y: 2, w: 56, h: 20, text: value },
          ],
        },
        {},
      );
    // Latin letters and Devanagari take turns in one text.
    const hindi = await label("Pump पंप 12");
    expect(embeddedFonts(hindi)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^NotoSans-/),
        expect.stringMatching(/^NotoSansDevanagari-/),
      ]),
    );
    expect(drawnCharacters(hindi)).toContain("P");
    // The CJK collection is fetched on demand, so a checkout may lack it.
    if (cjkFont()) {
      const fonts = embeddedFonts(await label("Pump 水泵 ≤ 12"));
      expect(fonts).toEqual([expect.stringMatching(/^NotoSansCJKsc-/)]);
    }
  });
});
