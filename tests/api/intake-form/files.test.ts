import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { checkFormFiles, MAX_FORM_FILES, sniffFormFileType } = await import(
  "../../../apps/api/src/intake-form/files"
);

const bytes = (...values: number[]) => new Uint8Array(values);
const text = (value: string) => new TextEncoder().encode(value);
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0);
const PDF = text("%PDF-1.7\n");
const HEIC = join(bytes(0, 0, 0, 0x18), text("ftypheic"), bytes(0, 0, 0, 0));
const WEBP = join(text("RIFF"), bytes(1, 0, 0, 0), text("WEBPVP8 "));

const file = (content: Uint8Array, name: string, type = "image/png") =>
  new File([content], name, { type });

describe("form file type sniffing", () => {
  it("reads photos and PDFs from their first bytes", () => {
    expect(sniffFormFileType(JPEG)?.mime).toBe("image/jpeg");
    expect(sniffFormFileType(PNG)?.mime).toBe("image/png");
    expect(sniffFormFileType(text("GIF89a......"))?.mime).toBe("image/gif");
    expect(sniffFormFileType(WEBP)?.mime).toBe("image/webp");
    expect(sniffFormFileType(HEIC)?.mime).toBe("image/heic");
    expect(sniffFormFileType(PDF)?.mime).toBe("application/pdf");
  });

  it("refuses everything else, whatever its name says", () => {
    expect(
      sniffFormFileType(text("<svg xmlns='http://www.w3.org/2000/svg'>")),
    ).toBeNull();
    expect(sniffFormFileType(text("<!doctype html><script>"))).toBeNull();
    expect(sniffFormFileType(bytes(0x4d, 0x5a, 0x90, 0))).toBeNull();
    expect(sniffFormFileType(bytes(0xff, 0xd8))).toBeNull();
    expect(sniffFormFileType(new Uint8Array())).toBeNull();
  });
});

describe("checkFormFiles", () => {
  afterEach(() => {
    delete process.env.S3_MAX_IMAGE_UPLOAD_BYTES;
  });

  it("types files by content and renames them to match", async () => {
    const [checked] = await checkFormFiles([
      file(JPEG, "evil.html", "text/html"),
    ]);
    expect(checked?.mime).toBe("image/jpeg");
    expect(checked?.filename).toBe("evil.jpg");
  });

  it("refuses a file that is not a photo or PDF", async () => {
    await expect(
      checkFormFiles([file(text("<svg/>"), "x.png", "image/png")]),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("refuses too many, empty and oversized files", async () => {
    const many = Array.from({ length: MAX_FORM_FILES + 1 }, (_, i) =>
      file(PNG, `${i}.png`),
    );
    await expect(checkFormFiles(many)).rejects.toMatchObject({ status: 400 });
    await expect(
      checkFormFiles([file(new Uint8Array(), "empty.png")]),
    ).rejects.toMatchObject({ status: 400 });

    process.env.S3_MAX_IMAGE_UPLOAD_BYTES = "16";
    const big = join(PNG, new Uint8Array(32));
    await expect(checkFormFiles([file(big, "big.png")])).rejects.toMatchObject({
      status: 413,
    });
  });
});
