import { afterEach, describe, expect, it } from "vitest";
import { renderPdf } from "../../../apps/api/src/pdf/render";
import type { PdfSpec } from "../../../apps/api/src/pdf/spec";
import {
  applyPdfLayout,
  DEFAULT_PDF_LAYOUT,
  fillPdfVariables,
  layoutFor,
  NOTE_HEADING,
  outlineOf,
  type PdfLayout,
  reportOutline,
  SIGNATURES_HEADING,
  sectionTitle,
  setPdfTemplateLoader,
  withPdfTemplate,
} from "../../../apps/api/src/pdf/template";

// PDF layouts are data: sections are headings with the blocks after them,
// columns are table headers, both named by their i18n keys.

const spec: PdfSpec = {
  title: { t: "sales:quotes.pdf.title" },
  blocks: [
    { type: "heading", text: { t: "a:lines" } },
    {
      type: "table",
      columns: [{ header: { t: "a:item" } }, { header: { t: "a:price" } }],
      rows: [
        ["P-1", "10"],
        ["P-2", "20"],
      ],
    },
    { type: "heading", text: { t: "a:notes" } },
    { type: "text", text: "Hello" },
    { type: "heading", text: { t: SIGNATURES_HEADING } },
    { type: "signatures", rows: [] },
  ],
} as unknown as PdfSpec;

const layout = (over: Partial<PdfLayout>): PdfLayout => ({
  ...DEFAULT_PDF_LAYOUT,
  ...over,
});

afterEach(() => setPdfTemplateLoader(null));

describe("PDF layouts", () => {
  it("lists sections and columns, never the signatures", () => {
    expect(outlineOf(spec)).toEqual({
      sections: ["a:lines", "a:notes"],
      columns: ["a:item", "a:price"],
    });
  });

  it("hides a section with its blocks, but signatures always print", () => {
    const out = applyPdfLayout(
      spec,
      layout({
        hiddenSections: new Set(["a:notes", SIGNATURES_HEADING]),
      }),
    );
    const types = out.blocks.map((block) => block.type);
    expect(types).toEqual(["heading", "table", "heading", "signatures"]);
  });

  it("hides columns with their cells, and a table with none left", () => {
    const one = applyPdfLayout(
      spec,
      layout({ hiddenColumns: new Set(["a:price"]) }),
    );
    const table = one.blocks.find((block) => block.type === "table") as {
      columns: unknown[];
      rows: unknown[][];
    };
    expect(table.columns).toHaveLength(1);
    expect(table.rows).toEqual([["P-1"], ["P-2"]]);

    const none = applyPdfLayout(
      spec,
      layout({ hiddenColumns: new Set(["a:item", "a:price"]) }),
    );
    expect(none.blocks.some((block) => block.type === "table")).toBe(false);
  });

  it("leaves the spec alone with the default layout", () => {
    expect(applyPdfLayout(spec, DEFAULT_PDF_LAYOUT)).toBe(spec);
  });

  it("reads the workspace layout, and falls back to the default on errors", async () => {
    setPdfTemplateLoader(async (_workspace, titleKey) =>
      titleKey === "x:title" ? layout({ accent: "green" }) : null,
    );
    expect((await layoutFor("w", "x:title")).accent).toBe("green");
    expect((await layoutFor("w", "y:title")).accent).toBe(
      DEFAULT_PDF_LAYOUT.accent,
    );
    expect((await layoutFor(undefined, "x:title")).accent).toBe(
      DEFAULT_PDF_LAYOUT.accent,
    );
    setPdfTemplateLoader(async () => {
      throw new Error("database down");
    });
    expect(await layoutFor("w", "x:title")).toEqual(DEFAULT_PDF_LAYOUT);
  });

  it("previews a draft layout and captures the outline", async () => {
    setPdfTemplateLoader(async () => layout({ accent: "green" }));
    const draft = layout({ accent: "red" });
    const { result, outline } = await withPdfTemplate(draft, async () => {
      const used = await layoutFor("w", "sales:quotes.pdf.title");
      reportOutline("sales:quotes.pdf.title", outlineOf(spec));
      return used.accent;
    });
    expect(result).toBe("red");
    expect(outline?.sections).toEqual(["a:lines", "a:notes"]);
  });

  it("prints sections in the layout's order, pinned ones in place", () => {
    const withHead = {
      ...spec,
      blocks: [{ type: "text", text: "Top" }, ...spec.blocks],
    } as PdfSpec;
    const out = applyPdfLayout(
      withHead,
      layout({ sectionOrder: ["a:notes", SIGNATURES_HEADING, "a:lines"] }),
    );
    const heads = out.blocks.map((block) =>
      block.type === "heading" ? block.text.t : block.type,
    );
    expect(heads).toEqual([
      "text",
      "a:notes",
      "text",
      "a:lines",
      "table",
      SIGNATURES_HEADING,
      "signatures",
    ]);
  });

  it("keeps unlisted sections after listed ones, as they were", () => {
    const out = applyPdfLayout(spec, layout({ sectionOrder: ["a:notes"] }));
    const heads = out.blocks
      .filter((block) => block.type === "heading")
      .map((block) => (block.type === "heading" ? block.text.t : ""));
    expect(heads).toEqual(["a:notes", "a:lines", SIGNATURES_HEADING]);
  });

  it("words headings the layout's way, never the note or signatures", () => {
    const own = layout({
      sectionTitles: new Map([
        ["a:lines", "Parts"],
        ["a:op", "Step {{number}}: {{name}}"],
        [NOTE_HEADING, "x"],
        [SIGNATURES_HEADING, "x"],
      ]),
    });
    expect(sectionTitle(own, { t: "a:lines" })).toBe("Parts");
    expect(
      sectionTitle(own, { t: "a:op", values: { number: 2, name: "Saw" } }),
    ).toBe("Step 2: Saw");
    expect(sectionTitle(own, { t: "a:notes" })).toBeNull();
    expect(sectionTitle(own, { t: NOTE_HEADING })).toBeNull();
    expect(sectionTitle(own, { t: SIGNATURES_HEADING })).toBeNull();
  });

  it("fills header and footer variables, leaving unknown ones", () => {
    expect(
      fillPdfVariables("{{document}} {{ reference }} · {{nope}}", {
        document: "Traveler",
        reference: "WO-7",
      }),
    ).toBe("Traveler WO-7 · {{nope}}");
  });

  it("prints the watermark faintly behind every page", async () => {
    const png = Uint8Array.from(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
    const long = {
      title: { t: "sales:quotes.pdf.title" },
      fileName: "long",
      blocks: Array.from({ length: 120 }, (_, index) => ({
        type: "text",
        text: `Line ${index}`,
      })),
    } as unknown as PdfSpec;
    const options = { locale: "en-US", workspaceName: "W", workspaceId: "w" };
    const plain = await withPdfTemplate(layout({}), () =>
      renderPdf(long, options),
    );
    const marked = await withPdfTemplate(layout({ watermark: png }), () =>
      renderPdf(long, options),
    );
    const text = (pdf: Buffer) => pdf.toString("latin1");
    expect(text(plain.result)).not.toContain("/Subtype /Image");
    const pages = text(marked.result).match(/\/Type \/Page\b/g)?.length ?? 0;
    expect(pages).toBeGreaterThan(1);
    // One picture object, drawn on every page at 8% opacity.
    expect(text(marked.result)).toContain("/Subtype /Image");
    expect(text(marked.result)).toMatch(/\/ca 0\.08/);
  });
});
