import { describe, expect, it } from "vitest";
import { crc32, packZip, zipPath } from "./zip";

const text = (value: string) => new Blob([value]);

async function bytesOf(blob: Blob) {
  return new Uint8Array(await blob.arrayBuffer());
}

describe("crc32", () => {
  it("matches the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });
});

describe("zipPath", () => {
  it("keeps folders and drops what could leave the archive", () => {
    expect(zipPath("docs\\guide\\a.md")).toBe("docs/guide/a.md");
    expect(zipPath("/abs/../../a.md")).toBe("abs/a.md");
    expect(zipPath("./a.md")).toBe("a.md");
    expect(zipPath("..")).toBe("");
  });
});

describe("packZip", () => {
  it("stores each file once, with its path, size and checksum", async () => {
    const blob = await packZip([
      { path: "wiki/Home.md", file: text("# Home") },
      { path: "wiki/Ünï/b.html", file: text("<p>b</p>") },
      { path: "wiki/Home.md", file: text("duplicate") },
      { path: "../", file: text("no name") },
    ]);
    expect(blob.type).toBe("application/zip");
    const bytes = await bytesOf(blob);
    const view = new DataView(bytes.buffer);
    const end = bytes.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    const directoryOffset = view.getUint32(end + 16, true);
    expect(view.getUint32(directoryOffset, true)).toBe(0x02014b50);

    // The first entry, read back the way a zip reader does.
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(6, true) & 0x0800).toBe(0x0800);
    expect(view.getUint16(8, true)).toBe(0);
    const nameLength = view.getUint16(26, true);
    const size = view.getUint32(22, true);
    const name = new TextDecoder().decode(bytes.subarray(30, 30 + nameLength));
    const data = bytes.subarray(30 + nameLength, 30 + nameLength + size);
    expect(name).toBe("wiki/Home.md");
    expect(new TextDecoder().decode(data)).toBe("# Home");
    expect(view.getUint32(14, true)).toBe(crc32(data));
    expect(view.getUint32(18, true)).toBe(size);
  });
});
