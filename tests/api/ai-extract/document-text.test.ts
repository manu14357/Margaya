import { createRequire } from "node:module";
import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  type DocumentReadError,
  documentKindOf,
  readDocumentText,
  renderDocumentPage,
} from "../../../apps/api/src/ai-extract/document-text";

// Real files made here, read by the real engine in its own process.

const PDFDocument = createRequire(
  new URL("../../../apps/api/package.json", import.meta.url),
)("pdfkit") as typeof import("pdfkit");

type Pdf = InstanceType<typeof PDFDocument>;

function makePdf(
  draw: (pdf: Pdf) => void,
  options: ConstructorParameters<typeof PDFDocument>[0] = {},
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: "A4", margin: 40, ...options });
    const chunks: Buffer[] = [];
    pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
    pdf.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
    pdf.on("error", reject);
    draw(pdf);
    pdf.end();
  });
}

function pngSize(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** Grey pixels of a PNG this reader wrote ("up" filter, one data block). */
function greyPixels(bytes: Uint8Array) {
  const buffer = Buffer.from(bytes);
  const { width, height } = pngSize(bytes);
  const start = buffer.indexOf("IDAT") + 4;
  const rows = inflateSync(
    buffer.subarray(start, start + buffer.readUInt32BE(start - 8)),
  );
  const out: number[][] = [];
  for (let y = 0; y < height; y += 1) {
    const line: number[] = [];
    for (let x = 0; x < width; x += 1) {
      line.push(
        ((rows[y * (width + 1) + 1 + x] as number) + (out[y - 1]?.[x] ?? 0)) &
          255,
      );
    }
    out.push(line);
  }
  return out;
}

function makePng(width: number, height: number, black: [number, number]) {
  const crc = createRequire(import.meta.url)("node:zlib").crc32 as (
    data: Buffer,
  ) => number;
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const rows = Buffer.alloc(height * (width + 1), 255);
  for (let y = 0; y < height; y += 1) {
    rows[y * (width + 1)] = 0;
    for (let x = 0; x < black[0] && y < black[1]; x += 1) {
      rows[y * (width + 1) + 1 + x] = 0;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(rows)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

const rejection = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: DocumentReadError) => error,
  );

describe("reading a file into text with positions", () => {
  it("puts a table drawn column by column back into rows", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.fontSize(12);
      for (const [column, x] of [
        [["Part", "BRK-100", "PLT-7"], 40],
        [["Quantity", "25", "4"], 300],
        [["Price", "3.50", "118.00"], 450],
      ] as const) {
        for (const [row, text] of column.entries()) {
          pdf.text(text, x, 100 + row * 20, { lineBreak: false });
        }
      }
    });
    const { kind, pageCount, pages, truncated } = await readDocumentText(bytes);
    expect({ kind, pageCount, truncated }).toEqual({
      kind: "pdf",
      pageCount: 1,
      truncated: false,
    });
    const page = pages[0];
    expect(page?.lines.map((line) => [line.id, line.text])).toEqual([
      ["1:1", "Part   Quantity   Price"],
      ["1:2", "BRK-100   25   3.50"],
      ["1:3", "PLT-7   4   118.00"],
    ]);
    expect(page?.image).toBeNull();
    expect(page?.width).toBeCloseTo(595.28, 0);
    const word = page?.lines[1]?.words[1];
    expect(word).toMatchObject({ text: "25", angle: 0 });
    expect(word?.box.x).toBeCloseTo(300 / 595.28, 2);
    expect(word?.box.y).toBeCloseTo(120 / 841.89, 1);
  });

  it("gives turned text its angle, and places it as the page is shown", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.fontSize(12);
      pdf.text("Upright note on the drawing sheet", 40, 60);
      pdf.save();
      pdf.rotate(-90, { origin: [100, 400] });
      pdf.text("120.5 REF", 100, 400, { lineBreak: false });
      pdf.restore();
      const page = pdf.page as unknown as {
        dictionary: { data: Record<string, unknown> };
      };
      page.dictionary.data.Rotate = 90;
    });
    const page = (await readDocumentText(bytes)).pages[0];
    // Shown turned a quarter: wide, and what read upwards reads across.
    expect((page?.width ?? 0) > (page?.height ?? 0)).toBe(true);
    const words = page?.lines.flatMap((line) => line.words) ?? [];
    expect(words.find((word) => word.text === "120.5")?.angle).toBe(0);
    expect(words.find((word) => word.text === "Upright")?.angle).toBe(90);
    for (const word of words) {
      expect(word.box.x).toBeGreaterThanOrEqual(0);
      expect(word.box.x + word.box.w).toBeLessThanOrEqual(1);
      expect(word.box.y + word.box.h).toBeLessThanOrEqual(1);
    }
  });

  it.each([90, 180, 270])(
    "reads a page shown turned by %i row by row",
    async (turn) => {
      const bytes = await makePdf((pdf) => {
        pdf.fontSize(10);
        // Drawn column by column, the first row on top.
        for (const [x, words] of [
          [40, ["Part", "RC-200", "Freight"]],
          [300, ["Quantity", "20", "1"]],
        ] as const) {
          for (const [index, word] of words.entries()) {
            pdf.text(word, x, 100 + index * 30, { lineBreak: false });
          }
        }
        const page = pdf.page as unknown as {
          dictionary: { data: Record<string, unknown> };
        };
        page.dictionary.data.Rotate = turn;
      });
      const page = (await readDocumentText(bytes)).pages[0];
      expect(page?.lines.map((line) => line.text)).toEqual([
        "Part   Quantity",
        "RC-200   20",
        "Freight   1",
      ]);
      // Its places are still those of the page as it is shown.
      const word = page?.lines[1]?.words[0];
      expect(word?.angle).toBe(turn);
      const middle = (word?.box.y ?? 0) + (word?.box.h ?? 0) / 2;
      const expected = { 90: 62 / 595, 180: 1 - 135 / 842, 270: 1 - 62 / 595 };
      expect(middle).toBeCloseTo(expected[turn as 90 | 180 | 270], 1);
    },
  );

  it("draws a page only when it has no text layer", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.text("This page has a text layer that can be read as it is.");
      pdf.addPage();
      pdf.rect(0, 0, 297, 842).fill("black");
    });
    const { pages } = await readDocumentText(bytes, { imageSide: 200 });
    expect(pages[0]?.image).toBeNull();
    expect(pages[1]?.lines).toEqual([]);
    const image = pages[1]?.image;
    expect(image).toMatchObject({ mediaType: "image/png", height: 200 });
    const pixels = greyPixels(image?.bytes as Uint8Array);
    expect(pixels[100]?.[10]).toBe(0);
    expect(pixels[100]?.at(-10)).toBe(255);
  });

  it("stops at the page limit and says so", async () => {
    const bytes = await makePdf((pdf) => {
      for (let page = 1; page <= 4; page += 1) {
        if (page > 1) pdf.addPage();
        pdf.text(`Page ${page} of the long document with enough letters`);
      }
    });
    const read = await readDocumentText(bytes, { maxPages: 2 });
    expect(read.pageCount).toBe(4);
    expect(read.pages.map((page) => page.page)).toEqual([1, 2]);
    expect(read.truncated).toBe(true);
    const third = await renderDocumentPage(bytes, 3, { side: 300 });
    expect(pngSize(third?.bytes as Uint8Array).height).toBe(300);
    expect(await renderDocumentPage(bytes, 9)).toBeNull();
  });

  it("reads a photo as one page with a picture", async () => {
    const png = makePng(400, 200, [200, 200]);
    const read = await readDocumentText(png, { imageSide: 100 });
    expect(read).toMatchObject({ kind: "png", pageCount: 1 });
    expect(read.pages[0]).toMatchObject({ width: 400, height: 200, lines: [] });
    const pixels = greyPixels(read.pages[0]?.image?.bytes as Uint8Array);
    expect(pixels).toHaveLength(50);
    expect(pixels[25]?.[10]).toBe(0);
    expect(pixels[25]?.[90]).toBe(255);
  });

  it("refuses what it can't read, with a reason", async () => {
    expect(documentKindOf(Buffer.from("PK\u0003\u0004zip"))).toBeNull();
    const zip = await rejection(
      Promise.resolve().then(() => readDocumentText(Buffer.from("PK zip"))),
    );
    expect(zip?.status).toBe(415);
    const broken = await rejection(
      readDocumentText(Buffer.from("%PDF-1.7\nnothing after this")),
    );
    expect(broken).toMatchObject({ status: 422, reason: "unreadable" });
    const locked = await rejection(
      readDocumentText(
        await makePdf((pdf) => pdf.text("secret"), {
          userPassword: "x",
          pdfVersion: "1.7",
        }),
      ),
    );
    expect(locked).toMatchObject({ status: 422, reason: "locked" });
    // A picture that claims 60000 × 60000 pixels is not unpacked.
    const bomb = makePng(10, 10, [0, 0]);
    new DataView(bomb.buffer).setUint32(16, 60_000);
    new DataView(bomb.buffer).setUint32(20, 60_000);
    expect(await rejection(readDocumentText(bomb))).toMatchObject({
      status: 422,
    });
  });
});
